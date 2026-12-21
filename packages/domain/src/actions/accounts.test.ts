import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import type { PlanState } from "../ontology/objects.ts";
import { yearMonth } from "../time/time.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { accountBalances } from "../engine/accountBalances.ts";
import { isoDate } from "../time/time.ts";
import { applyChanges } from "./apply-changes.ts";
import { migrationActor } from "./actor.ts";
import {
  closeAccount,
  createAccount,
  deleteAccount,
  reopenAccount,
  rememberImportSettings,
  pairLoanCategory,
  replaceWithLoanAccount,
  updateAccount,
} from "./accounts.ts";
import { createCategory, createCategoryGroup } from "./categories.ts";
import { createScheduledTransaction } from "./schedules.ts";
import { recordTransaction } from "./transactions.ts";
import type { Action } from "./define.ts";
import { runAction, type FactChange } from "./define.ts";
import { deletePayee } from "./payees.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const create = (overrides: Record<string, unknown> = {}) => ({
  accountId: uuid(1),
  name: "Visa",
  type: "creditCard",
  transferPayeeId: uuid(2),
  paymentCategoryId: uuid(3),
  paymentGroupId: uuid(4),
  ...overrides,
});
const inserted = (changes: readonly FactChange[], type: string) =>
  changes.filter((c) => c.op === "insert" && c.type === type);

describe("account Actions (FR-005, FR-006, contracts/actions.md)", () => {
  it("gives a credit card and a line of credit exactly one payment category each (FR-006)", () => {
    for (const type of ["creditCard", "lineOfCredit"]) {
      const result = runAction(createAccount, stateOf(planFacts().build()), create({ type }));
      if (!result.ok) throw new Error(result.error.message);
      const payment = inserted(result.changes, "Category");
      expect(payment).toHaveLength(1);
      expect(payment[0]).toMatchObject({
        row: { kind: "creditCardPayment", linkedAccountId: uuid(1) },
      });
      expect(inserted(result.changes, "Payee")).toMatchObject([
        { row: { transferAccountId: uuid(1) } },
      ]);
    }
  });

  it("gives a checking account a transfer payee and no payment category", () => {
    const result = runAction(
      createAccount,
      stateOf(planFacts().build()),
      create({ type: "checking", paymentCategoryId: undefined }),
    );
    expect(result.ok && inserted(result.changes, "Category")).toEqual([]);
  });

  it("refuses loan details on a non-loan account (FR-005)", () => {
    const loanDetails = { interestRates: {}, minimumPayments: {}, escrowAmounts: {} };
    const result = runAction(
      createAccount,
      stateOf(planFacts().build()),
      create({ type: "checking", loanDetails }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("refuses a name already used by an open account, and allows it once that account is closed (Account.name)", () => {
    const open = stateOf(planFacts().account("existing", "checking").build());
    expect(runAction(createAccount, open, create({ name: "existing" }))).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
    const facts = planFacts().account("existing", "checking").build();
    const closed = stateOf({
      ...facts,
      accounts: facts.accounts.map((a) => ({ ...a, closed: true })),
    });
    expect(runAction(createAccount, closed, create({ name: "existing" })).ok).toBe(true);
  });

  it("deletes an account with its transfer payee, its payment category and that category's movements", () => {
    const card = uuid(10);
    const facts = planFacts().account(card, "creditCard").build();
    const state = {
      ...stateOf(facts),
      payees: [
        {
          id: "payee-card",
          planId: "plan",
          name: "Transfer : card",
          transferAccountId: card,
          hidden: false,
          kind: "standard" as const,
          renameOnImport: true,
          categorization: "history" as const,
          defaultCategoryId: null,
        },
      ],
      moneyMovements: [
        {
          id: "mm1",
          planId: "plan",
          month: yearMonth("2026-03"),
          fromCategoryId: null,
          toCategoryId: `pay-${card}`,
          amount: money(1000),
          movedAt: "2026-03-01T00:00:00.000Z",
          note: null,
          groupId: null,
          performedBy: null,
          source: "manual_assign" as const,
          assignedAfter: null,
        },
      ],
    } as PlanState;
    const result = runAction(deleteAccount, state, { accountId: card });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.changes.map((c) => `${c.op} ${c.type}`)).toEqual([
      "delete MoneyMovement",
      "delete Category",
      "delete Payee",
      "delete Account",
    ]);
  });

  it("refuses to delete an account while a transaction refers to it (delete.referenced)", () => {
    const checking = uuid(11);
    const state = stateOf(
      planFacts()
        .account(checking, "checking")
        .transaction(checking, "2026-03-01", 1000, "rta")
        .build(),
    );
    expect(runAction(deleteAccount, state, { accountId: checking })).toMatchObject({
      ok: false,
      error: { code: "delete.referenced" },
    });
  });

  it("refuses to reopen an account whose name an open account now uses (review F3)", () => {
    const old = uuid(14);
    const fresh = uuid(15);
    const facts = planFacts().account(old, "savings").account(fresh, "savings").build();
    const state = stateOf(
      {
        ...facts,
        accounts: facts.accounts.map((a) =>
          a.id === old ? { ...a, name: "Savings", closed: true } : { ...a, name: "Savings" },
        ),
      },
      "2026-03-12",
      // Only a migration reopens through updateAccount (FR-014); a person uses reopenAccount.
      migrationActor("person-1"),
    );
    expect(runAction(updateAccount, state, { accountId: old, closed: false })).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
    expect(
      runAction(updateAccount, state, { accountId: old, closed: false, name: "Old savings" }).ok,
    ).toBe(true);
  });

  it("closes and renames an account, keeping the name rule", () => {
    const a = uuid(12);
    const b = uuid(13);
    // Only a migration closes through updateAccount (FR-014); a person uses closeAccount.
    const state = stateOf(
      planFacts().account(a, "checking").account(b, "savings").build(),
      "2026-03-12",
      migrationActor("person-1"),
    );
    expect(runAction(updateAccount, state, { accountId: a, closed: true }).ok).toBe(true);
    expect(runAction(updateAccount, state, { accountId: a, name: b })).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
    expect(runAction(updateAccount, state, { accountId: uuid(99), closed: true })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("renames a card's payment category with the card, as YNAB does (YR-34, lab 2026-12-12)", () => {
    const card = uuid(14);
    const state = stateOf(planFacts().account(card, "creditCard").build());
    const result = runAction(updateAccount, state, { accountId: card, name: "Gold" });
    expect(result.ok && result.changes).toContainEqual({
      op: "update",
      type: "Category",
      row: { id: `pay-${card}`, name: "Gold" },
    });
    const note = runAction(updateAccount, state, { accountId: card, note: "x" });
    expect(note.ok && note.changes.filter((c) => c.type === "Category")).toEqual([]);
  });

  // YNAB renames the account's transfer payee with it: "Transfer : <new name>" (lab session 8,
  // 2026-12-12, web app rename read through the API's payees).
  it("renames the account's transfer payee with it (YR-34)", () => {
    const account = uuid(15);
    const facts = planFacts().account(account, "otherAsset").build();
    const payee = {
      id: uuid(16),
      planId: facts.plan.id,
      name: "Transfer : Old",
      transferAccountId: account,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    };
    const state = stateOf({ ...facts, payees: [payee] });
    const result = runAction(updateAccount, state, { accountId: account, name: "Brokerage" });
    expect(result.ok && result.changes).toContainEqual({
      op: "update",
      type: "Payee",
      row: { id: uuid(16), name: "Transfer : Brokerage" },
    });
    const note = runAction(updateAccount, state, { accountId: account, note: "x" });
    expect(note.ok && note.changes.filter((c) => c.type === "Payee")).toEqual([]);
  });
});

describe("feature 002 review regressions: a delete refused while a schedule or target refers", () => {
  const card = uuid(21);
  const checking = uuid(22);
  const payee = uuid(23);
  const pay = `pay-${card}`;
  const schedule = (fields: Record<string, unknown>) => ({
    id: uuid(30),
    planId: "plan",
    accountId: checking,
    frequency: "monthly" as const,
    dateFirst: "2027-01-05" as PlanState["today"],
    dateNext: "2027-01-05" as PlanState["today"],
    amount: money(-1000),
    payeeId: null,
    categoryId: null,
    transferAccountId: null,
    memo: null,
    flagColor: null,
    ...fields,
  });
  const part = (fields: Record<string, unknown>) => ({
    id: uuid(31),
    scheduledTransactionId: uuid(30),
    amount: money(-1000),
    categoryId: null,
    transferAccountId: null,
    payeeId: null,
    memo: null,
    ...fields,
  });
  const base = planFacts().account(card, "creditCard").account(checking, "checking").build();
  const state = (extra: Partial<PlanState>) =>
    stateOf({
      ...base,
      payees: [
        {
          id: payee,
          planId: "plan",
          name: "Grocer",
          transferAccountId: null,
          kind: "standard",
          renameOnImport: true,
          categorization: "history" as const,
          defaultCategoryId: null,
          hidden: false,
        },
      ],
      ...extra,
    });
  const refused = { ok: false, error: { code: "delete.referenced" } };
  const target = {
    categoryId: pay,
    planId: "plan",
    kind: "neededForSpending",
    amount: money(1000),
    cadence: 1,
    cadenceFrequency: 1,
    day: null,
    dueDate: null,
    wholeAmount: false,
    createdOn: "2026-01-01",
  };
  const snooze = {
    planId: "plan",
    categoryId: pay,
    month: yearMonth("2026-01"),
    snoozedAt: "2026-01-02T00:00:00.000Z",
  };

  it.each([
    ["holds a schedule", { scheduledTransactions: [schedule({ accountId: card })] }],
    ["a schedule transfers to", { scheduledTransactions: [schedule({ transferAccountId: card })] }],
    [
      "a schedule's part transfers to",
      {
        scheduledTransactions: [schedule({})],
        scheduledSubtransactions: [part({ transferAccountId: card })],
      },
    ],
    [
      "has a payment category a schedule uses",
      { scheduledTransactions: [schedule({ categoryId: pay })] },
    ],
    [
      "has a payment category a schedule's part uses",
      {
        scheduledTransactions: [schedule({})],
        scheduledSubtransactions: [part({ categoryId: pay })],
      },
    ],
    ["has a payment category with a target", { targets: [target] }],
    ["has a payment category with a snooze", { targetSnoozes: [snooze] }],
  ] as const)("refuses to delete a card that %s", (_case, extra) => {
    expect(
      runAction(deleteAccount, state(extra as unknown as Partial<PlanState>), { accountId: card }),
    ).toMatchObject(refused);
  });

  it.each([
    ["a schedule", { scheduledTransactions: [schedule({ payeeId: payee })] }],
    [
      "a schedule's part",
      {
        scheduledTransactions: [schedule({})],
        scheduledSubtransactions: [part({ payeeId: payee })],
      },
    ],
  ] as const)(
    "refuses to delete a payee %s uses without a replacement (US3-AS8)",
    (_case, extra) => {
      expect(
        runAction(deletePayee, state(extra as unknown as Partial<PlanState>), { payeeId: payee }),
      ).toMatchObject({ ok: false, error: { code: "delete.reassignmentRequired" } });
    },
  );
});

describe("closing and reopening an account (US4-AS1, US4-AS2, FR-014, research R8, L-111, L-112)", () => {
  const checking = uuid(40);
  const card = uuid(41);
  const asset = uuid(42);
  const loan = uuid(43);
  const today = "2026-12-20";
  const plan = (extra: (b: ReturnType<typeof planFacts>) => void = () => undefined) => {
    const builder = planFacts("2026-12")
      .account(checking, "checking")
      .account(card, "creditCard")
      .account(asset, "otherAsset")
      .account(loan, "autoLoan")
      .transaction(checking, "2026-12-01", 100_000, "rta")
      .transaction(card, "2026-12-01", -40_000, "rta")
      .transaction(asset, "2026-12-01", 70_000, null)
      .transaction(loan, "2026-12-01", -500_000, null);
    extra(builder);
    return stateOf(builder.build(), today);
  };
  const close = (state: PlanState, accountId: string) =>
    runAction(closeAccount, state, {
      accountId,
      adjustmentTransactionId: uuid(50),
      adjustmentPayeeId: uuid(51),
    });
  const closed = (state: PlanState, accountId: string) => {
    const result = close(state, accountId);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  const balanceOf = (state: PlanState, accountId: string) =>
    accountBalances(state, isoDate(today)).get(accountId)?.total;
  const rta = (state: PlanState) =>
    monthFigures(state, state.today).months.find((m) => m.month === "2026-12")?.readyToAssign;

  it("zeroes a checking account by a Ready to Assign adjustment, then closes it (US4-AS1)", () => {
    const before = plan();
    const after = closed(before, checking);
    expect(after.transactions.find((t) => t.id === uuid(50))).toMatchObject({
      accountId: checking,
      date: today,
      amount: -100_000,
      payeeId: uuid(51),
      categoryId: "rta",
      memo: "Closed Account",
      cleared: "cleared",
      approved: true,
    });
    expect(after.payees.find((p) => p.id === uuid(51))).toMatchObject({
      name: "Manual Balance Adjustment",
      kind: "manualBalanceAdjustment",
    });
    expect(balanceOf(after, checking)).toBe(0);
    expect(after.accounts.find((a) => a.id === checking)?.closed).toBe(true);
    expect((rta(before) ?? 0) - (rta(after) ?? 0)).toBe(100_000);
  });

  it("categorises a card in debt's adjustment to Ready to Assign too (FR-014, L-112)", () => {
    const after = closed(plan(), card);
    expect(after.transactions.find((t) => t.id === uuid(50))).toMatchObject({
      amount: 40_000,
      categoryId: "rta",
    });
    expect(balanceOf(after, card)).toBe(0);
  });

  it("leaves a tracking account's adjustment uncategorised, and gives a loan's its debt type", () => {
    const tracked = closed(plan(), asset);
    expect(tracked.transactions.find((t) => t.id === uuid(50))).toMatchObject({
      amount: -70_000,
      categoryId: null,
      debtTransactionType: null,
    });
    const paid = closed(plan(), loan);
    expect(paid.transactions.find((t) => t.id === uuid(50))).toMatchObject({
      amount: 500_000,
      categoryId: null,
      debtTransactionType: "balanceAdjustment",
    });
  });

  it("reuses the plan's Manual Balance Adjustment payee, and closes a zero balance with no entry", () => {
    const once = closed(plan(), checking);
    // Another new-payee id, which the plan's existing payee makes unused.
    const second = runAction(closeAccount, once, {
      accountId: asset,
      adjustmentTransactionId: uuid(52),
      adjustmentPayeeId: uuid(53),
    });
    expect(second.ok && second.changes.filter((c) => c.type === "Payee")).toEqual([]);
    expect(
      second.ok && second.changes.find((c) => c.type === "Transaction" && c.op === "insert"),
    ).toMatchObject({ row: { payeeId: uuid(51) } });
    const empty = plan((b) => b.transaction(checking, "2026-12-02", -100_000, "rta"));
    expect(close(empty, checking)).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Account", row: { id: checking, closed: true } }],
    });
  });

  it("counts an entry dated after today, so the account ends at zero", () => {
    const ahead = plan((b) => b.transaction(checking, "2026-12-28", -30_000, "rta"));
    const after = closed(ahead, checking);
    expect(after.transactions.find((t) => t.id === uuid(50))?.amount).toBe(-70_000);
  });

  it("refuses an account already closed, or another plan's", () => {
    expect(close(closed(plan(), checking), checking)).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(close(plan(), uuid(99))).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });

  it("reopens it with its history intact (US4-AS2), unless an open account took its name", () => {
    const shut = closed(plan(), checking);
    const result = runAction(reopenAccount, shut, { accountId: checking });
    if (!result.ok) throw new Error(result.error.message);
    const reopened = applyChanges(shut, result.changes);
    expect(reopened.accounts.find((a) => a.id === checking)?.closed).toBe(false);
    expect(reopened.transactions).toEqual(shut.transactions);
    const renamed: PlanState = {
      ...shut,
      accounts: shut.accounts.map((a) => (a.id === asset ? { ...a, name: checking } : a)),
    };
    expect(runAction(reopenAccount, renamed, { accountId: checking })).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
    expect(runAction(reopenAccount, plan(), { accountId: checking })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("lets only a migration close or reopen through updateAccount, which skips the adjustment", () => {
    expect(runAction(updateAccount, plan(), { accountId: checking, closed: true })).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    const migrated: PlanState = { ...plan(), actor: migrationActor("person-1") };
    expect(runAction(updateAccount, migrated, { accountId: checking, closed: true }).ok).toBe(true);
  });
});

describe("deleting an account with only its starting balance (US4-AS4, US4-AS5, FR-015, research R8)", () => {
  const checking = uuid(60);
  const card = uuid(61);
  const starting = uuid(62);
  const plan = (extra: (b: ReturnType<typeof planFacts>) => void = () => undefined) => {
    const builder = planFacts("2026-12")
      .account(checking, "checking")
      .account(card, "creditCard")
      .transaction(checking, "2026-12-01", 100_000, "rta", { id: uuid(63), payeeId: starting })
      .transaction(card, "2026-12-01", -40_000, "rta", { id: uuid(64), payeeId: starting });
    extra(builder);
    const facts = builder.build();
    return stateOf(
      {
        ...facts,
        payees: [
          {
            id: starting,
            planId: "plan",
            name: "Starting Balance",
            transferAccountId: null,
            hidden: false,
            kind: "startingBalance",
            renameOnImport: true,
            categorization: "history",
            defaultCategoryId: null,
          },
        ],
      },
      "2026-12-20",
    );
  };

  it("deletes it with its starting balance and blocked import ids (US4-AS4)", () => {
    const state: PlanState = {
      ...plan(),
      blockedImportIds: [
        {
          planId: "plan",
          accountId: checking,
          importId: "YNAB:-1000:2026-12-02:1",
          blockedAt: "2026-12-03T00:00:00.000Z",
        },
      ],
    };
    const result = runAction(deleteAccount, state, { accountId: checking });
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(state, result.changes);
    expect(after.accounts.map((a) => a.id)).toEqual([card]);
    expect(after.transactions.map((t) => t.id)).toEqual([uuid(64)]);
    expect(after.blockedImportIds).toEqual([]);
  });

  it("deletes a split or matched starting balance with its parts and partner (review F1)", () => {
    const base = plan();
    const state: PlanState = {
      ...base,
      transactions: base.transactions.map((t) =>
        t.id === uuid(63) ? { ...t, categoryId: null } : t,
      ),
      subtransactions: [1, 2].map((n) => ({
        id: uuid(65 + n),
        transactionId: uuid(63),
        amount: money(50_000),
        categoryId: "rta",
        payeeId: null,
        memo: null,
        transferAccountId: null,
        transferTransactionId: null,
      })),
      matchedPartners: [
        {
          id: uuid(68),
          planId: "plan",
          transactionId: uuid(63),
          fields: {
            date: isoDate("2026-12-01"),
            amount: money(100_000),
            payeeId: null,
            categoryId: null,
            memo: null,
            cleared: "cleared",
            approved: false,
            flagColor: null,
            importId: "YNAB:100000:2026-12-01:1",
            importPayeeName: null,
            importPayeeNameOriginal: null,
          },
          enteredBefore: { amount: money(100_000), cleared: "cleared", approved: true },
        },
      ],
    };
    const result = runAction(deleteAccount, state, { accountId: checking });
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(state, result.changes);
    expect(after.subtransactions).toEqual([]);
    expect(after.matchedPartners).toEqual([]);
  });

  it("deletes a card with its starting debt and its payment category", () => {
    const result = runAction(deleteAccount, plan(), { accountId: card });
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(plan(), result.changes);
    expect(after.transactions.map((t) => t.id)).toEqual([uuid(63)]);
    expect(after.categories.some((c) => c.linkedAccountId === card)).toBe(false);
  });

  it("refuses one with any other transaction, a second starting balance included (US4-AS4)", () => {
    for (const extra of [
      (b: ReturnType<typeof planFacts>) => b.transaction(checking, "2026-12-05", -1_000, "rta"),
      (b: ReturnType<typeof planFacts>) =>
        b.transaction(checking, "2026-12-05", 1_000, "rta", { payeeId: starting }),
    ]) {
      expect(runAction(deleteAccount, plan(extra), { accountId: checking })).toMatchObject({
        ok: false,
        error: { code: "delete.referenced" },
      });
    }
  });

  it("refuses a change of type, which YNAB keeps for life (US4-AS5)", () => {
    expect(
      runAction(updateAccount, plan(), { accountId: checking, type: "savings" }),
    ).toMatchObject({ ok: false, error: { code: "account.type" } });
  });
});

describe("replacing a liability tracking account with a loan account (US4-AS7, FR-016, L-113, YR-70)", () => {
  const debt = uuid(70);
  const group = uuid(71);
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const plan = (type = "otherLiability") => {
    const facts = planFacts("2026-12").build();
    let state = stateOf(
      {
        ...facts,
        categoryGroups: [
          ...facts.categoryGroups,
          {
            id: group,
            planId: "plan",
            name: "Debts",
            hidden: false,
            sortOrder: 9,
            kind: "standard",
            deleted: false,
          },
        ],
      },
      "2026-12-20",
    );
    state = step(state, createAccount, {
      accountId: debt,
      name: "Debt",
      type,
      transferPayeeId: uuid(72),
    });
    state = step(state, recordTransaction, {
      transactionId: uuid(73),
      accountId: debt,
      date: "2026-12-01",
      amount: -300_000,
      cleared: "cleared",
      approved: true,
    });
    return step(state, createScheduledTransaction, {
      scheduledTransactionId: uuid(74),
      accountId: debt,
      frequency: "monthly",
      date: "2027-01-05",
      amount: -30_000,
    });
  };
  const replace = (state: PlanState, extra: Record<string, unknown> = {}) =>
    runAction(replaceWithLoanAccount, state, {
      accountId: debt,
      loanAccountId: uuid(80),
      loanType: "otherDebt",
      transferPayeeId: uuid(81),
      adjustmentTransactionId: uuid(82),
      adjustmentPayeeId: uuid(83),
      startingTransactionId: uuid(84),
      startingPayeeId: uuid(85),
      pairedCategory: { categoryId: uuid(86), groupId: group, name: "Debt payments" },
      ...extra,
    });

  it("zeroes, closes and renames the old account, cancels its schedules, and opens the loan (US4-AS7)", () => {
    const before = plan();
    const result = replace(before);
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(before, result.changes);
    const old = after.accounts.find((a) => a.id === debt);
    expect(old).toMatchObject({ name: "Debt (Original)", closed: true, type: "otherLiability" });
    expect(after.transactions.find((t) => t.id === uuid(82))).toMatchObject({
      accountId: debt,
      amount: 300_000,
      categoryId: null,
      memo: "Closed Account",
      cleared: "cleared",
    });
    expect(after.scheduledTransactions).toEqual([]);
    expect(after.accounts.find((a) => a.id === uuid(80))).toMatchObject({
      name: "Debt",
      type: "otherDebt",
      closed: false,
    });
    expect(after.transactions.find((t) => t.id === uuid(84))).toMatchObject({
      accountId: uuid(80),
      date: "2026-12-20",
      amount: -300_000,
      payeeId: uuid(85),
      transferAccountId: null,
    });
    expect(after.payees.find((p) => p.id === uuid(85))?.kind).toBe("startingBalance");
    expect(after.categories.find((c) => c.id === uuid(86))).toMatchObject({
      groupId: group,
      name: "Debt payments",
      linkedAccountId: uuid(80),
    });
    expect(after.payees.find((p) => p.transferAccountId === debt)?.name).toBe(
      "Transfer : Debt (Original)",
    );
  });

  it("pairs an existing category instead", () => {
    const state = step(plan(), createCategory, {
      categoryId: uuid(87),
      groupId: group,
      name: "Car",
    });
    const result = replace(state, { pairedCategory: { categoryId: uuid(87) } });
    if (!result.ok) throw new Error(result.error.message);
    expect(
      applyChanges(state, result.changes).categories.find((c) => c.id === uuid(87))
        ?.linkedAccountId,
    ).toBe(uuid(80));
  });

  it("gives the loan's starting balance the plan's Starting Balance payee when it has one", () => {
    const base = plan();
    const state: PlanState = {
      ...base,
      payees: [
        ...base.payees,
        {
          id: uuid(88),
          planId: base.plan.id,
          name: "Starting Balance",
          transferAccountId: null,
          hidden: false,
          kind: "startingBalance",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      ],
    };
    const result = replace(state);
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(state, result.changes);
    expect(after.transactions.find((t) => t.id === uuid(84))?.payeeId).toBe(uuid(88));
    expect(after.payees.some((p) => p.id === uuid(85))).toBe(false);
  });

  it("refuses an account other than a liability tracking one, and a category already paired", () => {
    expect(replace(plan("checking"))).toMatchObject({ ok: false, error: { code: "account.type" } });
    const state = step(plan(), createCategory, {
      categoryId: uuid(87),
      groupId: group,
      name: "Car",
    });
    const paired: PlanState = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === uuid(87) ? { ...c, linkedAccountId: debt } : c,
      ),
    };
    expect(replace(paired, { pairedCategory: { categoryId: uuid(87) } })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("pairing a category with a loan account (YNAB's pair-a-category banner, YR-70)", () => {
  const loan = uuid(90);
  const group = uuid(91);
  const food = uuid(96);
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const plan = () => {
    let state = stateOf(planFacts("2026-12").categoryNamed(food).build(), "2026-12-20");
    state = step(state, createCategoryGroup, { groupId: group, name: "Debts" });
    state = step(state, createAccount, {
      accountId: loan,
      name: "Car",
      type: "autoLoan",
      transferPayeeId: uuid(92),
    });
    state = step(state, createAccount, {
      accountId: uuid(93),
      name: "Checking",
      type: "checking",
      transferPayeeId: uuid(94),
    });
    return step(state, createAccount, {
      accountId: uuid(97),
      name: "Card",
      type: "creditCard",
      transferPayeeId: uuid(98),
      paymentCategoryId: uuid(88),
      paymentGroupId: uuid(89),
    });
  };
  const pair = (state: PlanState, input: Record<string, unknown>) =>
    runAction(pairLoanCategory, state, { accountId: loan, ...input });

  it("pairs a new category in a group, or an existing one", () => {
    const fresh = step(plan(), pairLoanCategory, {
      accountId: loan,
      pairedCategory: { categoryId: uuid(95), groupId: group, name: "Car payment" },
    });
    expect(fresh.categories.find((c) => c.id === uuid(95))).toMatchObject({
      groupId: group,
      name: "Car payment",
      linkedAccountId: loan,
    });
    const existing = step(plan(), pairLoanCategory, {
      accountId: loan,
      pairedCategory: { categoryId: food },
    });
    expect(existing.categories.find((c) => c.id === food)?.linkedAccountId).toBe(loan);
  });

  it("refuses an account that is no loan, a loan already paired, and a category not free to pair", () => {
    expect(
      runAction(pairLoanCategory, plan(), {
        accountId: uuid(93),
        pairedCategory: { categoryId: food },
      }),
    ).toMatchObject({ ok: false, error: { code: "account.type" } });
    const paired = step(plan(), pairLoanCategory, {
      accountId: loan,
      pairedCategory: { categoryId: food },
    });
    expect(
      pair(paired, { pairedCategory: { categoryId: uuid(95), groupId: group, name: "Again" } }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(pair(plan(), { pairedCategory: { categoryId: uuid(88) } })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(pair(plan(), { pairedCategory: { categoryId: uuid(99) } })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });
});

describe("an account created with its starting balance (api.ynab.com createAccount; L-31, L-82, YR-76)", () => {
  const sb = uuid(101);
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const base = () => stateOf(planFacts("2026-12").build(), "2026-12-20");
  const created = (state: PlanState, n: number, type: string, amount: number, extra = {}) =>
    step(state, createAccount, {
      accountId: uuid(n),
      name: `Account ${String(n)}`,
      type,
      transferPayeeId: uuid(n + 1),
      startingBalance: { transactionId: uuid(n + 2), payeeId: sb, amount },
      ...extra,
    });

  it("records it today, cleared and approved, under one Starting Balance payee made on first use", () => {
    let state = created(base(), 110, "checking", 1_000_000);
    state = created(state, 120, "otherAsset", 0);
    expect(state.transactions.find((t) => t.id === uuid(112))).toMatchObject({
      accountId: uuid(110),
      date: "2026-12-20",
      amount: 1_000_000,
      payeeId: sb,
      categoryId: "rta",
      cleared: "cleared",
      approved: true,
    });
    expect(state.transactions.find((t) => t.id === uuid(122))).toMatchObject({
      amount: 0,
      payeeId: sb,
      categoryId: null,
    });
    expect(
      state.payees.filter((p) => p.kind === "startingBalance").map((p) => [p.id, p.name]),
    ).toEqual([[sb, "Starting Balance"]]);
  });

  it("files a card's starting debt under Ready to Assign, and refuses an amount off the plan's step", () => {
    const card = created(base(), 130, "creditCard", -200_000, {
      paymentCategoryId: uuid(135),
      paymentGroupId: uuid(136),
    });
    expect(card.transactions.find((t) => t.id === uuid(132))).toMatchObject({
      amount: -200_000,
      categoryId: "rta",
    });
    expect(
      runAction(createAccount, base(), {
        accountId: uuid(140),
        name: "Odd",
        type: "checking",
        transferPayeeId: uuid(141),
        startingBalance: { transactionId: uuid(142), payeeId: sb, amount: 1_001 },
      }),
    ).toMatchObject({ ok: false, error: { code: "amount.precision" } });
  });
});

describe("an account's file import settings (FR-001, research R15)", () => {
  const checking = uuid(10);
  const facts = planFacts("2026-12").account(checking, "checking").build();
  const state = stateOf(facts, "2026-12-12", "person-1");
  const csv = {
    date: 0,
    payee: 1,
    outflow: 2,
    inflow: 2,
    header: true,
    swapInflowOutflow: false,
    dateFormat: "DD/MM/YYYY",
  };
  const settingsOf = (s: PlanState) => s.accounts.find((a) => a.id === checking)?.importSettings;

  it("remembers the last mapping and options used for each format, keeping the others", () => {
    const first = runAction(rememberImportSettings, state, {
      accountId: checking,
      format: "csv",
      options: csv,
    });
    if (!first.ok) throw new Error(first.error.code);
    const withCsv = applyChanges(state, first.changes);
    expect(settingsOf(withCsv)).toEqual({ csv });
    const qif = {
      importMemos: true,
      swapPayeeMemo: false,
      swapInflowOutflow: false,
      dateOrder: "DMY",
    };
    const second = runAction(rememberImportSettings, withCsv, {
      accountId: checking,
      format: "qif",
      options: qif,
    });
    if (!second.ok) throw new Error(second.error.code);
    expect(settingsOf(applyChanges(withCsv, second.changes))).toEqual({ csv, qif });
  });

  it("refuses a CSV mapping with no amount column, and an account it does not know", () => {
    const noAmount = { date: 0, header: true, swapInflowOutflow: false, dateFormat: "DD/MM/YYYY" };
    expect(
      runAction(rememberImportSettings, state, {
        accountId: checking,
        format: "csv",
        options: noAmount,
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(
      runAction(rememberImportSettings, state, {
        accountId: uuid(99),
        format: "csv",
        options: csv,
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });
});
