import * as z from "zod";
import { money, neg } from "../money/money.ts";
import { fitsStep } from "../money/precision.ts";
import { f } from "../ontology/fields.ts";
import {
  flagColors,
  isOnBudget,
  loanAccountTypes,
  objectTypes,
  type PlanState,
  type RowOf,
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
  /** On a transfer, the category of its budget side, whichever side this entry is. */
  categoryId: f.id().schema.nullish(),
  /** A transfer names the other account and the client-generated id of its pair (FR-015). */
  transferAccountId: f.id().schema.nullish(),
  transferTransactionId: f.id().schema.nullish(),
  memo: z.string().min(1).nullish(),
  cleared: z.enum(["uncleared", "cleared", "reconciled"]),
  approved: z.boolean(),
  flagColor: z.enum(flagColors).nullish(),
  debtTransactionType: debtTypes.optional(),
});
type TransactionInput = z.infer<typeof transactionInput>;
type Account = RowOf<"Account">;

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });
const transferCategory = (message: string): ActionError => ({ code: "transfer.category", message });

/** The loan a category is paired to, if any (Loan Accounts article; data-model Category.linkedAccountId). */
function pairedLoan(state: PlanState, categoryId: string): string | null {
  const linked = state.categories.find((c) => c.id === categoryId)?.linkedAccountId ?? null;
  const account = state.accounts.find((a) => a.id === linked);
  return account !== undefined && loanAccountTypes.includes(account.type) ? account.id : null;
}

function checkCategory(state: PlanState, categoryId: string): ActionError | null {
  const missing = checkRef(state.categories, categoryId, state.plan.id, "category");
  if (missing) return missing;
  if (state.categories.find((c) => c.id === categoryId)?.deleted === true) {
    return { code: "ref.missing", message: "the category is deleted" };
  }
  return null;
}

/**
 * FR-015: between two budget accounts, or two off-budget ones, a transfer carries no
 * category; between a budget account and a tracking or loan account, its budget side
 * carries one. A loan's paired category is used only for transfers into that loan.
 */
function checkTransfer(
  state: PlanState,
  input: TransactionInput,
  account: Account,
): ActionError | null {
  const otherId = input.transferAccountId;
  if (otherId == null) return null;
  if (input.transferTransactionId == null) return invalid("a transfer needs the id of its pair");
  if (input.transferTransactionId === input.transactionId)
    return invalid("a transfer's pair needs an id of its own");
  if (otherId === input.accountId) return invalid("a transfer needs two different accounts");
  if (input.payeeId != null)
    return invalid("a transfer's payee is the other account's transfer payee");
  const missing = checkRef(state.accounts, otherId, state.plan.id, "account");
  const other = state.accounts.find((a) => a.id === otherId);
  if (missing || other === undefined) return missing;
  const budgetSides = [account, other].filter((a) => isOnBudget(a.type)).length;
  if (budgetSides !== 1 && input.categoryId != null) {
    return transferCategory(
      "a transfer between two budget, or two off-budget, accounts carries no category",
    );
  }
  if (budgetSides === 1 && input.categoryId == null) {
    return transferCategory(
      "a transfer between a budget and a tracking or loan account needs a category",
    );
  }
  if (input.categoryId != null) {
    const bad = checkCategory(state, input.categoryId);
    if (bad) return bad;
    const loan = pairedLoan(state, input.categoryId);
    const offBudget = isOnBudget(account.type) ? other : account;
    if (loan !== null && loan !== offBudget.id) {
      return {
        code: "loan.pairedCategory",
        message: "a loan's paired category is used only for payments to that loan",
      };
    }
  }
  return null;
}

/** Checks shared by every way of writing a transaction (FR-002, FR-004, FR-014, FR-015, FR-017). */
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
  if (input.debtTransactionType != null && !loanAccountTypes.includes(account.type)) {
    return invalid("only loan accounts carry a debt type (FR-017)");
  }
  if (input.transferAccountId != null) return checkTransfer(state, input, account);
  if (input.transferTransactionId != null) return invalid("a pair id without a transfer account");
  if (input.categoryId != null) {
    const bad = checkCategory(state, input.categoryId);
    if (bad) return bad;
    if (!isOnBudget(account.type))
      return invalid("a tracking or loan account's own transactions carry no category");
    if (pairedLoan(state, input.categoryId) !== null) {
      return {
        code: "loan.pairedCategory",
        message: "a loan's paired category is used only for payments to that loan",
      };
    }
  }
  if (input.payeeId != null) {
    const missing = checkRef(state.payees, input.payeeId, state.plan.id, "payee");
    if (missing) return missing;
    if (state.payees.find((p) => p.id === input.payeeId)?.transferAccountId != null) {
      return invalid("a transfer payee is set by recording a transfer");
    }
  }
  return null;
}

function transferPayee(state: PlanState, accountId: string): string {
  const payee = state.payees.find((p) => p.transferAccountId === accountId);
  // createAccount always creates it (FR-015), so a missing one is corrupt state, not input.
  if (payee === undefined) throw new Error(`account ${accountId} has no transfer payee`);
  return payee.id;
}

export function transactionChanges(state: PlanState, input: TransactionInput): FactChange[] {
  const base = {
    planId: state.plan.id,
    date: input.date,
    memo: input.memo ?? null,
  };
  const otherId = input.transferAccountId ?? null;
  const pairId = input.transferTransactionId ?? null;
  if (otherId === null || pairId === null) {
    return [
      {
        op: "insert",
        type: "Transaction",
        row: {
          ...base,
          id: input.transactionId,
          accountId: input.accountId,
          amount: input.amount,
          payeeId: input.payeeId ?? null,
          categoryId: input.categoryId ?? null,
          transferAccountId: null,
          transferTransactionId: null,
          cleared: input.cleared,
          approved: input.approved,
          debtTransactionType: input.debtTransactionType ?? null,
          flagColor: input.flagColor ?? null,
        },
      },
    ];
  }
  const thisOnBudget = state.accounts.some((a) => a.id === input.accountId && isOnBudget(a.type));
  const category = input.categoryId ?? null;
  return [
    {
      op: "insert",
      type: "Transaction",
      row: {
        ...base,
        id: input.transactionId,
        accountId: input.accountId,
        amount: input.amount,
        payeeId: transferPayee(state, otherId),
        categoryId: thisOnBudget ? category : null,
        transferAccountId: otherId,
        transferTransactionId: pairId,
        cleared: input.cleared,
        approved: input.approved,
        debtTransactionType: input.debtTransactionType ?? null,
        flagColor: input.flagColor ?? null,
      },
    },
    {
      // The pair: the entry's state is its own, so it starts uncleared and approved, with no
      // flag (register YR-32, pending lab check).
      op: "insert",
      type: "Transaction",
      row: {
        ...base,
        id: pairId,
        accountId: otherId,
        amount: neg(money(input.amount)),
        payeeId: transferPayee(state, input.accountId),
        categoryId: thisOnBudget ? null : category,
        transferAccountId: input.accountId,
        transferTransactionId: input.transactionId,
        cleared: "uncleared",
        approved: true,
        debtTransactionType: null,
        flagColor: null,
      },
    },
  ];
}

/** Records a transaction with at most one category, or a transfer and its pair (FR-014, FR-015, FR-017). */
export const recordTransaction = defineAction<PlanState, TransactionInput>({
  name: "recordTransaction",
  input: transactionInput,
  preconditions: checkTransaction,
  apply: transactionChanges,
});
