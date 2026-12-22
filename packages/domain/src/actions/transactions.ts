import * as z from "zod";
import { money, neg } from "../money/money.ts";
import { fitsStep } from "../money/precision.ts";
import { f } from "../ontology/fields.ts";
import {
  flagColors,
  isOnBudget,
  loanAccountTypes,
  notImported,
  objectTypes,
  type PlanState,
  type RowOf,
} from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";
import { foldText } from "../engine/payees.ts";
import { defaultCategoryOf, withDefaultUpkeep } from "./payee-defaults.ts";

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
export type TransactionInput = z.infer<typeof transactionInput>;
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

const loanCategory: ActionError = {
  code: "loan.pairedCategory",
  message: "a payment to a paired loan carries the loan's category",
};

/** The loan a category is paired to, if any (Loan Accounts article; data-model Category.linkedAccountId). */
export function pairedLoan(state: PlanState, categoryId: string): string | null {
  const linked = state.categories.find((c) => c.id === categoryId)?.linkedAccountId ?? null;
  const account = state.accounts.find((a) => a.id === linked);
  return account !== undefined && loanAccountTypes.includes(account.type) ? account.id : null;
}

/**
 * The category a transfer between these accounts must carry: a paired loan's, when one side is that
 * loan and the other a budget account, whichever way the money goes (register YR-88, Lab L-137 and
 * L-143; client `validatePaymentToLoanAccountCategory`, `wrapper.pretty.js:143822`). None otherwise.
 */
export function loanCategoryFor(
  state: PlanState,
  accountId: string,
  otherId: string | null | undefined,
): string | null {
  const sides = state.accounts.filter((a) => a.id === accountId || a.id === otherId);
  const loan = sides.find((a) => !isOnBudget(a.type));
  if (sides.length !== 2 || loan === undefined || !sides.some((a) => isOnBudget(a.type)))
    return null;
  return (
    state.categories.find(
      (c) => c.kind === "standard" && !c.deleted && c.linkedAccountId === loan.id,
    )?.id ?? null
  );
}

/** A line as the pairing rule reads it: which line, between which accounts, in which category. */
const lineKey = (accountId: string, leg: Leg) =>
  JSON.stringify([leg.ownId, accountId, leg.transferAccountId ?? null, leg.categoryId ?? null]);

/** An entry's lines: itself, or its parts. */
const legsOf = (entry: Entry): Leg[] =>
  entry.subtransactions === undefined
    ? [{ ...entry, ownId: entry.transactionId }]
    : entry.subtransactions.map((part) => ({ ...part, ownId: part.subtransactionId }));

/** An entry as it is stored, for an edit of it. */
type StoredEntry = Entry & Pick<TransactionInput, "accountId">;

/**
 * Whether the pairing rule leaves a line alone (FR-004, research R2): a migration carries YNAB's
 * payments whatever their category, and an edit may keep a line it found stored, or an entry made
 * before the pairing could not have its memo changed.
 */
function pairingExempt(
  state: PlanState,
  account: Account,
  leg: Leg,
  stored: StoredEntry | undefined,
): boolean {
  if (isMigration(state.actor)) return true;
  if (stored === undefined) return false;
  const key = lineKey(account.id, leg);
  return legsOf(stored).some((held) => lineKey(stored.accountId, held) === key);
}

export function checkCategory(state: PlanState, categoryId: string): ActionError | null {
  const missing = checkRef(state.categories, categoryId, state.plan.id, "Category");
  if (missing) return missing;
  const category = state.categories.find((c) => c.id === categoryId);
  if (category?.deleted === true) {
    return { code: "ref.missing", message: "the category is deleted" };
  }
  // YNAB never files a transaction to a card's payment category: its web app makes that choice
  // a transfer to the card, its API files it as Uncategorized (YR-35, lab L-72, 2026-12-12).
  if (category?.kind === "creditCardPayment") {
    return { code: "category.system", message: "a card's payment category takes no transaction" };
  }
  // Uncategorized is the absence of a category: YNAB stores no id for it (both real plans,
  // 2026-12-12), so one fact has one form.
  if (category?.kind === "uncategorized") {
    return { code: "category.system", message: "leave the category empty for Uncategorized" };
  }
  return null;
}

export function checkAmount(state: PlanState, amount: number): ActionError | null {
  if (!Number.isSafeInteger(amount)) {
    return {
      code: "amount.unsafe",
      message: "the amount is not a safe integer number of milliunits",
    };
  }
  // YNAB's API accepts and keeps amounts off the plan's step, so a migration carries them as YNAB
  // holds them; a member's write keeps refusing them (docs/ynab-reference.md YR-74).
  if (!fitsStep(money(amount), state.plan.currencyDecimals) && !isMigration(state.actor)) {
    return { code: "amount.precision", message: "the amount does not fit the plan's precision" };
  }
  return null;
}

/**
 * FR-015: between two budget accounts, or two off-budget ones, a transfer carries no
 * category; between a budget account and a tracking or loan account, its budget side may
 * carry one, or none: YNAB's web app saves it uncategorised, flagged "This needs a category",
 * and counts it under Uncategorized (Lab L-94; YR-10, L-41). A loan's paired category is used only for
 * transfers with that loan, and they carry no other (FR-003, YR-88), but for pairingExempt's lines.
 * FR-016 applies the same checks to each part of a split.
 */
function checkTransferLeg(
  state: PlanState,
  account: Account,
  leg: Leg,
  otherId: string,
  exempt: boolean,
): ActionError | null {
  if (otherId === account.id) return invalid("a transfer needs two different accounts");
  if (leg.payeeId != null)
    return invalid("a transfer's payee is the other account's transfer payee");
  const missing = checkRef(state.accounts, otherId, state.plan.id, "Account");
  const other = state.accounts.find((a) => a.id === otherId);
  if (missing || other === undefined) return missing;
  const budgetSides = [account, other].filter((a) => isOnBudget(a.type)).length;
  if (budgetSides !== 1 && leg.categoryId != null) {
    return transferCategory(
      "a transfer between two budget, or two off-budget, accounts carries no category",
    );
  }
  if (leg.categoryId != null) {
    const bad = checkCategory(state, leg.categoryId);
    if (bad) return bad;
  }
  if (exempt) return null;
  const needed = loanCategoryFor(state, account.id, otherId);
  if (needed !== null) return leg.categoryId === needed ? null : loanCategory;
  return leg.categoryId != null && pairedLoan(state, leg.categoryId) !== null
    ? pairedCategory
    : null;
}

function checkLeg(
  state: PlanState,
  account: Account,
  leg: Leg,
  stored?: StoredEntry,
): ActionError | null {
  const exempt = pairingExempt(state, account, leg, stored);
  if (leg.transferAccountId != null)
    return checkTransferLeg(state, account, leg, leg.transferAccountId, exempt);
  if (leg.transferTransactionId != null) return invalid("a pair id without a transfer account");
  if (leg.categoryId != null) {
    const bad = checkCategory(state, leg.categoryId);
    if (bad) return bad;
    if (!isOnBudget(account.type))
      return invalid("a tracking or loan account's own transactions carry no category");
    if (!exempt && pairedLoan(state, leg.categoryId) !== null) return pairedCategory;
  }
  if (leg.payeeId != null) {
    const missing = checkRef(state.payees, leg.payeeId, state.plan.id, "Payee");
    if (missing) return missing;
    if (state.payees.find((p) => p.id === leg.payeeId)?.transferAccountId != null) {
      return invalid("a transfer payee is set by recording a transfer");
    }
  }
  return null;
}

/** What a transaction and a schedule share: the lines whose rules FR-014 to FR-016 set. */
export type Entry = Pick<
  TransactionInput,
  | "transactionId"
  | "amount"
  | "categoryId"
  | "payeeId"
  | "transferAccountId"
  | "transferTransactionId"
  | "subtransactions"
>;

function checkSplit(
  state: PlanState,
  input: Entry,
  account: Account,
  stored?: StoredEntry,
): ActionError | null {
  const parts = input.subtransactions ?? [];
  // YNAB's API refuses one ("subtransactions are not allowed on tracking accounts", a loan
  // account alike) and its web app offers none (lab YR-33, 2026-12-12, session 7).
  if (!isOnBudget(account.type)) return invalid("a tracking or loan account takes no split");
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
    const bad = checkLeg(state, account, { ownId: part.subtransactionId, ...part }, stored);
    if (bad) return bad;
  }
  return null;
}

/**
 * Checks shared by every way of writing a transaction (FR-002, FR-004, FR-014 to FR-017). An edit
 * gives the entry as `currentInput` reads it: a loan side stores no category and borrows the budget
 * side's, so a stored row compared as it is would look changed.
 */
export function checkTransaction(
  state: PlanState,
  input: TransactionInput,
  stored?: TransactionInput,
): ActionError | null {
  const badAmount = checkAmount(state, input.amount);
  if (badAmount) return badAmount;
  // A person's entry after today is a schedule (FR-014). The migration carries what YNAB holds,
  // and YNAB dates an API-created account's starting balance by its server's UTC date, after
  // the plan's today in the evening west of UTC (Lab L-100; constitution VI).
  if (input.date > state.today && !isMigration(state.actor)) {
    return {
      code: "date.future",
      message: "a transaction after today is a scheduled transaction (FR-014)",
    };
  }
  const account = state.accounts.find((a) => a.id === input.accountId);
  const missingAccount = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
  if (missingAccount || account === undefined) return missingAccount;
  if (input.debtTransactionType != null && !loanAccountTypes.includes(account.type)) {
    return invalid("only loan accounts carry a debt type (FR-017)");
  }
  // A recorded transfer, whole or in a part, names its pair's client-generated id (FR-015); a
  // schedule's legs have none until an occurrence is entered.
  const legs = [input, ...(input.subtransactions ?? [])];
  if (legs.some((leg) => leg.transferAccountId != null && leg.transferTransactionId == null)) {
    return invalid("a transfer needs the id of its pair");
  }
  return checkEntry(state, input, account, stored);
}

/** The checks a transaction's or a schedule's lines must pass, on an account already found. */
export function checkEntry(
  state: PlanState,
  entry: Entry,
  account: Account,
  stored?: StoredEntry,
): ActionError | null {
  if (entry.subtransactions !== undefined) return checkSplit(state, entry, account, stored);
  if (entry.transferTransactionId != null && entry.transferTransactionId === entry.transactionId)
    return invalid("a transfer's pair needs an id of its own");
  return checkLeg(state, account, { ownId: entry.transactionId, ...entry }, stored);
}

export function transferPayee(state: PlanState, accountId: string): string {
  const payee = state.payees.find((p) => p.transferAccountId === accountId);
  // createAccount always creates it (FR-015), so a missing one is corrupt state, not input.
  if (payee === undefined) throw new Error(`account ${accountId} has no transfer payee`);
  return payee.id;
}

const onBudget = (state: PlanState, accountId: string) =>
  state.accounts.some((a) => a.id === accountId && isOnBudget(a.type));

/**
 * The debt type YNAB writes on an entry in a loan, from its sign and whether it is a transfer:
 * money out is a charge; money in is a payment on a transfer side and a credit on an ordinary
 * entry. No other account carries one. It writes it on creation and again when an edit moves
 * the entry (register YR-38, lab L-54, L-55 and session 8).
 */
function debtTypeOf(state: PlanState, accountId: string, amount: number, transfer: boolean) {
  const isLoan = state.accounts.some(
    (a) => a.id === accountId && loanAccountTypes.includes(a.type),
  );
  if (!isLoan) return null;
  // Zero counts as money in, on either kind of entry (lab session 8).
  if (amount < 0) return "charge" as const;
  return transfer ? ("payment" as const) : ("credit" as const);
}

/**
 * The whole transaction in the other account that pairs a transfer or a transfer part. It
 * starts uncleared, with the entry's approved; a whole transfer's pair shares its flag, a part's
 * pair starts with none (register YR-32, YR-33, lab 2026-12-12).
 */
function pairRow(
  state: PlanState,
  input: TransactionInput,
  leg: {
    amount: number;
    categoryId: string | null;
    memo: string | null;
    flagColor: TransactionInput["flagColor"] | null;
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
      approved: input.approved,
      debtTransactionType: debtTypeOf(state, leg.otherId, -leg.amount, true),
      flagColor: leg.flagColor ?? null,
      ...notImported,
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
      amount: money(input.amount),
      payeeId: otherId === null ? (input.payeeId ?? null) : transferPayee(state, otherId),
      categoryId: otherId === null || thisOnBudget ? category : null,
      transferAccountId: otherId,
      transferTransactionId: pairId,
      memo: input.memo ?? null,
      cleared: input.cleared,
      approved: input.approved,
      // A type given on the entry wins, none included: the migration gives YNAB's.
      debtTransactionType:
        input.debtTransactionType === undefined
          ? debtTypeOf(state, input.accountId, input.amount, otherId !== null)
          : input.debtTransactionType,
      flagColor: input.flagColor ?? null,
      ...notImported,
    },
  };
  if (otherId !== null && pairId !== null) {
    const pair = {
      amount: input.amount,
      categoryId: category,
      memo: input.memo ?? null,
      flagColor: input.flagColor ?? null,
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
          // A part's pair starts unflagged, whatever the split's flag, and a later flag on the
          // split leaves it so (YR-33, lab session 8, 2026-12-12, web app).
          flagColor: null,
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
        amount: money(part.amount),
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

/**
 * A debt type given on an entry: YNAB writes it from the entry and its API ignores one given
 * (YR-38, lab session 8), so only the migration gives one, YNAB's stored value. An edit may
 * resend the stored value, as a whole row does. Ours refuses rather than drop it (kept ours).
 */
function checkGivenDebtType(
  state: PlanState,
  given: string | null | undefined,
  stored?: string | null,
): ActionError | null {
  if (given === undefined || isMigration(state.actor) || given === stored) return null;
  return migrationOnly("gives an entry's debt type: it follows the entry (YR-38)");
}

/** Records a transaction: one category, a transfer and its pair, or a split (FR-014 to FR-017). */
/**
 * A whole, non-transfer entry brought without a category takes its payee's default (FR-013); one
 * given as null stays uncategorised, as the member chose.
 */
function withDefault(state: PlanState, input: TransactionInput): TransactionInput {
  const whole = (input.subtransactions ?? []).length === 0 && input.transferAccountId == null;
  return input.categoryId === undefined && whole
    ? { ...input, categoryId: defaultCategoryOf(state, input.payeeId, input.accountId) }
    : input;
}

export const recordTransaction = defineAction<PlanState, TransactionInput>({
  name: "recordTransaction",
  input: transactionInput,
  preconditions: (state, input) =>
    checkTransaction(state, withDefault(state, input)) ??
    checkGivenDebtType(state, input.debtTransactionType),
  apply: (state, input) =>
    withDefaultUpkeep(state, transactionChanges(state, withDefault(state, input))),
});

type TransactionRow = RowOf<"Transaction">;
type Row = Readonly<Record<string, unknown>>;

/** The pair a split part created: it changes only through its split, so the total stays whole. */
function isSplitPartPair(state: PlanState, id: string): boolean {
  return state.subtransactions.some((s) => s.transferTransactionId === id);
}

function findTransaction(state: PlanState, id: string): TransactionRow | ActionError {
  const missing = checkRef(state.transactions, id, state.plan.id, "Transaction");
  const tx = state.transactions.find((t) => t.id === id);
  if (missing || tx === undefined)
    return missing ?? { code: "ref.missing", message: "no such transaction" };
  if (isSplitPartPair(state, id)) {
    return invalid("this transaction pairs part of a split: change it through that split");
  }
  return tx;
}

/** Every row a transaction owns: itself, its parts, and the pairs of it and of its parts. */
function ownedRows(state: PlanState, tx: TransactionRow) {
  const parts = state.subtransactions.filter((s) => s.transactionId === tx.id);
  const pairIds = new Set(
    [tx.transferTransactionId, ...parts.map((p) => p.transferTransactionId)].filter(
      (id) => id !== null,
    ),
  );
  return { parts, pairs: state.transactions.filter((t) => pairIds.has(t.id)) };
}

/** The input that would record this transaction as it stands, to merge an edit into. */
export function currentInput(state: PlanState, tx: TransactionRow): TransactionInput {
  const { parts, pairs } = ownedRows(state, tx);
  const pairOf = (id: string | null) => pairs.find((p) => p.id === id);
  // A split part's pair names the split, whose part pointing back at it holds the budget side's
  // category (review F3).
  const partOfSplit = state.subtransactions.find((p) => p.transferTransactionId === tx.id);
  const budgetSideCategory = (own: string | null, pairId: string | null) =>
    onBudget(state, tx.accountId) ? own : ((partOfSplit ?? pairOf(pairId))?.categoryId ?? null);
  const isTransfer = tx.transferAccountId !== null;
  return {
    transactionId: tx.id,
    accountId: tx.accountId,
    date: tx.date,
    amount: tx.amount,
    payeeId: isTransfer ? null : tx.payeeId,
    categoryId: isTransfer
      ? budgetSideCategory(tx.categoryId, tx.transferTransactionId)
      : tx.categoryId,
    transferAccountId: tx.transferAccountId,
    transferTransactionId: tx.transferTransactionId,
    memo: tx.memo,
    cleared: tx.cleared,
    approved: tx.approved,
    flagColor: tx.flagColor,
    // No debt type: the rule writes one, and diff keeps the stored one while the entry stays
    // put (YR-38).
    ...(parts.length === 0
      ? {}
      : {
          subtransactions: parts.map((p) => ({
            subtransactionId: p.id,
            amount: p.amount,
            categoryId:
              p.transferAccountId === null
                ? p.categoryId
                : budgetSideCategory(p.categoryId, p.transferTransactionId),
            payeeId: p.transferAccountId === null ? p.payeeId : null,
            memo: p.memo,
            transferAccountId: p.transferAccountId,
            transferTransactionId: p.transferTransactionId,
          })),
        }),
  };
}

const transactionPatch = transactionInput
  .omit({ transactionId: true, subtransactions: true })
  .partial()
  .extend({
    transactionId: f.id().schema,
    /** Replaces the parts; an empty list makes the transaction whole again. */
    subtransactions: z.array(partInput).optional(),
    /**
     * Memo and flag are stored per side. YNAB's web app writes an edit of them on both sides
     * (lab YR-32, YR-33); its API writes a flag on one side (lab L-53, 2026-12-12), and a real
     * plan holds pairs that differ. `sideOnly` writes them on this row alone, as YNAB holds
     * them: the migration's write. Without it the edit behaves as the web app's.
     */
    sideOnly: z.literal(true).optional(),
    /**
     * The id of the IS renaming rule a correction of an imported payee writes, when it writes a new
     * one (research R5): ids come from the client (constitution V).
     */
    renameRuleId: f.id().schema.optional(),
  });
type TransactionPatch = Omit<z.infer<typeof transactionPatch>, "renameRuleId">;

function merged(state: PlanState, tx: TransactionRow, patch: TransactionPatch): TransactionInput {
  const { subtransactions, ...fields } = patch;
  // Absent and undefined both mean "unchanged"; null clears. fromEntries loses the key types.
  // sideOnly says how to write the edit, not what the transaction holds.
  const defined = Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => value !== undefined && key !== "sideOnly"),
  ) as Partial<Omit<TransactionInput, "subtransactions">>;
  const next: TransactionInput = { ...currentInput(state, tx), ...defined };
  // Ending a transfer ends its pair, unless the edit names a new one.
  if (patch.transferAccountId === null && patch.transferTransactionId === undefined) {
    next.transferTransactionId = null;
  }
  // A side whose transfer ends keeps its own category, not the one its input borrows from the
  // budget side: YNAB's API ends a loan side's transfer with none given (YR-38, session 7).
  if (
    tx.transferAccountId !== null &&
    next.transferAccountId == null &&
    patch.categoryId === undefined
  ) {
    next.categoryId = tx.categoryId;
  }
  if (subtransactions === undefined) return next;
  if (subtransactions.length > 0) return { ...next, subtransactions };
  delete next.subtransactions;
  return next;
}

/**
 * What each side of a transfer keeps as its own on an edit. Memo, flag and approved are shared:
 * an edit on either side shows on both (lab YR-32, 2026-12-12; approved in session 7, through
 * the web app and the API); cleared is each side's own. A split part's pair keeps its approved
 * too (YR-33, session 7). Debt type is each side's own, kept unless the edit moves the side
 * (see diff).
 */
const pairOwnFields = ["cleared"] as const;

/**
 * An entry YNAB writes a new debt type on (YR-38): its account changed, money now goes the
 * other way (zero counts as in), or it transfers to a new account. Ending a transfer alone is
 * no move: the loan side made ordinary kept `payment` (lab sessions 7 and 8).
 */
const sideMoved = (prior: Row, row: Readonly<Record<string, unknown>>) =>
  prior["accountId"] !== row["accountId"] ||
  Number(prior["amount"]) < 0 !== Number(row["amount"]) < 0 ||
  (row["transferAccountId"] !== null && prior["transferAccountId"] !== row["transferAccountId"]);

/**
 * Turns the rows a transaction owns before and after an edit into the fewest changes:
 * deletes, then updates of changed fields and inserts. Parts are deleted before their parent:
 * that foreign key is checked per statement. Pairs may go in any order, since their foreign
 * keys are checked at commit (store migration 0001).
 */
function diff(
  state: PlanState,
  before: TransactionRow,
  after: readonly FactChange[],
  options: { sideOnly?: boolean; debtTypeGiven?: boolean } = {},
): FactChange[] {
  const { sideOnly = false, debtTypeGiven = false } = options;
  const { parts, pairs } = ownedRows(state, before);
  const old = new Map<string, Row>(
    [before, ...pairs, ...parts].map((r) => [r.id, r as unknown as Row]),
  );
  const keep = new Set(after.map((c) => (c.op === "insert" && "id" in c.row ? c.row.id : "")));
  const deletes: FactChange[] = [
    ...parts
      .filter((p) => !keep.has(p.id))
      .map((p): FactChange => ({ op: "delete", type: "Subtransaction", key: { id: p.id } })),
    ...[before, ...pairs]
      .filter((t) => !keep.has(t.id))
      .map((t): FactChange => ({ op: "delete", type: "Transaction", key: { id: t.id } })),
  ];
  const writes: FactChange[] = [];
  for (const change of after) {
    if (change.op !== "insert" || !("id" in change.row)) continue;
    const id = change.row.id;
    const prior = old.get(id);
    if (prior === undefined) {
      writes.push(change);
      continue;
    }
    const isPair = pairs.some((p) => p.id === id);
    // Its role after the edit decides: a split part's pair keeps its own flag, also when it
    // was a whole transfer's pair before; a whole transfer's pair shares the flag.
    const ofPart = after.some(
      (c) => c.op === "insert" && c.type === "Subtransaction" && c.row.transferTransactionId === id,
    );
    const row: Record<string, unknown> = { ...change.row };
    // The rebuilt row carries no import fields: only an import, a match or an unmatch writes
    // them (FR-002, R4), so an edit keeps what the row holds.
    if (change.type === "Transaction") {
      for (const field of Object.keys(notImported)) row[field] = prior[field];
    }
    if (isPair) for (const field of pairOwnFields) row[field] = prior[field];
    // An entry keeps its stored debt type, none included, until an edit moves it or gives
    // it one (lab L-55, sessions 7 and 8, YR-38).
    const given = debtTypeGiven && id === before.id;
    if (change.type === "Transaction" && !given && !sideMoved(prior, row)) {
      row["debtTransactionType"] = prior["debtTransactionType"];
    }
    // A split part's pair keeps its flag and approved; the part has none to share (lab YR-33).
    if (ofPart) {
      row["flagColor"] = prior["flagColor"];
      row["approved"] = prior["approved"];
    }
    if (sideOnly && isPair) {
      row["memo"] = prior["memo"];
      row["flagColor"] = prior["flagColor"];
      row["approved"] = prior["approved"];
    }
    const changed = Object.entries(row).filter(([key, value]) => prior[key] !== value);
    if (changed.length > 0)
      writes.push({ op: "update", type: change.type, row: { id, ...Object.fromEntries(changed) } });
  }
  return [...deletes, ...writes];
}

/**
 * What may change on a split part's pair; the rest changes through its split (YR-33). Its debt
 * type is its own, as on a whole transfer's side (YR-38).
 */
const partPairFields = new Set([
  "transactionId",
  "memo",
  "cleared",
  "approved",
  "flagColor",
  "debtTransactionType",
]);

/**
 * An edit of a split part's pair, as YNAB allows it (lab YR-33, 2026-12-12): its memo, shared
 * with the part, and its own cleared, flag and approved (session 7: approving the split leaves it).
 */
function partPairEdit(state: PlanState, patch: TransactionPatch): FactChange[] {
  const pair = state.transactions.find((t) => t.id === patch.transactionId);
  const part = state.subtransactions.find((p) => p.transferTransactionId === patch.transactionId);
  if (pair === undefined || part === undefined) throw new Error("not a split part's pair");
  const prior = pair as unknown as Row;
  const changed = Object.entries(patch).filter(
    ([key, value]) =>
      key !== "transactionId" && key !== "sideOnly" && value !== undefined && prior[key] !== value,
  );
  const changes: FactChange[] = [];
  if (changed.length > 0) {
    changes.push({
      op: "update",
      type: "Transaction",
      row: { id: pair.id, ...Object.fromEntries(changed) },
    });
  }
  if (patch.sideOnly !== true && patch.memo !== undefined && patch.memo !== part.memo) {
    changes.push({ op: "update", type: "Subtransaction", row: { id: part.id, memo: patch.memo } });
  }
  return changes;
}

/** Folds later updates of a row into its first, so an Action writes each row once. */
export function oneUpdatePerRow(changes: readonly FactChange[]): FactChange[] {
  const out: FactChange[] = [];
  const first = new Map<string, number>();
  for (const change of changes) {
    if (change.op !== "update") {
      out.push(change);
      continue;
    }
    const key = `${change.type}:${String(change.row["id"])}`;
    const at = first.get(key);
    if (at === undefined) {
      first.set(key, out.length);
      out.push(change);
    } else {
      const earlier = out[at] as Extract<FactChange, { op: "update" }>;
      out[at] = { ...earlier, row: { ...earlier.row, ...change.row } };
    }
  }
  return out;
}

/**
 * A split part's pair moved to another account, as the split's own edit: its part then
 * transfers there and the pair keeps its id (web app "Move to Account", lab YR-33, 2026-12-12,
 * session 7). A part left with one budget side keeps its category, or none, which counts as
 * Uncategorized (YR-10); between two budget, or two off-budget, accounts it carries none. Moving it into the
 * split's own account is refused by the split's checks, as YNAB moves nothing.
 */
function movedPartPair(
  state: PlanState,
  pairId: string,
  accountId: string,
): { split: TransactionRow; current: TransactionInput; input: TransactionInput } {
  const part = state.subtransactions.find((p) => p.transferTransactionId === pairId);
  const split = state.transactions.find((t) => t.id === part?.transactionId);
  if (part === undefined || split === undefined) throw new Error("not a split part's pair");
  const current = currentInput(state, split);
  const oneBudgetSide = onBudget(state, split.accountId) !== onBudget(state, accountId);
  const subtransactions = (current.subtransactions ?? []).map((p) =>
    p.subtransactionId === part.id
      ? { ...p, transferAccountId: accountId, categoryId: oneBudgetSide ? p.categoryId : null }
      : p,
  );
  return { split, current, input: { ...current, subtransactions } };
}

/**
 * The edit as the rules see it: a type only the migration gives (checkGivenDebtType), so one
 * resent by anyone else, at its stored value, is no type given and a move still writes the
 * rule's (review of a474f35, F1).
 */
function asGiven(state: PlanState, patch: TransactionPatch): TransactionPatch {
  if (isMigration(state.actor) || patch.debtTransactionType === undefined) return patch;
  const rest = { ...patch };
  delete rest.debtTransactionType;
  return rest;
}

/** Edits a transaction, its parts and its pairs together (FR-015, FR-016, FR-017). */
/**
 * The IS rule a correction of an imported payee writes (FR-011; How to Rename Payees: IS rules "are
 * automatically created when you edit the payee", https://support.ynab.com/en_us/how-to-rename-payees-BkotNUSyo):
 * on the imported text, for a standard payee. The text's IS rule moves to the new payee rather than
 * one more being added, so the latest correction is the one later imports follow (US3-AS1); none is
 * written while the text is a payee marked "don't rename" (US3-AS5), nor for a manual transaction.
 */
function correctionRule(
  state: PlanState,
  tx: TransactionRow,
  patch: TransactionPatch,
  ruleId: string | undefined,
): { changes: FactChange[]; needsId: boolean } {
  const none = { changes: [], needsId: false };
  const text = tx.importPayeeName;
  const target = state.payees.find((p) => p.id === patch.payeeId);
  if (text === null || target === undefined || target.id === tx.payeeId) return none;
  if (target.kind !== "standard" || target.transferAccountId !== null) return none;
  const key = foldText(text);
  const own = state.payees.find((p) => p.kind === "standard" && foldText(p.name) === key);
  if (own?.renameOnImport === false) return none;
  const rules = state.payeeRenameRules.filter((r) => r.operator === "is" && r.operandKey === key);
  const kept = rules.find((r) => r.payeeId === target.id) ?? rules[0];
  const others: FactChange[] = rules
    .filter((r) => r !== kept)
    .map((r) => ({ op: "delete", type: "PayeeRenameRule", key: { id: r.id } }));
  if (kept !== undefined) {
    const moved: FactChange[] =
      kept.payeeId === target.id
        ? []
        : [{ op: "update", type: "PayeeRenameRule", row: { ...kept, payeeId: target.id } }];
    return { changes: [...others, ...moved], needsId: false };
  }
  if (ruleId === undefined) return { changes: [], needsId: true };
  const row = {
    id: ruleId,
    planId: state.plan.id,
    payeeId: target.id,
    operator: "is" as const,
    operand: text,
    operandKey: key,
  };
  return { changes: [{ op: "insert", type: "PayeeRenameRule", row }], needsId: false };
}

/**
 * The text's other unapproved imports still under the corrected row's old payee, given the new one
 * when the correction writes a new IS rule; a moved rule renames none (Lab L-134, observed
 * 2026-12-21). Not observed: an approved sibling, which is left as it is. The renames leave the
 * payees' default categories as they are: after L-134, the new payee showed none though a renamed
 * row carried one.
 */
function siblingRenames(
  state: PlanState,
  tx: TransactionRow,
  payeeId: string | null | undefined,
  rule: readonly FactChange[],
): FactChange[] {
  const created = rule.some((c) => c.op === "insert" && c.type === "PayeeRenameRule");
  if (!created || tx.importPayeeName === null) return [];
  const key = foldText(tx.importPayeeName);
  return state.transactions
    .filter(
      (t) =>
        t.id !== tx.id &&
        !t.approved &&
        t.transferAccountId === null &&
        t.payeeId === tx.payeeId &&
        t.importPayeeName !== null &&
        foldText(t.importPayeeName) === key,
    )
    .map((t): FactChange => ({ op: "update", type: "Transaction", row: { id: t.id, payeeId } }));
}

/**
 * The changes an edit makes to a transaction, its parts, its pairs and its payee's IS rule, before
 * the payee-default upkeep and the renames a new rule brings: what `updateTransaction` writes, and
 * what a hand match writes to give the entered row the bank's amount, which leaves defaults as they
 * are.
 */
export function transactionEdit(
  state: PlanState,
  given: z.infer<typeof transactionPatch>,
): FactChange[] {
  const { renameRuleId, ...input } = given;
  const patch = asGiven(state, input);
  if (isSplitPartPair(state, patch.transactionId)) {
    const { accountId, ...own } = patch;
    const pair = state.transactions.find((t) => t.id === patch.transactionId);
    if (accountId === undefined || accountId === pair?.accountId) return partPairEdit(state, own);
    const { split, input } = movedPartPair(state, patch.transactionId, accountId);
    // A type given with the move is written in the new account even when it equals the old
    // one: partPairEdit compares with the row before the move, which the move's rule rewrote.
    const given: FactChange[] =
      patch.debtTransactionType === undefined
        ? []
        : [
            {
              op: "update",
              type: "Transaction",
              row: { id: patch.transactionId, debtTransactionType: patch.debtTransactionType },
            },
          ];
    return oneUpdatePerRow([
      ...diff(state, split, transactionChanges(state, input)),
      ...partPairEdit(state, own),
      ...given,
    ]);
  }
  const tx = findTransaction(state, patch.transactionId);
  if ("code" in tx) throw new Error(tx.message);
  return [
    ...diff(state, tx, transactionChanges(state, merged(state, tx, patch)), {
      sideOnly: patch.sideOnly === true,
      debtTypeGiven: patch.debtTransactionType !== undefined,
    }),
    ...correctionRule(state, tx, patch, renameRuleId).changes,
  ];
}

export const updateTransaction = defineAction<PlanState, z.infer<typeof transactionPatch>>({
  name: "updateTransaction",
  input: transactionPatch,
  preconditions: (state, given) => {
    const { renameRuleId, ...input } = given;
    const stored = state.transactions.find((t) => t.id === input.transactionId);
    // A reconciled entry stays reconciled (FR-022, US5-AS4); the migration carries whatever
    // state YNAB holds.
    if (
      stored?.cleared === "reconciled" &&
      input.cleared !== undefined &&
      input.cleared !== "reconciled" &&
      !isMigration(state.actor)
    ) {
      return {
        code: "transaction.reconciled",
        message: "a reconciled transaction cannot be unreconciled (FR-022)",
      };
    }
    // References first, from anyone: a missing entry reports itself below, a missing account
    // here. Then a new type outside a loan is invalid input, as on a record; only then is a
    // type given the migration's alone.
    if (stored !== undefined) {
      const given = input.debtTransactionType;
      const targetId = input.accountId ?? stored.accountId;
      const target = state.accounts.find((a) => a.id === targetId);
      if (target === undefined) return checkRef(state.accounts, targetId, state.plan.id, "Account");
      if (
        given != null &&
        given !== stored.debtTransactionType &&
        !loanAccountTypes.includes(target.type)
      ) {
        return invalid("only loan accounts carry a debt type (FR-017)");
      }
      const givenType = checkGivenDebtType(state, given, stored.debtTransactionType);
      if (givenType) return givenType;
    }
    const patch = asGiven(state, input);
    if (isSplitPartPair(state, patch.transactionId)) {
      const pair = state.transactions.find((t) => t.id === patch.transactionId) as unknown as Row;
      if (patch.accountId !== undefined && patch.accountId !== pair["accountId"]) {
        const { input, current } = movedPartPair(state, patch.transactionId, patch.accountId);
        const moved = checkTransaction(state, input, current);
        if (moved) return moved;
      }
      // A field resent at its current value changes nothing, so a client may send the whole row.
      const locked = Object.entries(patch).filter(
        ([key, value]) =>
          value !== undefined &&
          key !== "sideOnly" &&
          key !== "accountId" &&
          !partPairFields.has(key) &&
          pair[key] !== value,
      );
      if (locked.length > 0) {
        return invalid(
          `${locked.map(([key]) => key).join(", ")} of a split part's pair change through its split`,
        );
      }
      // A type given with a move belongs to the account the pair ends up in.
      const account = state.accounts.find((a) => a.id === (patch.accountId ?? pair["accountId"]));
      if (
        patch.debtTransactionType != null &&
        (account === undefined || !loanAccountTypes.includes(account.type))
      ) {
        return invalid("only loan accounts carry a debt type (FR-017)");
      }
      return checkRef(state.transactions, patch.transactionId, state.plan.id, "Transaction");
    }
    const tx = findTransaction(state, patch.transactionId);
    if ("code" in tx) return tx;
    const invalidEntry = checkTransaction(state, merged(state, tx, patch), currentInput(state, tx));
    if (invalidEntry) return invalidEntry;
    return correctionRule(state, tx, patch, renameRuleId).needsId && renameRuleId === undefined
      ? invalid("correcting an imported payee writes an IS rule, which needs renameRuleId (R5)")
      : null;
  },
  apply: (state, given) => {
    const edit = transactionEdit(state, given);
    if (isSplitPartPair(state, given.transactionId)) return edit;
    const tx = findTransaction(state, given.transactionId);
    if ("code" in tx) throw new Error(tx.message);
    const { renameRuleId, ...input } = given;
    const patch = asGiven(state, input);
    const rule = correctionRule(state, tx, patch, renameRuleId).changes;
    return [...withDefaultUpkeep(state, edit), ...siblingRenames(state, tx, patch.payeeId, rule)];
  },
});

/** Deletes a transaction with its parts and every pair they made (FR-015, FR-016). */
/** The import id a transaction carries, or its partner holds when an API row matched it (L-122). */
export function importIdOf(state: PlanState, tx: TransactionRow): string | null {
  return (
    tx.importId ??
    state.matchedPartners.find((p) => p.transactionId === tx.id)?.fields.importId ??
    null
  );
}

/** The transactions a deletion takes: the transaction and its transfer pairs, its parts' included. */
const gone = (state: PlanState, tx: TransactionRow): TransactionRow[] => [
  tx,
  ...ownedRows(state, tx).pairs,
];

const deleteInput = z.object({
  transactionId: f.id().schema,
  /** When the import id of an imported transaction is blocked; required for one (R3). */
  blockedAt: f.timestamp().schema.optional(),
});

/**
 * Deletes a transaction with its parts and transfer pairs. Each imported one's import id is blocked
 * in its account, so it never imports again, and each matched one's partner goes with it ("Approving
 * and Matching Transactions": "Once a transaction is rejected or deleted, it won't import again",
 * https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i; data-model
 * MatchedPartner).
 */
export const deleteTransaction = defineAction<PlanState, z.infer<typeof deleteInput>>({
  name: "deleteTransaction",
  input: deleteInput,
  preconditions: (state, input) => {
    const tx = findTransaction(state, input.transactionId);
    if ("code" in tx) return tx;
    if (
      gone(state, tx).some((t) => importIdOf(state, t) !== null) &&
      input.blockedAt === undefined
    ) {
      return invalid("deleting an imported transaction blocks its import id: give blockedAt");
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    const tx = findTransaction(state, input.transactionId);
    if ("code" in tx) throw new Error(tx.message);
    const rows = gone(state, tx);
    const ids = new Set(rows.map((t) => t.id));
    const blockedAt = input.blockedAt;
    return [
      ...state.matchedPartners
        .filter((p) => ids.has(p.transactionId))
        .map((p): FactChange => ({ op: "delete", type: "MatchedPartner", key: { id: p.id } })),
      ...diff(state, tx, []),
      ...rows.flatMap((t): FactChange[] => {
        const importId = importIdOf(state, t);
        return importId === null || blockedAt === undefined
          ? []
          : [
              {
                op: "insert",
                type: "BlockedImportId",
                row: { planId: state.plan.id, accountId: t.accountId, importId, blockedAt },
              },
            ];
      }),
    ];
  },
});
