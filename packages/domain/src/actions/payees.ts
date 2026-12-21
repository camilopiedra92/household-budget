import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { payeeCategorizations, payeeKinds, type PlanState } from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";
import { checkCategory } from "./transactions.ts";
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
    // A transfer payee follows its account's name and state, never on its own (US3-AS8, FR-012).
    if (existing?.transferAccountId != null) {
      return { code: "payee.system", message: `payee ${input.payeeId} follows its account` };
    }
    const kind = input.kind ?? existing?.kind ?? "standard";
    if (kind !== (existing?.kind ?? "standard") && !isMigration(state.actor)) {
      return migrationOnly("gives or takes a payee's role");
    }
    // YNAB's own payees are not in its Manage Payees: a person cannot rename or hide one (Lab
    // L-124); a migration carries YNAB's own name for it.
    if (existing !== undefined && existing.kind !== "standard" && !isMigration(state.actor)) {
      return { code: "payee.system", message: `payee ${input.payeeId} follows its role` };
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
              categorization: "history",
              defaultCategoryId: null,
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

const deleteInput = z.object({
  payeeId: f.id().schema,
  /** Where its uses move: another payee, or null for none; needed only when it has uses. */
  replacementPayeeId: f.id().schema.nullable().optional(),
});

/** Whether a transaction, part, schedule or schedule part names the payee. */
function inUse(state: PlanState, payeeId: string): boolean {
  return (
    state.transactions.some((t) => t.payeeId === payeeId) ||
    state.subtransactions.some((s) => s.payeeId === payeeId) ||
    state.scheduledTransactions.some((t) => t.payeeId === payeeId) ||
    state.scheduledSubtransactions.some((s) => s.payeeId === payeeId)
  );
}

/**
 * Points every use of the given payees at another, or at none: transactions, their parts,
 * schedules, their parts, and the payee a matched partner would restore on an unmatch (R4).
 */
function movedUses(state: PlanState, from: ReadonlySet<string>, to: string | null): FactChange[] {
  const moves = (id: string | null) => id !== null && from.has(id);
  return [
    ...state.transactions
      .filter((t) => moves(t.payeeId))
      .map((t): FactChange => ({ op: "update", type: "Transaction", row: { ...t, payeeId: to } })),
    ...state.subtransactions
      .filter((p) => moves(p.payeeId))
      .map((p): FactChange => ({
        op: "update",
        type: "Subtransaction",
        row: { ...p, payeeId: to },
      })),
    ...state.scheduledTransactions
      .filter((t) => moves(t.payeeId))
      .map((t): FactChange => ({
        op: "update",
        type: "ScheduledTransaction",
        row: { ...t, payeeId: to },
      })),
    ...state.scheduledSubtransactions
      .filter((p) => moves(p.payeeId))
      .map((p): FactChange => ({
        op: "update",
        type: "ScheduledSubtransaction",
        row: { ...p, payeeId: to },
      })),
    ...state.matchedPartners
      .filter((m) => moves(m.fields.payeeId))
      .map((m): FactChange => ({
        op: "update",
        type: "MatchedPartner",
        row: { ...m, fields: { ...m.fields, payeeId: to } },
      })),
  ];
}

/**
 * Deletes a payee (How to Add, Edit and Delete Payees,
 * https://support.ynab.com/en_us/how-to-add-edit-and-delete-payees-rkxMu4Skj): one in use needs the
 * member's choice of a replacement payee or none, and its uses move there (US3-AS8); its renaming
 * rules go with it. A transfer payee goes only with its account, and YNAB's own payees not at all.
 */
export const deletePayee = defineAction<PlanState, z.infer<typeof deleteInput>>({
  name: "deletePayee",
  input: deleteInput,
  preconditions: (state, input) => {
    const system = systemPayee(state, input.payeeId);
    if (system) return system;
    const replacement = input.replacementPayeeId;
    if (replacement === undefined) {
      return inUse(state, input.payeeId)
        ? {
            code: "delete.reassignmentRequired",
            message: `payee ${input.payeeId} is in use: choose a replacement payee or none`,
          }
        : null;
    }
    if (replacement === input.payeeId) {
      return { code: "input.invalid", message: "a payee cannot replace itself" };
    }
    return replacement === null ? null : systemPayee(state, replacement);
  },
  apply: (state, input): FactChange[] => [
    ...movedUses(state, new Set([input.payeeId]), input.replacementPayeeId ?? null),
    ...state.payeeRenameRules
      .filter((r) => r.payeeId === input.payeeId)
      .map((r): FactChange => ({ op: "delete", type: "PayeeRenameRule", key: { id: r.id } })),
    { op: "delete", type: "Payee", key: { id: input.payeeId } },
  ],
});

const combineInput = z.object({
  payeeIds: z.array(f.id().schema).min(2),
  /** One of payeeIds, which the others join; or else newPayee, which all of them join. */
  keptPayeeId: f.id().schema.optional(),
  newPayee: z.object({ id: f.id().schema, name: f.text().schema }).optional(),
});

/**
 * Combines payees into one of them or into a new one ([PAYEES]): every transaction, part, schedule
 * and renaming rule moves to it, and the others are deleted (US3-AS7). L-108 saw YNAB keep a moved
 * rule identical to one the kept payee holds, listed twice; ours keeps it once, since a second
 * identical rule on one payee changes no import's payee (docs/ynab-reference.md YR-82, kept ours).
 */
export const combinePayees = defineAction<PlanState, z.infer<typeof combineInput>>({
  name: "combinePayees",
  input: combineInput,
  preconditions: (state, input) => {
    if (new Set(input.payeeIds).size !== input.payeeIds.length) {
      return { code: "input.invalid", message: "a payee is listed twice" };
    }
    if ((input.keptPayeeId === undefined) === (input.newPayee === undefined)) {
      return { code: "input.invalid", message: "give a kept payee or a new one, not both" };
    }
    if (input.keptPayeeId !== undefined && !input.payeeIds.includes(input.keptPayeeId)) {
      return { code: "input.invalid", message: "the kept payee must be one of those combined" };
    }
    for (const id of input.payeeIds) {
      const system = systemPayee(state, id);
      if (system) return system;
    }
    const fresh = input.newPayee?.id;
    return fresh !== undefined && state.payees.some((p) => p.id === fresh)
      ? { code: "id.taken", message: `payee ${fresh} exists` }
      : null;
  },
  apply: (state, input): FactChange[] => {
    const target = input.keptPayeeId ?? input.newPayee?.id;
    if (target === undefined) throw new Error("no payee to combine into");
    const gone = new Set(input.payeeIds.filter((id) => id !== target));
    const created: FactChange[] =
      input.newPayee === undefined
        ? []
        : [
            {
              op: "insert",
              type: "Payee",
              row: {
                id: input.newPayee.id,
                planId: state.plan.id,
                name: input.newPayee.name,
                transferAccountId: null,
                hidden: false,
                kind: "standard",
                renameOnImport: true,
                categorization: "history",
                defaultCategoryId: null,
              },
            },
          ];
    // The kept payee's rules first, then the others' in the plan's order; a rule identical to one
    // already there is dropped rather than moved.
    const held = new Set(
      state.payeeRenameRules
        .filter((r) => r.payeeId === target)
        .map((r) => `${r.operator}:${r.operandKey}`),
    );
    const rules: FactChange[] = [];
    for (const r of state.payeeRenameRules.filter((x) => gone.has(x.payeeId))) {
      const same = `${r.operator}:${r.operandKey}`;
      if (held.has(same)) {
        rules.push({ op: "delete", type: "PayeeRenameRule", key: { id: r.id } });
      } else {
        held.add(same);
        rules.push({ op: "update", type: "PayeeRenameRule", row: { ...r, payeeId: target } });
      }
    }
    return [
      ...created,
      ...movedUses(state, gone, target),
      ...rules,
      ...[...gone].map((id): FactChange => ({ op: "delete", type: "Payee", key: { id } })),
    ];
  },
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

const categorizationInput = z.object({
  payeeId: f.id().schema,
  categorization: z.enum(payeeCategorizations),
  /** The member's category, required for `chosen`. */
  categoryId: f.id().schema.optional(),
});

/**
 * Sets how new transactions of the payee are categorised, as Manage Payees offers (FR-013, research
 * R6, Lab L-109): `chosen` writes the member's category, which later entries leave; `history` and
 * `off` keep the default as it is, history moving it again at the next entry or edit.
 */
export const setPayeeCategorization = defineAction<PlanState, z.infer<typeof categorizationInput>>({
  name: "setPayeeCategorization",
  input: categorizationInput,
  preconditions: (state, input) => {
    const system = systemPayee(state, input.payeeId);
    if (system) return system;
    if (input.categorization !== "chosen") return null;
    return input.categoryId === undefined
      ? { code: "input.invalid", message: "a chosen categorisation needs its category" }
      : // A chosen category fills new transactions, so it must be one a transaction may take.
        checkCategory(state, input.categoryId);
  },
  apply: (state, input): FactChange[] => {
    const p = state.payees.find((x) => x.id === input.payeeId);
    if (p === undefined) throw new Error(`no Payee ${input.payeeId}`);
    const defaultCategoryId =
      input.categorization === "chosen" ? (input.categoryId ?? null) : p.defaultCategoryId;
    return [
      {
        op: "update",
        type: "Payee",
        row: { ...p, categorization: input.categorization, defaultCategoryId },
      },
    ];
  },
});
