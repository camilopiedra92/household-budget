import * as z from "zod";
import { reconciliationAdjustment } from "../engine/reconciliation.ts";
import { f } from "../ontology/fields.ts";
import { loanAccountTypes, type PlanState } from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";
import { checkAmount, transactionChanges } from "./transactions.ts";

const reconcileInput = z.object({
  accountId: f.id().schema,
  bankBalance: f.money().schema,
  adjustmentTransactionId: f.id().schema,
  /** Used only when the plan has no reconciliation adjustment payee yet. */
  adjustmentPayeeId: f.id().schema,
  reconciledAt: f.timestamp().schema,
});

/** The name YNAB gives its reconciliation adjustment payee (research R10, register YR-46). */
const adjustmentPayeeName = "Reconciliation Balance Adjustment";

/** Reconciles an account to the bank's balance (FR-021, FR-022; research R10). */
export const reconcileAccount = defineAction<PlanState, z.infer<typeof reconcileInput>>({
  name: "reconcileAccount",
  input: reconcileInput,
  preconditions: (state, input) => {
    const missing = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
    if (missing) return missing;
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account !== undefined && loanAccountTypes.includes(account.type)) {
      return {
        code: "reconcile.account",
        message: "a loan's balance is updated, not reconciled (FR-021)",
      };
    }
    return checkAmount(state, input.bankBalance);
  },
  apply: (state, input): FactChange[] => {
    const adjustment = reconciliationAdjustment(
      state,
      input.accountId,
      input.bankBalance,
      state.today,
    );
    const changes: FactChange[] = [];
    if (adjustment?.amends != null) {
      changes.push({
        op: "update",
        type: "Transaction",
        row: { id: adjustment.amends, amount: adjustment.amount },
      });
    } else if (adjustment !== null) {
      const existing = state.payees.find((p) => p.kind === "reconciliationAdjustment");
      if (existing === undefined) {
        changes.push({
          op: "insert",
          type: "Payee",
          row: {
            id: input.adjustmentPayeeId,
            planId: state.plan.id,
            name: adjustmentPayeeName,
            transferAccountId: null,
            hidden: false,
            kind: "reconciliationAdjustment",
          },
        });
      }
      changes.push(
        ...transactionChanges(state, {
          transactionId: input.adjustmentTransactionId,
          accountId: input.accountId,
          date: state.today,
          amount: adjustment.amount,
          payeeId: existing?.id ?? input.adjustmentPayeeId,
          categoryId: adjustment.categoryId,
          // Kept ours: YNAB's memo, "Entered automatically by YNAB", names YNAB, which the
          // product never shows (constitution VI); the payee's role marks the entry instead.
          memo: null,
          cleared: "reconciled",
          approved: true,
        }),
      );
    }
    // Cleared entries become reconciled; uncleared ones stay as they are (Lab L-83).
    for (const t of state.transactions) {
      if (t.accountId === input.accountId && t.cleared === "cleared") {
        changes.push({
          op: "update",
          type: "Transaction",
          row: { id: t.id, cleared: "reconciled" },
        });
      }
    }
    changes.push({
      op: "update",
      type: "Account",
      row: { id: input.accountId, lastReconciledAt: input.reconciledAt },
    });
    return changes;
  },
});
