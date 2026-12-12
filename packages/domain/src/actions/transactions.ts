import * as z from "zod";
import { money } from "../money/money.ts";
import { fitsStep } from "../money/precision.ts";
import { f } from "../ontology/fields.ts";
import {
  flagColors,
  isOnBudget,
  loanAccountTypes,
  objectTypes,
  type PlanState,
} from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";

const debtTypes = objectTypes.Transaction.fields.debtTransactionType.schema;

const transactionInput = z.object({
  transactionId: f.id().schema,
  accountId: f.id().schema,
  date: f.date().schema,
  /** Milliunits; checked against the safe range and the plan's step by the preconditions. */
  amount: z.number(),
  payeeId: f.id().schema.nullish(),
  categoryId: f.id().schema.nullish(),
  memo: z.string().min(1).nullish(),
  cleared: z.enum(["uncleared", "cleared", "reconciled"]),
  approved: z.boolean(),
  flagColor: z.enum(flagColors).nullish(),
  debtTransactionType: debtTypes.optional(),
});
type TransactionInput = z.infer<typeof transactionInput>;

/** Checks shared by every way of writing a transaction (FR-002, FR-014, FR-017, FR-004). */
export function checkTransaction(state: PlanState, input: TransactionInput): ActionError | null {
  if (!Number.isSafeInteger(input.amount)) {
    return {
      code: "amount.unsafe",
      message: "the amount is not a safe integer number of milliunits",
    };
  }
  if (!fitsStep(money(input.amount), state.plan.currencyDecimals)) {
    return { code: "amount.precision", message: "the amount does not fit the plan's precision" };
  }
  if (input.date > state.today) {
    return {
      code: "date.future",
      message: "a transaction after today is a scheduled transaction (FR-014)",
    };
  }
  const account = state.accounts.find((a) => a.id === input.accountId);
  const missingAccount = checkRef(state.accounts, input.accountId, state.plan.id, "account");
  if (missingAccount || account === undefined) return missingAccount;
  if (input.categoryId != null) {
    const missing = checkRef(state.categories, input.categoryId, state.plan.id, "category");
    if (missing) return missing;
    if (state.categories.find((c) => c.id === input.categoryId)?.deleted === true) {
      return { code: "ref.missing", message: "the category is deleted" };
    }
    if (!isOnBudget(account.type)) {
      return {
        code: "input.invalid",
        message: "a tracking or loan account's own transactions carry no category",
      };
    }
  }
  if (input.payeeId != null) {
    const missing = checkRef(state.payees, input.payeeId, state.plan.id, "payee");
    if (missing) return missing;
  }
  if (input.debtTransactionType != null && !loanAccountTypes.includes(account.type)) {
    return { code: "input.invalid", message: "only loan accounts carry a debt type (FR-017)" };
  }
  return null;
}

export function transactionRow(state: PlanState, input: TransactionInput): Record<string, unknown> {
  return {
    id: input.transactionId,
    planId: state.plan.id,
    accountId: input.accountId,
    date: input.date,
    amount: input.amount,
    payeeId: input.payeeId ?? null,
    categoryId: input.categoryId ?? null,
    transferAccountId: null,
    transferTransactionId: null,
    memo: input.memo ?? null,
    cleared: input.cleared,
    approved: input.approved,
    debtTransactionType: input.debtTransactionType ?? null,
    flagColor: input.flagColor ?? null,
  };
}

/** Records a transaction with at most one category (FR-014, FR-017). */
export const recordTransaction = defineAction<PlanState, TransactionInput>({
  name: "recordTransaction",
  input: transactionInput,
  preconditions: checkTransaction,
  apply: (state, input): FactChange[] => [
    { op: "insert", type: "Transaction", row: transactionRow(state, input) },
  ],
});
