import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { payeeKinds, type PlanState } from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";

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
