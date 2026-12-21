import * as z from "zod";
import { unwrittenLoanEstimates } from "../engine/loans.ts";
import { reconciliationAdjustment } from "../engine/reconciliation.ts";
import type { Money } from "../money/money.ts";
import { f } from "../ontology/fields.ts";
import { loanAccountTypes, type PlanState } from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";
import { checkAmount, transactionChanges } from "./transactions.ts";

const ids = {
  accountId: f.id().schema,
  adjustmentTransactionId: f.id().schema,
  /** Used only when the plan has no reconciliation adjustment payee yet. */
  adjustmentPayeeId: f.id().schema,
  reconciledAt: f.timestamp().schema,
};
const reconcileInput = z.object({ ...ids, bankBalance: f.money().schema });
const updateLoanInput = z.object({
  ...ids,
  balance: f.money().schema,
  /** One per estimate the update writes, in the engine's order (`unwrittenLoanEstimates`). */
  estimateTransactionIds: z.array(f.id().schema),
});
type Ids = Omit<z.infer<typeof reconcileInput>, "bankBalance">;

/** The name YNAB gives its reconciliation adjustment payee (research R10, register YR-46). */
const adjustmentPayeeName = "Reconciliation Balance Adjustment";

/** An account of the plan, which is a loan exactly when `loan` says (YNAB's own refusal). */
function checkAccount(
  state: PlanState,
  accountId: string,
  balance: number,
  loan: boolean,
): ActionError | null {
  const missing = checkRef(state.accounts, accountId, state.plan.id, "Account");
  if (missing) return missing;
  const account = state.accounts.find((a) => a.id === accountId);
  if (account !== undefined && loanAccountTypes.includes(account.type) !== loan) {
    return {
      code: "reconcile.account",
      message: loan
        ? "only a loan's balance is updated (FR-021)"
        : "a loan's balance is updated, not reconciled (FR-021)",
    };
  }
  return checkAmount(state, balance);
}

/**
 * The adjustment, if the balances differ, then the lock (YNAB's client: reconcile at
 * `wrapper.pretty.js:156778-156795`, a loan's update at `:211697-211775`): a reconcile locks
 * the cleared entries and leaves uncleared ones (Lab L-83); a loan's update locks them all.
 */
function reconcileChanges(state: PlanState, input: Ids, balance: Money, all: boolean) {
  const adjustment = reconciliationAdjustment(state, input.accountId, balance, state.today);
  const changes: FactChange[] = [];
  if (adjustment?.amends != null) {
    // The amended entry is written once, its amount and its lock together.
    changes.push({
      op: "update",
      type: "Transaction",
      row: {
        id: adjustment.amends,
        amount: adjustment.amount,
        ...(all ||
        state.transactions.find((t) => t.id === adjustment.amends)?.cleared !== "uncleared"
          ? { cleared: "reconciled" }
          : {}),
      },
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
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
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
        debtTransactionType: adjustment.debtTransactionType,
      }),
    );
  }
  for (const t of state.transactions) {
    if (t.accountId !== input.accountId || t.cleared === "reconciled") continue;
    if (t.id === adjustment?.amends) continue;
    if (all || t.cleared === "cleared") {
      changes.push({ op: "update", type: "Transaction", row: { id: t.id, cleared: "reconciled" } });
    }
  }
  changes.push({
    op: "update",
    type: "Account",
    row: { id: input.accountId, lastReconciledAt: input.reconciledAt },
  });
  return changes;
}

/** Reconciles an account to the bank's balance (FR-021, FR-022; research R10). */
export const reconcileAccount = defineAction<PlanState, z.infer<typeof reconcileInput>>({
  name: "reconcileAccount",
  input: reconcileInput,
  preconditions: (state, input) => checkAccount(state, input.accountId, input.bankBalance, false),
  apply: (state, input) => reconcileChanges(state, input, input.bankBalance, false),
});

/**
 * Brings a loan to the lender's balance: first each month's unwritten estimate as a reconciled
 * interest or escrow entry, then the adjustment, measured with them, then every entry locked
 * (FR-019, FR-021; research R9; register YR-49). Writing the estimates at their months' terms
 * before measuring leaves the balance at the lender's figure even when the rate changed this
 * month (kept ours: YNAB re-estimated at the new rate after measuring, Lab L-89).
 */
export const updateLoanBalance = defineAction<PlanState, z.infer<typeof updateLoanInput>>({
  name: "updateLoanBalance",
  input: updateLoanInput,
  preconditions: (state, input) => {
    const bad = checkAccount(state, input.accountId, input.balance, true);
    if (bad) return bad;
    const needed = unwrittenLoanEstimates(state, input.accountId, state.today).length;
    return input.estimateTransactionIds.length < needed
      ? {
          code: "input.invalid",
          message: `the update writes ${String(needed)} estimates and needs an id for each`,
        }
      : null;
  },
  apply: (state, input) => {
    const estimates = unwrittenLoanEstimates(state, input.accountId, state.today).flatMap(
      (estimate, index) => {
        const transactionId = input.estimateTransactionIds[index];
        if (transactionId === undefined) throw new Error("checked by the preconditions");
        return transactionChanges(state, {
          transactionId,
          accountId: input.accountId,
          date: estimate.date,
          amount: estimate.amount,
          payeeId: null,
          categoryId: null,
          memo: null,
          cleared: "reconciled",
          approved: true,
          debtTransactionType: estimate.debtTransactionType,
        });
      },
    );
    const written = estimates.flatMap((c) =>
      c.op === "insert" && c.type === "Transaction" ? [c.row] : [],
    );
    const withEstimates = { ...state, transactions: [...state.transactions, ...written] };
    return [...estimates, ...reconcileChanges(withEstimates, input, input.balance, true)];
  },
});
