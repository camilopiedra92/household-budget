import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { payeeKinds, type PlanState } from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";
import type { ActionError } from "./errors.ts";
import { foldText } from "../engine/payees.ts";

const upsertInput = z.object({
  payeeId: f.id().schema,
  name: f.text().schema,
  hidden: z.boolean().default(false),
  /** One of YNAB's own payees, which only a migration carries over; a new payee is standard. */
  kind: z.enum(payeeKinds).optional(),
});

/** Creates a payee or renames and hides an existing one. */
export const upsertPayee = defineAction<PlanState, z.infer<typeof upsertInput>>({
  name: "upsertPayee",
  input: upsertInput,
  preconditions: (state, input) => {
    const existing = state.payees.find((p) => p.id === input.payeeId);
    if (existing !== undefined && existing.planId !== state.plan.id) {
      // Answered as a missing payee: another plan's ids are never confirmed (YA-15).
      return { code: "ref.missing", message: `no Payee ${input.payeeId}` };
    }
    const kind = input.kind ?? existing?.kind ?? "standard";
    if (kind !== (existing?.kind ?? "standard") && !isMigration(state.actor)) {
      return migrationOnly("gives or takes a payee's role");
    }
    // One of each of YNAB's own payees per plan (Payee.kind), refused here rather than by the
    // store's unique index.
    if (
      kind !== "standard" &&
      state.payees.some(
        (p) => p.planId === state.plan.id && p.kind === kind && p.id !== input.payeeId,
      )
    ) {
      return { code: "input.invalid", message: `the plan already has its ${kind} payee` };
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    const existing = state.payees.find((p) => p.id === input.payeeId);
    return existing === undefined
      ? [
          {
            op: "insert",
            type: "Payee",
            row: {
              id: input.payeeId,
              planId: state.plan.id,
              name: input.name,
              transferAccountId: null,
              hidden: input.hidden,
              kind: input.kind ?? "standard",
              renameOnImport: true,
            },
          },
        ]
      : [
          {
            op: "update",
            type: "Payee",
            row: {
              ...existing,
              name: input.name,
              hidden: input.hidden,
              kind: input.kind ?? existing.kind,
            },
          },
        ];
  },
});

const deleteInput = z.object({ payeeId: f.id().schema });

/** Deletes a payee no transaction or schedule uses; a transfer payee goes only with its account. */
export const deletePayee = defineAction<PlanState, z.infer<typeof deleteInput>>({
  name: "deletePayee",
  input: deleteInput,
  preconditions: (state, input) => {
    const missing = checkRef(state.payees, input.payeeId, state.plan.id, "Payee");
    if (missing) return missing;
    const payee = state.payees.find((p) => p.id === input.payeeId);
    const used =
      payee?.transferAccountId != null ||
      state.transactions.some((t) => t.payeeId === input.payeeId) ||
      state.subtransactions.some((s) => s.payeeId === input.payeeId) ||
      state.scheduledTransactions.some((t) => t.payeeId === input.payeeId) ||
      state.scheduledSubtransactions.some((s) => s.payeeId === input.payeeId);
    return used
      ? { code: "delete.referenced", message: `payee ${input.payeeId} is still referred to` }
      : null;
  },
  apply: (_state, input): FactChange[] => [
    { op: "delete", type: "Payee", key: { id: input.payeeId } },
  ],
});

/**
 * Why a payee takes no renaming rule or setting of its own: a transfer payee follows its account,
 * and YNAB's own payees their role (FR-012; How to Add, Edit and Delete Payees,
 * https://support.ynab.com/en_us/how-to-add-edit-and-delete-payees-rkxMu4Skj).
 */
function systemPayee(state: PlanState, payeeId: string): ActionError | null {
  const missing = checkRef(state.payees, payeeId, state.plan.id, "Payee");
  if (missing) return missing;
  const p = state.payees.find((x) => x.id === payeeId);
  return p !== undefined && (p.kind !== "standard" || p.transferAccountId !== null)
    ? { code: "payee.system", message: `payee ${payeeId} follows its account or role` }
    : null;
}

const ruleInput = z.object({
  id: f.id().schema,
  payeeId: f.id().schema,
  operator: z.enum(["is", "contains"]),
  operand: z.string().min(1),
});

/**
 * Creates or replaces a renaming rule (FR-011; How to Rename Payees,
 * https://support.ynab.com/en_us/how-to-rename-payees-BkotNUSyo). Its operand is kept as typed and
 * compared folded (YR-64); one payee holds a rule once.
 */
export const setPayeeRenameRule = defineAction<PlanState, z.infer<typeof ruleInput>>({
  name: "setPayeeRenameRule",
  input: ruleInput,
  preconditions: (state, input) => {
    const existing = state.payeeRenameRules.find((r) => r.id === input.id);
    if (existing !== undefined && existing.planId !== state.plan.id) {
      return { code: "ref.missing", message: `no PayeeRenameRule ${input.id}` };
    }
    const system = systemPayee(state, input.payeeId);
    if (system) return system;
    const key = foldText(input.operand);
    const twin = state.payeeRenameRules.find(
      (r) =>
        r.id !== input.id &&
        r.payeeId === input.payeeId &&
        r.operator === input.operator &&
        r.operandKey === key,
    );
    return twin === undefined
      ? null
      : { code: "name.taken", message: `the payee already has rule ${twin.id}` };
  },
  apply: (state, input): FactChange[] => {
    const row = { ...input, planId: state.plan.id, operandKey: foldText(input.operand) };
    const exists = state.payeeRenameRules.some((r) => r.id === input.id);
    return [{ op: exists ? "update" : "insert", type: "PayeeRenameRule", row }];
  },
});

const removeRuleInput = z.object({ id: f.id().schema });

/** Deletes a renaming rule; imports already made keep their payee (FR-011). */
export const removePayeeRenameRule = defineAction<PlanState, z.infer<typeof removeRuleInput>>({
  name: "removePayeeRenameRule",
  input: removeRuleInput,
  preconditions: (state, input) =>
    checkRef(state.payeeRenameRules, input.id, state.plan.id, "PayeeRenameRule"),
  apply: (_state, input): FactChange[] => [
    { op: "delete", type: "PayeeRenameRule", key: { id: input.id } },
  ],
});

const renameOnImportInput = z.object({ payeeId: f.id().schema, enabled: z.boolean() });

/**
 * The "don't rename" switch: off, an import of the payee's own name keeps it, before any rule
 * (FR-012, research R5; [RENAME]).
 */
export const setRenameOnImport = defineAction<PlanState, z.infer<typeof renameOnImportInput>>({
  name: "setRenameOnImport",
  input: renameOnImportInput,
  preconditions: (state, input) => systemPayee(state, input.payeeId),
  apply: (state, input): FactChange[] => {
    const p = state.payees.find((x) => x.id === input.payeeId);
    if (p === undefined) throw new Error(`no Payee ${input.payeeId}`);
    return [{ op: "update", type: "Payee", row: { ...p, renameOnImport: input.enabled } }];
  },
});
