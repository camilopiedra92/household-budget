import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import {
  closeAccount,
  createAccount,
  deleteAccount,
  reopenAccount,
  updateAccount,
} from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges, rowAt } from "./apply-changes.ts";
import { duplicateTransactions, moveTransactions } from "./bulk.ts";
import { createCategory, createCategoryGroup, deleteCategory } from "./categories.ts";
import { runAction, type Action } from "./define.ts";
import { importTransactions, unmatchTransaction } from "./imports.ts";
import { pairLoanCategory, unpairLoanCategory } from "./loan-pairing.ts";
import { upsertPayee } from "./payees.ts";
import { createScheduledTransaction, updateScheduledTransaction } from "./schedules.ts";
import { removeTarget, setTarget, snoozeTarget } from "./targets.ts";
import { recordTransaction, updateTransaction } from "./transactions.ts";
import { undoOperation, type RecordedChange } from "./undo.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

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
    runAction(pairLoanCategory, state, { accountId: loan, from: "loan", ...input });

  it("pairs a new category in a group, or an existing one", () => {
    const fresh = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: uuid(95), groupId: group, name: "Car payment" },
    });
    expect(fresh.categories.find((c) => c.id === uuid(95))).toMatchObject({
      groupId: group,
      name: "Car payment",
      linkedAccountId: loan,
    });
    const existing = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
    expect(existing.categories.find((c) => c.id === food)?.linkedAccountId).toBe(loan);
  });

  it("refuses an account that is no loan, a loan already paired, and a category not free to pair", () => {
    expect(
      runAction(pairLoanCategory, plan(), {
        accountId: uuid(93),
        from: "loan",
        pairedCategory: { categoryId: food },
      }),
    ).toMatchObject({ ok: false, error: { code: "account.type" } });
    const paired = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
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

  const debtTarget = {
    categoryId: food,
    kind: "debtPayment",
    amount: 30_000,
    month: "2026-12",
  };
  const snoozeOf = (state: PlanState) =>
    step(state, snoozeTarget, {
      categoryId: food,
      month: "2026-12",
      snoozed: true,
      snoozedAt: "2026-12-20T10:00:00.000Z",
    });
  const paired = () =>
    step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
  /** Food paired with the loan, a 30.00 monthly debt payment target on it, snoozed this month. */
  const paying = () => snoozeOf(step(paired(), setTarget, debtTarget));
  const linkOf = (state: PlanState) =>
    state.categories.find((c) => c.id === food)?.linkedAccountId ?? null;

  it("unpairs, keeping the category's target and snooze, and both can pair again (US1-AS5, L-138)", () => {
    const before = paying();
    const after = step(before, unpairLoanCategory, { accountId: loan });
    expect(linkOf(after)).toBeNull();
    expect(after.targets).toEqual(before.targets);
    expect(after.targetSnoozes).toEqual(before.targetSnoozes);
    const again = pair(after, { pairedCategory: { categoryId: food } });
    expect(again.ok).toBe(true);
  });

  it("clears the target and its snoozes when paired from the loan, keeps them from the category (US1-AS6, L-138)", () => {
    const free = step(paying(), unpairLoanCategory, { accountId: loan });
    const fromLoan = step(free, pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
    expect(linkOf(fromLoan)).toBe(loan);
    expect(fromLoan.targets).toEqual([]);
    expect(fromLoan.targetSnoozes).toEqual([]);
    const fromCategory = step(free, pairLoanCategory, {
      accountId: loan,
      from: "category",
      pairedCategory: { categoryId: food },
    });
    expect(linkOf(fromCategory)).toBe(loan);
    expect(fromCategory.targets).toEqual(free.targets);
    expect(fromCategory.targetSnoozes).toEqual(free.targetSnoozes);
  });

  it("pairs from the category only when its target is a debt payment (US1-AS6, L-152)", () => {
    const from = (state: PlanState, pairedCategory: Record<string, unknown>) =>
      pair(state, { from: "category", pairedCategory });
    expect(from(plan(), { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "target.category" },
    });
    const saving = step(plan(), setTarget, { ...debtTarget, kind: "monthlySavings" });
    expect(from(saving, { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "target.category" },
    });
    expect(
      from(plan(), { categoryId: uuid(95), groupId: group, name: "Car payment" }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("refuses to unpair an account that is no loan or a loan not paired, and unpairs a closed one", () => {
    const unpair = (state: PlanState, accountId: string) =>
      runAction(unpairLoanCategory, state, { accountId });
    expect(unpair(plan(), uuid(97))).toMatchObject({ ok: false, error: { code: "account.type" } });
    expect(unpair(plan(), loan)).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(unpair(plan(), uuid(99))).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    // A loan closed and paired before this feature keeps its pairing until someone removes it.
    const open = paired();
    const closed = {
      ...open,
      accounts: open.accounts.map((a) => (a.id === loan ? { ...a, closed: true } : a)),
    };
    expect(linkOf(step(closed, unpairLoanCategory, { accountId: loan }))).toBeNull();
  });
});

describe("a paired loan closed, deleted or changed (FR-001, FR-005)", () => {
  const [loan, group, pay] = [uuid(90), uuid(91), uuid(95)];
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  /** A loan owing 1.36, its category with money and a debt payment target. */
  const paired = (balance = -1_360) => {
    let s = stateOf(planFacts("2026-12").build(), "2026-12-20");
    s = step(s, createCategoryGroup, { groupId: group, name: "Debts" });
    s = step(s, createAccount, {
      accountId: loan,
      name: "Car",
      type: "autoLoan",
      transferPayeeId: uuid(92),
      ...(balance === 0
        ? {}
        : {
            startingBalance: { transactionId: uuid(80), payeeId: uuid(81), amount: balance },
          }),
    });
    s = step(s, pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: pay, groupId: group, name: "Car payment" },
    });
    return step(s, setTarget, {
      categoryId: pay,
      kind: "debtPayment",
      amount: 10_000,
      month: "2026-12",
    });
  };
  const linkOf = (s: PlanState) => s.categories.find((c) => c.id === pay)?.linkedAccountId;
  const isClosed = (s: PlanState) => s.accounts.find((a) => a.id === loan)?.closed;

  it("unpairs it on closing, owing or not, and reopening does not pair it again (US1-AS7, L-140)", () => {
    for (const balance of [-1_360, 0]) {
      const s = paired(balance);
      const closed = step(s, closeAccount, {
        accountId: loan,
        adjustmentTransactionId: uuid(82),
        adjustmentPayeeId: uuid(83),
      });
      expect(isClosed(closed)).toBe(true);
      expect(linkOf(closed)).toBeNull();
      expect(closed.targets).toEqual(s.targets);
      const owed = closed.transactions.filter((t) => t.accountId === loan);
      expect(owed.reduce((sum, t) => sum + t.amount, 0)).toBe(0);
      const open = step(closed, reopenAccount, { accountId: loan });
      expect(isClosed(open)).toBe(false);
      expect(linkOf(open)).toBeNull();
    }
  });

  it("unpairs it when a migration closes it, and changes nothing of one closed already", () => {
    const s = { ...paired(), actor: migrationActor("person-1") };
    const closed = step(s, updateAccount, { accountId: loan, closed: true });
    expect(linkOf(closed)).toBeNull();
    // One closed before this feature kept its pairing, and a run over it leaves it.
    const old = { ...s, accounts: s.accounts.map((a) => ({ ...a, closed: true })) };
    expect(linkOf(step(old, updateAccount, { accountId: loan, closed: true }))).toBe(loan);
    expect(linkOf(step(s, updateAccount, { accountId: loan, note: "Blue" }))).toBe(loan);
  });

  it("unpairs it when it is deleted, its category and target staying (research R3)", () => {
    const s = step(paired(), deleteAccount, { accountId: loan });
    expect(s.accounts.some((a) => a.id === loan)).toBe(false);
    expect(linkOf(s)).toBeNull();
    expect(s.targets.some((t) => t.categoryId === pay)).toBe(true);
  });

  it("clears a deleted category's link on closing, and unpairs no loan by it (T010 M3)", () => {
    const gone = step(paired(), deleteCategory, {
      categoryId: pay,
      movementIds: [],
      movedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(linkOf(gone)).toBe(loan);
    expect(runAction(unpairLoanCategory, gone, { accountId: loan })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const closed = step(gone, closeAccount, {
      accountId: loan,
      adjustmentTransactionId: uuid(82),
      adjustmentPayeeId: uuid(83),
    });
    expect(linkOf(closed)).toBeNull();
  });

  /** Takes a step, then `later`, then undoes the step. */
  const undoing = <I>(
    before: PlanState,
    action: Action<PlanState, I>,
    input: unknown,
    later: (s: PlanState) => PlanState = (s) => s,
  ) => {
    const taken = runAction(action, before, input);
    if (!taken.ok) throw new Error(taken.error.message);
    const changes = taken.changes.map((c): RecordedChange => {
      const prior =
        c.op === "insert" ? undefined : rowAt(before, c.type, c.op === "delete" ? c.key : c.row);
      return prior === undefined ? c : { ...c, prior };
    });
    const step = { action: action.name, actor: before.actor, groupId: null, undoes: null, changes };
    const now = later(applyChanges(before, taken.changes));
    const undone = runAction(
      undoOperation,
      { ...now, history: [{ id: uuid(99), ...step }] },
      { target: uuid(99), at: "2026-12-20T10:00:00.000Z" },
    );
    if (!undone.ok) throw new Error(undone.error.message);
    return applyChanges(now, undone.changes);
  };

  it("undoes a step on a paired category whose target only a migration may set (T038, R3)", () => {
    const saving = { categoryId: pay, kind: "monthlySavings", amount: 10_000, month: "2026-12" };
    const migrated = step({ ...paired(), actor: migrationActor("person-1") }, setTarget, saving);
    const s = { ...migrated, actor: "person-1" };
    expect(undoing(s, removeTarget, { categoryId: pay }).targets).toEqual(s.targets);
    expect(linkOf(undoing(s, unpairLoanCategory, { accountId: loan }))).toBe(loan);
  });

  it("pairs a loan closed since by undoing its unpairing, and it can be unpaired (T038, R3)", () => {
    const back = undoing(paired(), unpairLoanCategory, { accountId: loan }, (s) =>
      step(s, closeAccount, {
        accountId: loan,
        adjustmentTransactionId: uuid(82),
        adjustmentPayeeId: uuid(83),
      }),
    );
    expect([isClosed(back), linkOf(back)]).toEqual([true, loan]);
    expect(linkOf(step(back, unpairLoanCategory, { accountId: loan }))).toBeNull();
  });

  it("keeps the pairing when its type changes (US1-AS8, L-139)", () => {
    expect(linkOf(step(paired(), updateAccount, { accountId: loan, type: "medicalDebt" }))).toBe(
      loan,
    );
  });
});

describe("a paired loan's payments carry its category (FR-003, FR-004, YR-88)", () => {
  const [checking, tracking, loan, other] = [uuid(1), uuid(2), uuid(3), uuid(4)];
  const [group, pay, food, otherPay] = [uuid(5), uuid(6), uuid(7), uuid(8)];
  const [tx, side] = [uuid(10), uuid(11)];
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const pairWith = (state: PlanState, accountId: string, categoryId: string) =>
    step(state, pairLoanCategory, { accountId, from: "loan", pairedCategory: { categoryId } });
  /** Checking, a tracking account and two loans, none paired; categories to pay and to spend from. */
  const unpaired = () => {
    let s = stateOf(planFacts("2026-12").build(), "2026-12-20");
    s = step(s, createCategoryGroup, { groupId: group, name: "Bills" });
    for (const [id, name] of [
      [pay, "Car payment"],
      [food, "Food"],
      [otherPay, "Study payment"],
    ] as const)
      s = step(s, createCategory, { categoryId: id, groupId: group, name });
    for (const [n, id, name, type] of [
      [21, checking, "Checking", "checking"],
      [22, tracking, "House", "otherAsset"],
      [23, loan, "Car", "autoLoan"],
      [24, other, "Study", "studentLoan"],
    ] as const)
      s = step(s, createAccount, { accountId: id, name, type, transferPayeeId: uuid(n) });
    return s;
  };
  const plan = () => pairWith(unpaired(), loan, pay);
  const payment = (extra: Record<string, unknown> = {}) => ({
    transactionId: tx,
    accountId: checking,
    date: "2026-12-10",
    amount: -50_000,
    transferAccountId: loan,
    transferTransactionId: side,
    cleared: "uncleared",
    approved: true,
    ...extra,
  });
  const split = (part: Record<string, unknown>) => ({
    transactionId: tx,
    accountId: checking,
    date: "2026-12-10",
    amount: -70_000,
    cleared: "uncleared",
    approved: true,
    subtransactions: [
      { subtransactionId: uuid(12), amount: -20_000, categoryId: food },
      {
        subtransactionId: uuid(13),
        amount: -50_000,
        transferAccountId: loan,
        transferTransactionId: side,
        ...part,
      },
    ],
  });
  const refused = { ok: false, error: { code: "loan.pairedCategory" } };
  const accepted = { ok: true };

  it("refuses a payment in another category or in none, and takes it in the loan's (US1-AS1 to AS3, L-137, L-143)", () => {
    // Each way the same transfer is recorded: to the loan, from it, and either from its own side.
    const ways = [
      {},
      { amount: 50_000 },
      { accountId: loan, transferAccountId: checking },
      { accountId: loan, transferAccountId: checking, amount: 50_000 },
    ];
    for (const way of ways) {
      const record = (categoryId: string | null) =>
        runAction(recordTransaction, plan(), payment({ ...way, categoryId }));
      expect(record(food), JSON.stringify(way)).toMatchObject(refused);
      expect(record(null), JSON.stringify(way)).toMatchObject(refused);
      expect(record(pay), JSON.stringify(way)).toMatchObject(accepted);
    }
    for (const categoryId of [food, null])
      expect(runAction(recordTransaction, plan(), split({ categoryId }))).toMatchObject(refused);
    expect(runAction(recordTransaction, plan(), split({ categoryId: pay }))).toMatchObject(
      accepted,
    );
  });

  it("asks no category of a loan not paired, or of a transfer outside the budget (US1-AS4)", () => {
    const toOther = payment({ transferAccountId: other });
    expect(runAction(recordTransaction, plan(), toOther)).toMatchObject(accepted);
    const deposit = payment({ accountId: tracking });
    expect(runAction(recordTransaction, plan(), deposit)).toMatchObject(accepted);
    // Moved to checking, it becomes a payment from the budget.
    const s = step(plan(), recordTransaction, deposit);
    const move = (extra: Record<string, unknown>) =>
      runAction(updateTransaction, s, { transactionId: tx, accountId: checking, ...extra });
    expect(move({})).toMatchObject(refused);
    expect(move({ categoryId: pay })).toMatchObject(accepted);
    const bulk = (categoryId: string) =>
      runAction(moveTransactions, s, {
        transactionIds: [tx],
        toAccountId: checking,
        categoryIds: { [tx]: categoryId },
      });
    expect(bulk(food)).toMatchObject(refused);
    expect(bulk(pay)).toMatchObject(accepted);
  });

  it("lets a payment stored before the pairing be edited, but not into another line or a copy (FR-004)", () => {
    const before = step(unpaired(), recordTransaction, payment({ categoryId: food }));
    const s = pairWith(before, loan, pay);
    for (const [here, there] of [
      [tx, checking],
      [side, loan],
    ] as const) {
      const edit = (patch: Record<string, unknown>) =>
        runAction(updateTransaction, s, { transactionId: here, ...patch });
      expect(edit({ memo: "Paid" }), there).toMatchObject(accepted);
      expect(edit({ cleared: "cleared" }), there).toMatchObject(accepted);
      expect(edit({ amount: 40_000 }), there).toMatchObject(accepted);
      expect(edit({ categoryId: otherPay }), there).toMatchObject(refused);
      expect(edit({ categoryId: pay }), there).toMatchObject(accepted);
    }
    const copy = {
      copies: [{ transactionId: tx, copyId: uuid(30), transferCopyId: uuid(31) }],
    };
    expect(runAction(duplicateTransactions, s, copy)).toMatchObject(refused);
  });

  it("lets a split stored before the pairing keep its payment, whatever changes beside it (FR-004)", () => {
    const s = pairWith(step(unpaired(), recordTransaction, split({ categoryId: food })), loan, pay);
    const [spent, paid] = split({ categoryId: food }).subtransactions;
    const parts = (...subtransactions: unknown[]) =>
      runAction(updateTransaction, s, { transactionId: tx, subtransactions });
    expect(runAction(updateTransaction, s, { transactionId: tx, memo: "Both" })).toMatchObject(
      accepted,
    );
    expect(parts({ ...spent, memo: "Bread" }, paid)).toMatchObject(accepted);
    // A new part paying the loan is a new payment, though it repeats the stored one's lines.
    expect(
      parts(spent, { ...paid, subtransactionId: uuid(14), transferTransactionId: uuid(15) }),
    ).toMatchObject(refused);
  });

  it("lets an ordinary entry in a category paired since be edited, and takes no new one (FR-004)", () => {
    const lunch = payment({
      categoryId: pay,
      transferAccountId: null,
      transferTransactionId: null,
    });
    const s = pairWith(step(unpaired(), recordTransaction, lunch), loan, pay);
    const edit = (patch: Record<string, unknown>) =>
      runAction(updateTransaction, s, { transactionId: tx, ...patch });
    expect(edit({ memo: "Lunch" })).toMatchObject(accepted);
    expect(edit({ accountId: loan, categoryId: null })).toMatchObject(accepted);
    expect(edit({ transferAccountId: other, transferTransactionId: side })).toMatchObject(refused);
    expect(runAction(recordTransaction, s, { ...lunch, transactionId: uuid(16) })).toMatchObject(
      refused,
    );
  });

  it("follows the replacement when an old payment's category is deleted (EC)", () => {
    const old = step(unpaired(), recordTransaction, payment({ categoryId: food }));
    const s = step(pairWith(old, loan, pay), deleteCategory, {
      categoryId: food,
      reassignTo: otherPay,
      movementIds: [],
      movedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(s.transactions.find((t) => t.id === tx)?.categoryId).toBe(otherPay);
    expect(runAction(updateTransaction, s, { transactionId: tx, memo: "Paid" })).toMatchObject(
      accepted,
    );
  });

  it("gives a payee's default no more once its category pays a loan, and records without one", () => {
    let s = step(unpaired(), upsertPayee, { payeeId: uuid(40), name: "Garage" });
    const lunch = payment({
      payeeId: uuid(40),
      transferAccountId: null,
      transferTransactionId: null,
    });
    s = step(s, recordTransaction, { ...lunch, categoryId: pay });
    s = pairWith(s, loan, pay);
    s = step(s, recordTransaction, { ...lunch, transactionId: uuid(41) });
    expect(s.transactions.find((t) => t.id === uuid(41))?.categoryId).toBeNull();
  });

  it("carries what YNAB holds when a migration writes it (FR-004)", () => {
    const s = { ...plan(), actor: migrationActor("person-1") };
    expect(runAction(recordTransaction, s, payment({ categoryId: food }))).toMatchObject(accepted);
    expect(runAction(recordTransaction, s, payment())).toMatchObject(accepted);
    const spent = payment({
      categoryId: pay,
      transferAccountId: null,
      transferTransactionId: null,
    });
    expect(runAction(recordTransaction, s, spent)).toMatchObject(accepted);
    const toOther = payment({ transferAccountId: other, categoryId: pay });
    expect(runAction(recordTransaction, s, toOther)).toMatchObject(accepted);
  });

  it("holds a schedule to the same rule, and lets an old one be edited (FR-003, FR-004)", () => {
    const schedule = (categoryId: string | null) => ({
      scheduledTransactionId: uuid(50),
      accountId: checking,
      frequency: "monthly",
      date: "2027-01-05",
      amount: -50_000,
      transferAccountId: loan,
      categoryId,
    });
    for (const categoryId of [food, null])
      expect(runAction(createScheduledTransaction, plan(), schedule(categoryId))).toMatchObject(
        refused,
      );
    expect(runAction(createScheduledTransaction, plan(), schedule(pay))).toMatchObject(accepted);
    const s = pairWith(step(unpaired(), createScheduledTransaction, schedule(food)), loan, pay);
    const edit = (patch: Record<string, unknown>) =>
      runAction(updateScheduledTransaction, s, { scheduledTransactionId: uuid(50), ...patch });
    expect(edit({ amount: -60_000 })).toMatchObject(accepted);
    expect(edit({ categoryId: otherPay })).toMatchObject(refused);
  });

  it("imports nothing into a paired category, and leaves its payee's old default out (FR-003)", () => {
    let s = step(unpaired(), upsertPayee, { payeeId: uuid(40), name: "Garage" });
    const lunch = payment({
      payeeId: uuid(40),
      transferAccountId: null,
      transferTransactionId: null,
    });
    s = pairWith(step(s, recordTransaction, { ...lunch, categoryId: pay }), loan, pay);
    const bring = (extra: Record<string, unknown>) =>
      runAction(importTransactions, s, {
        accountId: checking,
        includeBeforeReconciled: false,
        rows: [
          {
            transactionId: uuid(41),
            payeeId: uuid(42),
            date: "2026-12-11",
            amount: -7_000,
            payeeText: "Garage",
            importId: "row-1",
            ...extra,
          },
        ],
      });
    expect(bring({ categoryId: pay })).toMatchObject(refused);
    const plain = bring({});
    if (!plain.ok) throw new Error(plain.error.message);
    expect(
      applyChanges(s, plain.changes).transactions.find((t) => t.id === uuid(41)),
    ).toMatchObject({ payeeId: uuid(40), categoryId: null });
  });

  it("stores no new payment to a paired loan outside its category, whatever is done (property)", () => {
    const account = fc.constantFrom(checking, tracking, loan, other);
    const category = fc.constantFrom(null, pay, food, otherPay);
    const write = fc.record({
      edits: fc.boolean(),
      at: fc.nat({ max: 5 }),
      accountId: account,
      transferAccountId: fc.option(account),
      categoryId: category,
      amount: fc.constantFrom(-50_000, 50_000),
    });
    const start = pairWith(
      step(unpaired(), recordTransaction, payment({ categoryId: food })),
      loan,
      pay,
    );
    fc.assert(
      fc.property(fc.array(write, { maxLength: 12 }), (writes) => {
        let s = start;
        for (const [i, { edits, at, ...given }] of writes.entries()) {
          const pairId = given.transferAccountId === null ? null : uuid(200 + i);
          const target = s.transactions[at % s.transactions.length];
          const result =
            edits && target !== undefined
              ? runAction(updateTransaction, s, {
                  ...given,
                  transactionId: target.id,
                  transferTransactionId:
                    pairId === null ? null : (target.transferTransactionId ?? pairId),
                })
              : runAction(recordTransaction, s, {
                  ...payment(given),
                  transactionId: uuid(100 + i),
                  transferTransactionId: pairId,
                });
          if (result.ok) s = applyChanges(s, result.changes);
        }
        for (const t of s.transactions) {
          if (t.accountId === checking && t.transferAccountId === loan)
            expect(t.categoryId).toBe(t.id === tx && t.categoryId === food ? food : pay);
          if (t.categoryId === pay) expect(t.transferAccountId).toBe(loan);
        }
      }),
    );
  });

  it("unmatches an import whose category pays a loan since, as it was (T010 M2)", () => {
    const lunch = payment({
      categoryId: food,
      transferAccountId: null,
      transferTransactionId: null,
    });
    let s = step(unpaired(), recordTransaction, lunch);
    s = step(s, importTransactions, {
      accountId: checking,
      includeBeforeReconciled: false,
      rows: [
        {
          transactionId: uuid(41),
          payeeId: uuid(42),
          date: "2026-12-10",
          amount: -50_000,
          payeeText: "Garage",
          importId: "row-1",
          categoryId: pay,
        },
      ],
    });
    expect(s.matchedPartners).toHaveLength(1);
    s = step(pairWith(s, loan, pay), unmatchTransaction, { transactionId: tx });
    expect(s.transactions.find((t) => t.id === uuid(41))?.categoryId).toBe(pay);
  });

  it("moves another part's other side beside a payment stored before the pairing (FR-004)", () => {
    const given = split({ categoryId: food });
    const [spent, paid] = given.subtransactions;
    const both = {
      ...given,
      subtransactions: [
        { ...spent, transferAccountId: tracking, transferTransactionId: uuid(18) },
        paid,
      ],
    };
    const s = pairWith(step(unpaired(), recordTransaction, both), loan, pay);
    const move = (id: string, accountId: string) =>
      runAction(updateTransaction, s, { transactionId: id, accountId });
    expect(move(uuid(18), other)).toMatchObject(accepted);
    expect(move(uuid(18), loan)).toMatchObject(refused);
  });
});
