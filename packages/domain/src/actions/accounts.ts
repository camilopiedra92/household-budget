import * as z from "zod";
import { amendableOpening } from "../engine/reconciliation.ts";
import { f } from "../ontology/fields.ts";
import {
  importFormatSettings,
  accountTypes,
  creditAccountTypes,
  isOnBudget,
  loanAccountTypes,
  objectTypes,
  type AccountType,
  type PlanState,
  type RowOf,
} from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type Action, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { newPlace, reopenedPlace, unstarred } from "./account-order.ts";
import { checkRef } from "./refs.ts";
import { leavingViews } from "./saved-views.ts";
import { checkAmount, transactionChanges, transactionEdit } from "./transactions.ts";
import { applyChanges } from "./apply-changes.ts";
import { pairLoanCategory, unpairing } from "./loan-pairing.ts";
import { deleteScheduledTransaction } from "./schedules.ts";
import { accountBalances } from "../engine/accountBalances.ts";
import { loanTermsOn } from "../engine/loans.ts";
import { money, MoneyOverflow, neg, sub, ZERO, type Money } from "../money/money.ts";
import { dayIn, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";

const loanDetails = objectTypes.Account.fields.loanDetails.schema;
const isCredit = (type: AccountType): boolean => creditAccountTypes.includes(type);
const isLoan = (type: AccountType): boolean => loanAccountTypes.includes(type);

/** The name YNAB gives an account's transfer payee, kept in step with the account (YR-34). */
const transferPayeeName = (accountName: string) => `Transfer : ${accountName}`;

const nameTaken = (state: PlanState, name: string, except?: string): ActionError | null =>
  state.accounts.some((a) => !a.closed && a.name === name && a.id !== except)
    ? { code: "name.taken", message: `an open account is already named ${name}` }
    : null;

const createInput = z
  .object({
    accountId: f.id().schema,
    name: f.text().schema,
    type: z.enum(accountTypes),
    note: z.string().min(1).optional(),
    loanDetails: loanDetails.optional(),
    transferPayeeId: f.id().schema,
    /** Required for a credit card or line of credit (FR-006). */
    paymentCategoryId: f.id().schema.optional(),
    /** Used only when the plan has no Credit Card Payments group yet. */
    paymentGroupId: f.id().schema.optional(),
    /** The opening entry; payeeId names the Starting Balance payee if the plan has none yet. */
    startingBalance: z
      .object({ transactionId: f.id().schema, payeeId: f.id().schema, amount: z.number() })
      .optional(),
  })
  .superRefine((input, ctx) => {
    if (input.loanDetails != null && !isLoan(input.type)) {
      ctx.addIssue({
        code: "custom",
        path: ["loanDetails"],
        message: "only loan accounts have loan details (FR-005)",
      });
    }
    if (isCredit(input.type) !== (input.paymentCategoryId !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["paymentCategoryId"],
        message:
          "a credit card or line of credit, and only those, gets a payment category (FR-006)",
      });
    }
  });

/**
 * An account's opening entry, as YNAB's account creation records it (api.ynab.com's createAccount
 * takes a balance; Lab L-82, L-100, register YR-57, YR-76): dated today, cleared and approved,
 * under the plan's Starting Balance payee, made on first use; on a budget account filed to Ready
 * to Assign, a card's starting debt included (L-31), elsewhere uncategorised.
 */
function startingBalanceChanges(
  state: PlanState,
  accountId: string,
  opening: { readonly transactionId: string; readonly payeeId: string; readonly amount: number },
): FactChange[] {
  const existing = state.payees.find(
    (p) => p.planId === state.plan.id && p.kind === "startingBalance",
  );
  const payee: FactChange[] =
    existing === undefined
      ? [
          {
            op: "insert",
            type: "Payee",
            row: {
              id: opening.payeeId,
              planId: state.plan.id,
              name: "Starting Balance",
              transferAccountId: null,
              hidden: false,
              kind: "startingBalance",
              renameOnImport: true,
              categorization: "history",
              defaultCategoryId: null,
            },
          },
        ]
      : [];
  const account = state.accounts.find((a) => a.id === accountId);
  const readyToAssign = state.categories.find((c) => c.kind === "readyToAssignInflow")?.id ?? null;
  return [
    ...payee,
    ...transactionChanges(state, {
      transactionId: opening.transactionId,
      accountId,
      date: state.today,
      amount: opening.amount,
      payeeId: existing?.id ?? opening.payeeId,
      categoryId: account !== undefined && isOnBudget(account.type) ? readyToAssign : null,
      cleared: "cleared",
      approved: true,
    }),
  ];
}

/** Creates an account, its transfer payee and, for credit, its payment category (FR-005, FR-006). */
export const createAccount = defineAction<PlanState, z.infer<typeof createInput>>({
  name: "createAccount",
  input: createInput,
  preconditions: (state, input) => {
    const taken = nameTaken(state, input.name);
    if (taken) return taken;
    // A person's new loan carries terms for the current month only, as YNAB keys them (L-84);
    // later months go through setLoanTerms, past months only through the migration.
    const thisMonth = dayIn(monthOf(state.today), 1);
    const details = input.loanDetails;
    if (
      details != null &&
      !isMigration(state.actor) &&
      [details.interestRates, details.minimumPayments, details.escrowAmounts].some((series) =>
        Object.keys(series).some((key) => key !== thisMonth),
      )
    ) {
      return {
        code: "input.invalid",
        message: `a new loan's terms are keyed to ${thisMonth}, the current month's first day`,
      };
    }
    const badAmount =
      input.startingBalance === undefined ? null : checkAmount(state, input.startingBalance.amount);
    if (badAmount) return badAmount;
    const hasGroup = state.categoryGroups.some((g) => g.kind === "creditCardPayments");
    if (isCredit(input.type) && !hasGroup && input.paymentGroupId === undefined) {
      return {
        code: "input.invalid",
        message: "paymentGroupId is needed for the plan's first card",
      };
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    const planId = state.plan.id;
    const changes: FactChange[] = [
      {
        op: "insert",
        type: "Account",
        row: {
          id: input.accountId,
          planId,
          name: input.name,
          type: input.type,
          closed: false,
          note: input.note ?? null,
          lastReconciledAt: null,
          loanDetails: input.loanDetails ?? null,
          importSettings: null,
        },
      },
      newPlace(state, input.accountId, input.type),
      {
        op: "insert",
        type: "Payee",
        row: {
          id: input.transferPayeeId,
          planId,
          name: transferPayeeName(input.name),
          transferAccountId: input.accountId,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      },
    ];
    if (input.paymentCategoryId !== undefined) {
      const existing = state.categoryGroups.find((g) => g.kind === "creditCardPayments");
      const groupId = existing?.id ?? input.paymentGroupId ?? "";
      if (existing === undefined) {
        changes.push({
          op: "insert",
          type: "CategoryGroup",
          row: {
            id: groupId,
            planId,
            name: "Credit Card Payments",
            hidden: false,
            sortOrder: 0,
            kind: "creditCardPayments",
            deleted: false,
          },
        });
      }
      changes.push({
        op: "insert",
        type: "Category",
        row: {
          id: input.paymentCategoryId,
          planId,
          groupId,
          name: input.name,
          hidden: false,
          sortOrder: 0,
          kind: "creditCardPayment",
          linkedAccountId: input.accountId,
          note: null,
          deleted: false,
        },
      });
    }
    if (input.startingBalance !== undefined) {
      changes.push(
        ...startingBalanceChanges(
          applyChanges(state, changes),
          input.accountId,
          input.startingBalance,
        ),
      );
    }
    return changes;
  },
});

const updateInput = z.object({
  accountId: f.id().schema,
  name: f.text().schema.optional(),
  /** YNAB's closed state, which only a migration carries (FR-014). */
  closed: z.boolean().optional(),
  /** A loan may become another type of loan; any other account keeps its type for life (FR-015). */
  type: z.enum(accountTypes).optional(),
  note: z.string().min(1).nullable().optional(),
  loanDetails: loanDetails.optional(),
  /** Set by reconciling, a later feature; today only a migration carries it (FR-017a). */
  lastReconciledAt: f.timestamp().schema.optional(),
});

/** A loan term's series with its value from a month on, keyed as YNAB keys it (L-84, L-89). */
const withTerm = <T>(series: Readonly<Record<IsoDate, T>>, month: YearMonth, value: T) => ({
  ...series,
  [dayIn(month, 1)]: value,
});

/**
 * An account under a new type. A mortgage that becomes another loan ends its escrow from the current
 * month, and one changed back gets none again (YR-90, Lab L-145); a migration carries YNAB's own
 * series, so it writes none.
 */
function retyped(state: PlanState, account: RowOf<"Account">, type: AccountType) {
  const { loanDetails } = account;
  const month = monthOf(state.today);
  const ends =
    account.type === "mortgage" &&
    type !== "mortgage" &&
    loanDetails !== null &&
    (loanTermsOn(loanDetails, month).escrowAmount ?? ZERO) !== ZERO &&
    !isMigration(state.actor);
  if (!ends) return { ...account, type };
  const escrowAmounts = withTerm(loanDetails.escrowAmounts, month, ZERO);
  return { ...account, type, loanDetails: { ...loanDetails, escrowAmounts } };
}

export const updateAccount = defineAction<PlanState, z.infer<typeof updateInput>>({
  name: "updateAccount",
  input: updateInput,
  preconditions: (state, input) => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined)
      return { code: "ref.missing", message: `no account ${input.accountId}` };
    // Between types of loan alone (YR-90, Lab L-139): YNAB keeps any other account's type for life,
    // and replaceWithLoanAccount stands in (US4-AS5, [CHTYPE]).
    const type = input.type ?? account.type;
    if (type !== account.type && !(isLoan(type) && isLoan(account.type))) {
      return { code: "account.type", message: "only a loan changes type, to another loan's" };
    }
    if (input.loanDetails != null && !isLoan(account.type)) {
      return { code: "input.invalid", message: "only loan accounts have loan details (FR-005)" };
    }
    // A person sets a loan's terms through setLoanTerms, one month at a time; only the
    // migration carries YNAB's whole series.
    if (input.loanDetails !== undefined && !isMigration(state.actor)) {
      return migrationOnly("carries a loan's whole series of terms; use setLoanTerms");
    }
    if (input.lastReconciledAt !== undefined && !isMigration(state.actor)) {
      return migrationOnly("carries a last reconciliation time from YNAB");
    }
    // A person closes through closeAccount, which zeroes the balance first, and reopens through
    // reopenAccount (FR-014); only the migration carries YNAB's closed state as it is.
    if (input.closed !== undefined && !isMigration(state.actor)) {
      return migrationOnly("carries YNAB's closed state; use closeAccount or reopenAccount");
    }
    // An account that is, or becomes, open must not share an open account's name: renaming and
    // reopening both count (review F3, 2026-12-12).
    const closed = input.closed ?? account.closed;
    const renamedOrReopened = input.name !== undefined || account.closed;
    return !closed && renamedOrReopened
      ? nameTaken(state, input.name ?? account.name, account.id)
      : null;
  },
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    const row = retyped(state, account, input.type ?? account.type);
    if (input.name !== undefined) row.name = input.name;
    if (input.closed !== undefined) row.closed = input.closed;
    if (input.note !== undefined) row.note = input.note;
    if (input.loanDetails !== undefined) row.loanDetails = input.loanDetails;
    if (input.lastReconciledAt !== undefined) row.lastReconciledAt = input.lastReconciledAt;
    const changes: FactChange[] = [{ op: "update", type: "Account", row }];
    // A loan YNAB closed is unpaired there too (L-140), and its API publishes no pairing to carry.
    if (row.closed && !account.closed)
      changes.push(...unpairing(state, account.id), ...unstarred(state, account.id));
    if (!row.closed && account.closed) changes.push(reopenedPlace(state, account));
    // A card's payment category carries the card's name: renaming the card renames it, the
    // only way it changes (lab 2026-12-12, docs/ynab-reference.md YR-34).
    const payment = state.categories.find(
      (c) => c.kind === "creditCardPayment" && c.linkedAccountId === account.id,
    );
    if (payment !== undefined && input.name !== undefined && input.name !== payment.name) {
      changes.push({ op: "update", type: "Category", row: { id: payment.id, name: input.name } });
    }
    // Its transfer payee carries its name too, and YNAB renames it with the account (lab
    // session 8, 2026-12-12, docs/ynab-reference.md YR-34).
    const payee = state.payees.find((p) => p.transferAccountId === account.id);
    if (payee !== undefined && input.name !== undefined) {
      const name = transferPayeeName(input.name);
      if (name !== payee.name) {
        changes.push({ op: "update", type: "Payee", row: { id: payee.id, name } });
      }
    }
    return changes;
  },
});

const deleteInput = z.object({ accountId: f.id().schema });

/**
 * Deletes an account with its place, its own transfer payee, its starting balance when that is its only
 * transaction, its blocked import ids and, for credit, its payment category and that category's
 * money movements; a loan's paired category stays, unpaired (contracts/actions.md; US4-AS4, FR-015, research R8, YNAB's [CLOSE]:
 * https://support.ynab.com/en_us/how-to-close-or-delete-an-account-in-ynab-ry_409Gko). Refused
 * while another fact refers to any of them: another transaction, a schedule or its part, or the
 * payment category's target or snooze (feature 002 review).
 */
/**
 * The account's starting balance, deleted with it: any other transaction still refuses the delete,
 * as YNAB offers Delete only before an account holds more (US4-AS4, FR-015, research R8, L-111).
 */
const startingBalanceOf = (state: PlanState, accountId: string) =>
  state.transactions.find(
    (t) =>
      t.accountId === accountId &&
      state.payees.find((p) => p.id === t.payeeId)?.kind === "startingBalance",
  );

export const deleteAccount = defineAction<PlanState, z.infer<typeof deleteInput>>({
  name: "deleteAccount",
  input: deleteInput,
  preconditions: (state, input) => {
    const id = input.accountId;
    if (!state.accounts.some((a) => a.id === id))
      return { code: "ref.missing", message: `no account ${id}` };
    const payment = state.categories.find(
      (c) => c.kind === "creditCardPayment" && c.linkedAccountId === id,
    );
    const starting = startingBalanceOf(state, id);
    const referenced =
      state.transactions.some(
        (t) => t !== starting && (t.accountId === id || t.transferAccountId === id),
      ) ||
      state.subtransactions.some((s) => s.transferAccountId === id) ||
      state.scheduledTransactions.some((t) => t.accountId === id || t.transferAccountId === id) ||
      state.scheduledSubtransactions.some((s) => s.transferAccountId === id) ||
      (payment !== undefined &&
        (state.assignments.some((a) => a.categoryId === payment.id) ||
          state.transactions.some((t) => t.categoryId === payment.id) ||
          state.subtransactions.some((s) => s.categoryId === payment.id) ||
          state.scheduledTransactions.some((t) => t.categoryId === payment.id) ||
          state.scheduledSubtransactions.some((s) => s.categoryId === payment.id) ||
          state.targets.some((t) => t.categoryId === payment.id) ||
          state.targetSnoozes.some((t) => t.categoryId === payment.id)));
    return referenced
      ? { code: "delete.referenced", message: `account ${id} is still referred to` }
      : null;
  },
  apply: (state, input): FactChange[] => {
    const id = input.accountId;
    const payment = state.categories.find(
      (c) => c.kind === "creditCardPayment" && c.linkedAccountId === id,
    );
    const changes: FactChange[] = [];
    const starting = startingBalanceOf(state, id);
    if (starting !== undefined) {
      // Its parts and its matched partner go first, as deleteTransaction takes them (review F1);
      // it has no pair, since another account's transfer refuses the delete.
      for (const part of state.subtransactions) {
        if (part.transactionId === starting.id) {
          changes.push({ op: "delete", type: "Subtransaction", key: { id: part.id } });
        }
      }
      for (const partner of state.matchedPartners) {
        if (partner.transactionId === starting.id) {
          changes.push({ op: "delete", type: "MatchedPartner", key: { id: partner.id } });
        }
      }
      changes.push({ op: "delete", type: "Transaction", key: { id: starting.id } });
    }
    // Its blocked import ids go with it; its import settings are its own row's (R8).
    for (const b of state.blockedImportIds) {
      if (b.accountId === id) {
        changes.push({
          op: "delete",
          type: "BlockedImportId",
          key: { accountId: id, importId: b.importId },
        });
      }
    }
    if (payment !== undefined) {
      for (const m of state.moneyMovements) {
        if (m.fromCategoryId === payment.id || m.toCategoryId === payment.id) {
          changes.push({ op: "delete", type: "MoneyMovement", key: { id: m.id } });
        }
      }
      changes.push(...leavingViews(state, payment.id));
      changes.push({ op: "delete", type: "Category", key: { id: payment.id } });
    }
    changes.push(...unpairing(state, id));
    for (const payee of state.payees) {
      if (payee.transferAccountId === id)
        changes.push({ op: "delete", type: "Payee", key: { id: payee.id } });
    }
    changes.push({ op: "delete", type: "AccountPlace", key: { accountId: id } });
    changes.push({ op: "delete", type: "Account", key: { id } });
    return changes;
  },
});

const nonNegative = f.money().schema.refine((amount) => amount >= 0, "must not be negative");
const setLoanTermsInput = z
  .object({
    accountId: f.id().schema,
    /** The month the terms apply from; YNAB's editor sets the current month. */
    month: f.month().schema,
    /** The yearly rate as the percentage × 1000 (research R9). */
    interestRate: z.int().nonnegative().optional(),
    minimumPayment: nonNegative.optional(),
    escrowAmount: nonNegative.optional(),
  })
  .refine(
    (input) =>
      input.interestRate !== undefined ||
      input.minimumPayment !== undefined ||
      input.escrowAmount !== undefined,
    "no term given",
  );

/**
 * Sets a loan's terms from a month on, replacing that month's entry so the change applies to
 * the whole month (FR-018; research R9; register YR-48, Lab L-84 and L-89). A person sets the
 * current month, as YNAB's editor does (client `setHistoryValueForCurrentMonth`,
 * `wrapper.pretty.js:211730-211745`); the migration carries YNAB's whole series instead.
 */
export const setLoanTerms = defineAction<PlanState, z.infer<typeof setLoanTermsInput>>({
  name: "setLoanTerms",
  input: setLoanTermsInput,
  preconditions: (state, input) => {
    const missing = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (missing || account === undefined) return missing;
    if (!isLoan(account.type)) {
      return { code: "input.invalid", message: "only loan accounts have loan terms (FR-005)" };
    }
    // YNAB's editor offers escrow on a mortgage alone (client `:227483`; Lab L-84).
    if (input.escrowAmount !== undefined && account.type !== "mortgage") {
      return { code: "input.invalid", message: "only a mortgage has escrow (FR-018)" };
    }
    if (input.month !== monthOf(state.today) && !isMigration(state.actor)) {
      return { code: "input.invalid", message: "a loan's terms change from the current month" };
    }
    for (const amount of [input.minimumPayment, input.escrowAmount]) {
      const bad = amount === undefined ? null : checkAmount(state, amount);
      if (bad) return bad;
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    const details = account.loanDetails ?? {
      interestRates: {},
      minimumPayments: {},
      escrowAmounts: {},
    };
    const withEntry = <T>(series: Readonly<Record<IsoDate, T>>, value: T | undefined) =>
      value === undefined ? series : withTerm(series, input.month, value);
    const loanDetails = {
      interestRates: withEntry(details.interestRates, input.interestRate),
      minimumPayments: withEntry(details.minimumPayments, input.minimumPayment),
      escrowAmounts: withEntry(details.escrowAmounts, input.escrowAmount),
    };
    return [{ op: "update", type: "Account", row: { id: account.id, loanDetails } }];
  },
});

const closeInput = z.object({
  accountId: f.id().schema,
  adjustmentTransactionId: f.id().schema,
  adjustmentPayeeId: f.id().schema,
});

/** The account's balance over every entry, a later-dated one included. */
function wholeBalance(state: PlanState, accountId: string) {
  const last = state.transactions
    .filter((t) => t.accountId === accountId)
    .reduce<IsoDate>((d, t) => (t.date > d ? t.date : d), state.today);
  return accountBalances(state, last).get(accountId)?.total ?? ZERO;
}

/** The name YNAB gives the payee of its balance adjustments (research R8, Lab L-111, L-142). */
const adjustmentPayeeName = "Manual Balance Adjustment";

/**
 * The entry that brings an account to a balance: cleared, approved, dated today, by payee Manual
 * Balance Adjustment, made on first use. On a budget account, a card in debt included, it is
 * categorised to Ready to Assign; on a tracking or loan account it is uncategorised, a loan's with
 * debt type balanceAdjustment (FR-014, FR-009 of feature 004; register YR-69, YR-92; Lab L-111,
 * L-112, L-142, L-146).
 */
function balanceAdjustment(
  state: PlanState,
  account: RowOf<"Account">,
  given: { readonly transactionId: string; readonly payeeId: string; readonly amount: Money },
  memo: string | null,
): FactChange[] {
  const existing = state.payees.find(
    (p) => p.planId === state.plan.id && p.kind === "manualBalanceAdjustment",
  );
  const payee: FactChange[] =
    existing === undefined
      ? [
          {
            op: "insert",
            type: "Payee",
            row: {
              id: given.payeeId,
              planId: state.plan.id,
              name: adjustmentPayeeName,
              transferAccountId: null,
              hidden: false,
              kind: "manualBalanceAdjustment",
              renameOnImport: true,
              categorization: "history",
              defaultCategoryId: null,
            },
          },
        ]
      : [];
  const rta = state.categories.find((c) => c.kind === "readyToAssignInflow");
  return [
    ...payee,
    ...transactionChanges(state, {
      transactionId: given.transactionId,
      accountId: account.id,
      date: state.today,
      amount: given.amount,
      payeeId: existing?.id ?? given.payeeId,
      categoryId: isOnBudget(account.type) ? (rta?.id ?? null) : null,
      memo,
      cleared: "cleared",
      approved: true,
      debtTransactionType: isLoan(account.type) ? "balanceAdjustment" : null,
    }),
  ];
}

/** An account of the plan that is open (`closed` false) or closed (true), or the reason not. */
function checkClosed(state: PlanState, accountId: string, closed: boolean): ActionError | null {
  const missing = checkRef(state.accounts, accountId, state.plan.id, "Account");
  if (missing) return missing;
  return state.accounts.find((a) => a.id === accountId)?.closed === closed
    ? null
    : {
        code: "input.invalid",
        message: `account ${accountId} is already ${closed ? "open" : "closed"}`,
      };
}

/**
 * Closes an account, first bringing its balance to zero with a cleared adjustment dated today:
 * payee Manual Balance Adjustment, memo "Closed Account"; on a budget account, a card in debt
 * included, categorised to Ready to Assign, so the money leaves the plan; on a tracking or loan
 * account uncategorised, a loan's with debt type balanceAdjustment, and its category unpaired
 * (Lab L-140); a starred account loses its star (feature 004, US5-AS4) (FR-014, research R8, Lab L-111
 * and L-112, register YR-69; https://support.ynab.com/en_us/how-to-close-or-delete-an-account-in-ynab-ry_409Gko). Kept ours: an
 * account holding only its starting balance closes too, where YNAB's web app offers Delete (R8).
 */
export const closeAccount = defineAction<PlanState, z.infer<typeof closeInput>>({
  name: "closeAccount",
  input: closeInput,
  preconditions: (state, input) => checkClosed(state, input.accountId, false),
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    // Every entry counts, a later-dated one included, so the account ends at zero.
    const balance = wholeBalance(state, account.id);
    const close: FactChange[] = [
      { op: "update", type: "Account", row: { ...account, closed: true } },
      ...unpairing(state, account.id),
      ...unstarred(state, account.id),
    ];
    if (balance === 0) return close;
    const adjustment = {
      transactionId: input.adjustmentTransactionId,
      payeeId: input.adjustmentPayeeId,
      amount: neg(balance),
    };
    return [...balanceAdjustment(state, account, adjustment, "Closed Account"), ...close];
  },
});

const setBalanceInput = z.object({
  accountId: f.id().schema,
  /** What the account should hold, or owe as a negative amount; checked by the preconditions. */
  balance: z.number(),
  adjustmentTransactionId: f.id().schema,
  /** Used only when the plan has no such payee yet. */
  adjustmentPayeeId: f.id().schema,
});

/**
 * Sets an open account's balance outside a reconciliation, as YNAB's Edit Account does: the
 * difference from its balance over every entry is recorded as an adjustment with no memo, and a new
 * account's zero starting balance takes the amount instead (feature 004, FR-009; register YR-92,
 * Lab L-142, L-146, L-153; https://support.ynab.com/en_us/balance-adjustments-a-guide-rko4OwILs).
 */
export const setAccountBalance = defineAction<PlanState, z.infer<typeof setBalanceInput>>({
  name: "setAccountBalance",
  input: setBalanceInput,
  preconditions: (state, input) => {
    const bad = checkClosed(state, input.accountId, false) ?? checkAmount(state, input.balance);
    if (bad) return bad;
    try {
      sub(money(input.balance), wholeBalance(state, input.accountId));
      return null;
    } catch (error) {
      if (!(error instanceof MoneyOverflow)) throw error;
      return { code: "amount.unsafe", message: "the difference would not be exact" };
    }
  },
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    const amount = sub(money(input.balance), wholeBalance(state, account.id));
    if (amount === ZERO) return [];
    const opening = amendableOpening(state, account.id, state.today);
    if (opening !== null) return transactionEdit(state, { transactionId: opening, amount });
    const adjustment = {
      transactionId: input.adjustmentTransactionId,
      payeeId: input.adjustmentPayeeId,
      amount,
    };
    return balanceAdjustment(state, account, adjustment, null);
  },
});

const reopenInput = z.object({ accountId: f.id().schema });

/** Reopens a closed account, last in its section and its history as it was, unless an open account took its name (R8). */
export const reopenAccount = defineAction<PlanState, z.infer<typeof reopenInput>>({
  name: "reopenAccount",
  input: reopenInput,
  preconditions: (state, input) => {
    const refused = checkClosed(state, input.accountId, true);
    if (refused) return refused;
    const account = state.accounts.find((a) => a.id === input.accountId);
    return account === undefined ? null : nameTaken(state, account.name, account.id);
  },
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    return [
      { op: "update", type: "Account", row: { ...account, closed: false } },
      reopenedPlace(state, account),
    ];
  },
});

const replaceInput = z.object({
  accountId: f.id().schema,
  loanAccountId: f.id().schema,
  loanType: z.enum(loanAccountTypes as [AccountType, ...AccountType[]]),
  loanDetails: loanDetails.optional(),
  transferPayeeId: f.id().schema,
  adjustmentTransactionId: f.id().schema,
  adjustmentPayeeId: f.id().schema,
  startingTransactionId: f.id().schema,
  startingPayeeId: f.id().schema,
  pairedCategory: z.union([
    z.object({ categoryId: f.id().schema, groupId: f.id().schema, name: f.text().schema }),
    z.object({ categoryId: f.id().schema }),
  ]),
});

type ReplaceInput = z.infer<typeof replaceInput>;

/** What replacing refuses before any step: the old account's type, and the category to pair. */
function checkReplace(state: PlanState, input: ReplaceInput): ActionError | null {
  const missing = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
  if (missing) return missing;
  if (state.accounts.find((a) => a.id === input.accountId)?.type !== "otherLiability") {
    return { code: "account.type", message: "only a liability tracking account is replaced" };
  }
  return null;
}

/**
 * Its steps, each through its own Action on the state the steps before it left: rename the old
 * account with " (Original)", close it with its zeroing adjustment, cancel its schedules, create
 * the loan account under the old name, pair it with a new or existing category, and give it a
 * starting balance of the old balance dated today ([CHTYPE]; FR-016, research R8, Lab L-113,
 * register YR-70). A liability tracking account holds no payment category, so [CHTYPE]'s removal
 * of that category's target has nothing to remove here.
 */
function planReplace(state: PlanState, input: ReplaceInput): FactChange[] | ActionError {
  const refused = checkReplace(state, input);
  if (refused) return refused;
  const old = state.accounts.find((a) => a.id === input.accountId);
  if (old === undefined) throw new Error("checked above");
  const balance = wholeBalance(state, old.id);
  let now = state;
  const changes: FactChange[] = [];
  const run = <I>(action: Action<PlanState, I>, given: I) => {
    const error = action.preconditions(now, given);
    if (error) return error;
    const made = action.apply(now, given);
    now = applyChanges(now, made);
    changes.push(...made);
    return null;
  };
  const steps: (() => ActionError | null)[] = [
    () => run(updateAccount, { accountId: old.id, name: `${old.name} (Original)` }),
    () =>
      run(closeAccount, {
        accountId: old.id,
        adjustmentTransactionId: input.adjustmentTransactionId,
        adjustmentPayeeId: input.adjustmentPayeeId,
      }),
    ...state.scheduledTransactions
      .filter((t) => t.accountId === old.id)
      .map((t) => () => run(deleteScheduledTransaction, { scheduledTransactionId: t.id })),
    () =>
      run(createAccount, {
        accountId: input.loanAccountId,
        name: old.name,
        type: input.loanType,
        transferPayeeId: input.transferPayeeId,
        startingBalance: {
          transactionId: input.startingTransactionId,
          payeeId: input.startingPayeeId,
          amount: balance,
        },
        ...(input.loanDetails === undefined ? {} : { loanDetails: input.loanDetails }),
      }),
    () =>
      run(pairLoanCategory, {
        accountId: input.loanAccountId,
        from: "loan" as const,
        pairedCategory: input.pairedCategory,
      }),
  ];
  for (const next of steps) {
    const error = next();
    if (error) return error;
  }
  return changes;
}

/** Replaces a liability tracking account with a loan account, as one Action (US4-AS7, FR-016). */
export const replaceWithLoanAccount = defineAction<PlanState, ReplaceInput>({
  name: "replaceWithLoanAccount",
  input: replaceInput,
  preconditions: (state, input) => {
    const planned = planReplace(state, input);
    return "code" in planned ? planned : null;
  },
  apply: (state, input) => {
    const planned = planReplace(state, input);
    if ("code" in planned) throw new Error(planned.message);
    return planned;
  },
});

const rememberInput = z.discriminatedUnion("format", [
  z.object({
    accountId: f.id().schema,
    format: z.literal("csv"),
    options: importFormatSettings.csv,
  }),
  z.object({
    accountId: f.id().schema,
    format: z.literal("ofx"),
    options: importFormatSettings.ofx,
  }),
  z.object({
    accountId: f.id().schema,
    format: z.literal("qif"),
    options: importFormatSettings.qif,
  }),
]);

/**
 * Remembers the mapping and options a file import used for the account, keeping the other
 * formats' ("Remember setting for this account", "File-Based Import: A Guide",
 * https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo; FR-001, research R15).
 */
export const rememberImportSettings = defineAction<PlanState, z.infer<typeof rememberInput>>({
  name: "rememberImportSettings",
  input: rememberInput,
  preconditions: (state, input) =>
    checkRef(state.accounts, input.accountId, state.plan.id, "Account"),
  apply: (state, input): FactChange[] => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    return [
      {
        op: "update",
        type: "Account",
        row: {
          id: input.accountId,
          importSettings: { ...(account?.importSettings ?? {}), [input.format]: input.options },
        },
      },
    ];
  },
});
