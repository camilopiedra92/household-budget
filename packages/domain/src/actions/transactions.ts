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

const partInput = z.object({
  subtransactionId: f.id().schema,
  amount: z.number(),
  categoryId: f.id().schema.nullish(),
  payeeId: f.id().schema.nullish(),
  memo: z.string().min(1).nullish(),
  transferAccountId: f.id().schema.nullish(),
  transferTransactionId: f.id().schema.nullish(),
});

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
  /** A split's parts (FR-016); the parent then carries no category and no transfer. */
  subtransactions: z.array(partInput).optional(),
});
type TransactionInput = z.infer<typeof transactionInput>;
type Account = RowOf<"Account">;

/** What one leg says, whether it is a whole transaction or one part of a split. */
interface Leg {
  ownId: string;
  categoryId?: string | null | undefined;
  payeeId?: string | null | undefined;
  transferAccountId?: string | null | undefined;
  transferTransactionId?: string | null | undefined;
}

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });
const transferCategory = (message: string): ActionError => ({ code: "transfer.category", message });
const pairedCategory: ActionError = {
  code: "loan.pairedCategory",
  message: "a loan's paired category is used only for payments to that loan",
};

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

function checkAmount(state: PlanState, amount: number): ActionError | null {
  if (!Number.isSafeInteger(amount)) {
    return {
      code: "amount.unsafe",
      message: "the amount is not a safe integer number of milliunits",
    };
  }
  if (!fitsStep(money(amount), state.plan.currencyDecimals)) {
    return { code: "amount.precision", message: "the amount does not fit the plan's precision" };
  }
  return null;
}

/**
 * FR-015: between two budget accounts, or two off-budget ones, a transfer carries no
 * category; between a budget account and a tracking or loan account, its budget side
 * carries one. A loan's paired category is used only for transfers into that loan.
 * FR-016 applies the same checks to each part of a split.
 */
function checkTransferLeg(
  state: PlanState,
  account: Account,
  leg: Leg,
  otherId: string,
): ActionError | null {
  if (leg.transferTransactionId == null) return invalid("a transfer needs the id of its pair");
  if (otherId === account.id) return invalid("a transfer needs two different accounts");
  if (leg.payeeId != null)
    return invalid("a transfer's payee is the other account's transfer payee");
  const missing = checkRef(state.accounts, otherId, state.plan.id, "account");
  const other = state.accounts.find((a) => a.id === otherId);
  if (missing || other === undefined) return missing;
  const budgetSides = [account, other].filter((a) => isOnBudget(a.type)).length;
  if (budgetSides !== 1 && leg.categoryId != null) {
    return transferCategory(
      "a transfer between two budget, or two off-budget, accounts carries no category",
    );
  }
  if (budgetSides === 1 && leg.categoryId == null) {
    return transferCategory(
      "a transfer between a budget and a tracking or loan account needs a category",
    );
  }
  if (leg.categoryId != null) {
    const bad = checkCategory(state, leg.categoryId);
    if (bad) return bad;
    const loan = pairedLoan(state, leg.categoryId);
    const offBudget = isOnBudget(account.type) ? other : account;
    if (loan !== null && loan !== offBudget.id) return pairedCategory;
  }
  return null;
}

function checkLeg(state: PlanState, account: Account, leg: Leg): ActionError | null {
  if (leg.transferAccountId != null)
    return checkTransferLeg(state, account, leg, leg.transferAccountId);
  if (leg.transferTransactionId != null) return invalid("a pair id without a transfer account");
  if (leg.categoryId != null) {
    const bad = checkCategory(state, leg.categoryId);
    if (bad) return bad;
    if (!isOnBudget(account.type))
      return invalid("a tracking or loan account's own transactions carry no category");
    if (pairedLoan(state, leg.categoryId) !== null) return pairedCategory;
  }
  if (leg.payeeId != null) {
    const missing = checkRef(state.payees, leg.payeeId, state.plan.id, "payee");
    if (missing) return missing;
    if (state.payees.find((p) => p.id === leg.payeeId)?.transferAccountId != null) {
      return invalid("a transfer payee is set by recording a transfer");
    }
  }
  return null;
}

function checkSplit(
  state: PlanState,
  input: TransactionInput,
  account: Account,
): ActionError | null {
  const parts = input.subtransactions ?? [];
  if (
    input.categoryId != null ||
    input.transferAccountId != null ||
    input.transferTransactionId != null
  ) {
    return invalid("a split's parent carries no category and no transfer: its parts do");
  }
  if (parts.length < 2)
    return { code: "split.parts", message: "a split has at least two parts (FR-016)" };
  const ids = [
    input.transactionId,
    ...parts.flatMap((p) => [p.subtransactionId, p.transferTransactionId ?? []].flat()),
  ];
  if (new Set(ids).size !== ids.length)
    return invalid("every part, and every pair, needs an id of its own");
  for (const part of parts) {
    const bad = checkAmount(state, part.amount);
    if (bad) return bad;
  }
  // BigInt: the parts are safe integers, but their running sum need not be.
  if (parts.reduce((total, p) => total + BigInt(p.amount), 0n) !== BigInt(input.amount)) {
    return {
      code: "split.sum",
      message: "the parts do not add up to the transaction's amount (FR-016)",
    };
  }
  for (const part of parts) {
    const bad = checkLeg(state, account, { ownId: part.subtransactionId, ...part });
    if (bad) return bad;
  }
  return null;
}

/** Checks shared by every way of writing a transaction (FR-002, FR-004, FR-014 to FR-017). */
export function checkTransaction(state: PlanState, input: TransactionInput): ActionError | null {
  const badAmount = checkAmount(state, input.amount);
  if (badAmount) return badAmount;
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
  if (input.subtransactions !== undefined) return checkSplit(state, input, account);
  if (input.transferTransactionId === input.transactionId)
    return invalid("a transfer's pair needs an id of its own");
  return checkLeg(state, account, { ownId: input.transactionId, ...input });
}

function transferPayee(state: PlanState, accountId: string): string {
  const payee = state.payees.find((p) => p.transferAccountId === accountId);
  // createAccount always creates it (FR-015), so a missing one is corrupt state, not input.
  if (payee === undefined) throw new Error(`account ${accountId} has no transfer payee`);
  return payee.id;
}

const onBudget = (state: PlanState, accountId: string) =>
  state.accounts.some((a) => a.id === accountId && isOnBudget(a.type));

/**
 * The whole transaction in the other account that pairs a transfer or a transfer part. It
 * starts uncleared and approved, with no flag (register YR-32, pending lab check).
 */
function pairRow(
  state: PlanState,
  input: TransactionInput,
  leg: {
    amount: number;
    categoryId: string | null;
    memo: string | null;
    otherId: string;
    pairId: string;
  },
): FactChange {
  return {
    op: "insert",
    type: "Transaction",
    row: {
      id: leg.pairId,
      planId: state.plan.id,
      accountId: leg.otherId,
      date: input.date,
      amount: neg(money(leg.amount)),
      payeeId: transferPayee(state, input.accountId),
      categoryId: onBudget(state, input.accountId) ? null : leg.categoryId,
      transferAccountId: input.accountId,
      transferTransactionId: input.transactionId,
      memo: leg.memo,
      cleared: "uncleared",
      approved: true,
      debtTransactionType: null,
      flagColor: null,
    },
  };
}

/** Parent first, then pairs, then parts, so every reference points at a row already written. */
export function transactionChanges(state: PlanState, input: TransactionInput): FactChange[] {
  const thisOnBudget = onBudget(state, input.accountId);
  const otherId = input.transferAccountId ?? null;
  const pairId = input.transferTransactionId ?? null;
  const category = input.categoryId ?? null;
  const parent: FactChange = {
    op: "insert",
    type: "Transaction",
    row: {
      id: input.transactionId,
      planId: state.plan.id,
      accountId: input.accountId,
      date: input.date,
      amount: input.amount,
      payeeId: otherId === null ? (input.payeeId ?? null) : transferPayee(state, otherId),
      categoryId: otherId === null || thisOnBudget ? category : null,
      transferAccountId: otherId,
      transferTransactionId: pairId,
      memo: input.memo ?? null,
      cleared: input.cleared,
      approved: input.approved,
      debtTransactionType: input.debtTransactionType ?? null,
      flagColor: input.flagColor ?? null,
    },
  };
  if (otherId !== null && pairId !== null) {
    const pair = {
      amount: input.amount,
      categoryId: category,
      memo: input.memo ?? null,
      otherId,
      pairId,
    };
    return [parent, pairRow(state, input, pair)];
  }
  const parts = input.subtransactions ?? [];
  const pairs: FactChange[] = [];
  const rows: FactChange[] = [];
  for (const part of parts) {
    const partOther = part.transferAccountId ?? null;
    const partPair = part.transferTransactionId ?? null;
    const partCategory = part.categoryId ?? null;
    if (partOther !== null && partPair !== null) {
      pairs.push(
        pairRow(state, input, {
          amount: part.amount,
          categoryId: partCategory,
          memo: part.memo ?? null,
          otherId: partOther,
          pairId: partPair,
        }),
      );
    }
    rows.push({
      op: "insert",
      type: "Subtransaction",
      row: {
        id: part.subtransactionId,
        transactionId: input.transactionId,
        amount: part.amount,
        categoryId: partOther === null || thisOnBudget ? partCategory : null,
        transferAccountId: partOther,
        transferTransactionId: partPair,
        payeeId: partOther === null ? (part.payeeId ?? null) : transferPayee(state, partOther),
        memo: part.memo ?? null,
      },
    });
  }
  return [parent, ...pairs, ...rows];
}

/** Records a transaction: one category, a transfer and its pair, or a split (FR-014 to FR-017). */
export const recordTransaction = defineAction<PlanState, TransactionInput>({
  name: "recordTransaction",
  input: transactionInput,
  preconditions: checkTransaction,
  apply: transactionChanges,
});
