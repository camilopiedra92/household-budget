import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { scheduleFrequencies, type PlanState, type RowOf } from "../ontology/objects.ts";
import { migrationActor } from "./actor.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction } from "./define.ts";
import { approveTransactions } from "./imports.ts";
import {
  createScheduledTransaction,
  deleteScheduledTransaction,
  enterScheduledOccurrence,
  updateScheduledTransaction,
} from "./schedules.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const savings = uuid(2);
const brokerage = uuid(3);
const food = uuid(5);
const fun = uuid(6);
const grocer = uuid(7);
const schedule = uuid(10);

// Today is 2026-12-12; the facts are synthetic (constitution VII).
function state(today = "2026-12-12") {
  const facts = planFacts()
    .account(checking, "checking")
    .account(savings, "savings")
    .account(brokerage, "otherAsset")
    .categoryNamed(food)
    .categoryNamed(fun)
    .build();
  const payee = (id: string, name: string, account: string | null) => ({
    id,
    planId: "plan",
    name,
    transferAccountId: account,
    hidden: false,
    kind: "standard" as const,
    renameOnImport: true,
    categorization: "history" as const,
    defaultCategoryId: null,
  });
  return stateOf(
    {
      ...facts,
      payees: [
        payee(grocer, "Grocer", null),
        payee(uuid(21), "Transfer : Checking", checking),
        payee(uuid(22), "Transfer : Savings", savings),
        payee(uuid(23), "Transfer : Brokerage", brokerage),
      ],
    },
    today,
  );
}

const create = (overrides: Record<string, unknown> = {}) => ({
  scheduledTransactionId: schedule,
  accountId: checking,
  frequency: "monthly",
  date: "2027-01-31",
  amount: -80_000,
  payeeId: grocer,
  categoryId: food,
  memo: "Weekly shop",
  flagColor: "blue",
  ...overrides,
});

describe("creating a schedule (T017, FR-003)", () => {
  it("stores every field, its date as both anchor and next date, for each of YNAB's 13 frequencies (L-98)", () => {
    for (const frequency of scheduleFrequencies) {
      expect(runAction(createScheduledTransaction, state(), create({ frequency }))).toEqual({
        ok: true,
        changes: [
          {
            op: "insert",
            type: "ScheduledTransaction",
            row: {
              id: schedule,
              planId: "plan",
              accountId: checking,
              frequency,
              dateFirst: "2027-01-31",
              dateNext: "2027-01-31",
              amount: -80_000,
              payeeId: grocer,
              categoryId: food,
              transferAccountId: null,
              memo: "Weekly shop",
              flagColor: "blue",
            },
          },
        ],
      });
    }
  });

  it("refuses a date outside 2000-01-01 to ten years after today, as YNAB's web app does (US2-AS6, L-86)", () => {
    const at = (date: string) => runAction(createScheduledTransaction, state(), create({ date }));
    for (const date of ["2000-01-01", "2036-12-12"]) expect(at(date)).toMatchObject({ ok: true });
    for (const date of ["1999-12-31", "2036-12-13"]) {
      expect(at(date)).toEqual({
        ok: false,
        error: { code: "schedule.date", message: expect.stringContaining(date) as unknown },
      });
    }
  });

  it("keeps YNAB's dates as they are when a migration writes them (FR-007)", () => {
    const migrating = stateOf(state(), "2026-12-12", migrationActor("person-1"));
    const out = runAction(
      createScheduledTransaction,
      migrating,
      create({ date: "2040-03-31", dateFirst: "1998-01-31" }),
    );
    expect(out).toMatchObject({
      ok: true,
      changes: [{ row: { dateFirst: "1998-01-31", dateNext: "2040-03-31" } }],
    });
  });

  it("gives an anchor of its own only to a migration", () => {
    expect(
      runAction(createScheduledTransaction, state(), create({ dateFirst: "2027-01-15" })),
    ).toMatchObject({ ok: false, error: { code: "actor.migrationOnly" } });
  });

  it("refuses a closed account (FR-007, R6)", () => {
    const closed = state();
    const facts = {
      ...closed,
      accounts: closed.accounts.map((a) => (a.id === checking ? { ...a, closed: true } : a)),
    };
    expect(runAction(createScheduledTransaction, facts, create())).toMatchObject({
      ok: false,
      error: { code: "schedule.closedAccount" },
    });
  });

  it("carries YNAB's schedule in a closed account when a migration writes it (FR-023, L-100)", () => {
    const closed = (base: PlanState) =>
      stateOf(
        {
          ...base,
          accounts: base.accounts.map((a) => (a.id === checking ? { ...a, closed: true } : a)),
        },
        "2026-12-12",
        migrationActor("person-1"),
      );
    expect(runAction(createScheduledTransaction, closed(state()), create())).toMatchObject({
      ok: true,
    });
    expect(
      runAction(updateScheduledTransaction, closed(withSchedule()), {
        scheduledTransactionId: schedule,
        memo: "Big shop",
      }),
    ).toMatchObject({ ok: true });
  });

  it("stores a split part by part, its parts adding up to the amount (FR-016)", () => {
    const parts = [
      { subtransactionId: uuid(31), amount: -50_000, categoryId: food, memo: "Food" },
      { subtransactionId: uuid(32), amount: -30_000, categoryId: fun },
    ];
    const out = runAction(
      createScheduledTransaction,
      state(),
      create({ categoryId: null, subtransactions: parts }),
    );
    expect(out).toMatchObject({
      ok: true,
      changes: [
        { type: "ScheduledTransaction", row: { id: schedule, categoryId: null } },
        {
          op: "insert",
          type: "ScheduledSubtransaction",
          row: {
            id: uuid(31),
            scheduledTransactionId: schedule,
            amount: -50_000,
            categoryId: food,
            transferAccountId: null,
            payeeId: null,
            memo: "Food",
          },
        },
        { type: "ScheduledSubtransaction", row: { id: uuid(32), amount: -30_000 } },
      ],
    });
    const short = [parts[0], { ...parts[1], amount: -20_000 }];
    expect(
      runAction(
        createScheduledTransaction,
        state(),
        create({ categoryId: null, subtransactions: short }),
      ),
    ).toMatchObject({ ok: false, error: { code: "split.sum" } });
  });

  it("follows a transfer's rules, with the other account's transfer payee (FR-015)", () => {
    const toSavings = create({ transferAccountId: savings, payeeId: null, categoryId: null });
    expect(runAction(createScheduledTransaction, state(), toSavings)).toMatchObject({
      ok: true,
      changes: [{ row: { transferAccountId: savings, payeeId: uuid(22), categoryId: null } }],
    });
    // Between two budget accounts a transfer carries no category.
    expect(
      runAction(createScheduledTransaction, state(), { ...toSavings, categoryId: food }),
    ).toMatchObject({ ok: false, error: { code: "transfer.category" } });
    // To a tracking account its budget side may carry one.
    const toBrokerage = create({ transferAccountId: brokerage, payeeId: null });
    expect(runAction(createScheduledTransaction, state(), toBrokerage)).toMatchObject({
      ok: true,
      changes: [{ row: { payeeId: uuid(23), categoryId: food } }],
    });
  });
});

// A monthly schedule from 2027-01-31 entered once: its next date is 2027-02-28 (L-98's start).
const held: RowOf<"ScheduledTransaction"> = {
  id: schedule,
  planId: "plan",
  accountId: checking,
  frequency: "monthly",
  dateFirst: isoDate("2027-01-31"),
  dateNext: isoDate("2027-02-28"),
  amount: money(-80_000),
  payeeId: grocer,
  categoryId: food,
  transferAccountId: null,
  memo: "Weekly shop",
  flagColor: null,
};
const heldPart = (n: number, amount: number, categoryId: string) => ({
  id: uuid(30 + n),
  scheduledTransactionId: schedule,
  amount: money(amount),
  categoryId,
  transferAccountId: null,
  payeeId: null,
  memo: null,
});
function withSchedule(
  row: RowOf<"ScheduledTransaction"> = held,
  parts: RowOf<"ScheduledSubtransaction">[] = [],
  base: PlanState = state(),
): PlanState {
  return { ...base, scheduledTransactions: [row], scheduledSubtransactions: parts };
}
const update = (patch: Record<string, unknown>) =>
  runAction(updateScheduledTransaction, withSchedule(), {
    scheduledTransactionId: schedule,
    ...patch,
  });

describe("editing a schedule (T017, US2-AS5)", () => {
  it("keeps the anchor when a field other than the date or frequency changes (L-98)", () => {
    expect(update({ memo: "Big shop", amount: -90_000 })).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "ScheduledTransaction",
          row: { ...held, memo: "Big shop", amount: -90_000 },
        },
      ],
    });
  });

  it("makes a new date the anchor and the next date (L-98)", () => {
    expect(update({ date: "2027-03-10" })).toMatchObject({
      ok: true,
      changes: [{ row: { dateFirst: "2027-03-10", dateNext: "2027-03-10" } }],
    });
  });

  it("makes the next date the anchor when the frequency changes (L-98)", () => {
    expect(update({ frequency: "everyOtherMonth" })).toMatchObject({
      ok: true,
      changes: [
        { row: { frequency: "everyOtherMonth", dateFirst: "2027-02-28", dateNext: "2027-02-28" } },
      ],
    });
  });

  it("writes nothing when nothing changes, the date and frequency given as they are", () => {
    expect(update({ date: "2027-02-28", frequency: "monthly", memo: "Weekly shop" })).toEqual({
      ok: true,
      changes: [],
    });
  });

  it("checks a changed date's range, and leaves a kept one as YNAB gave it (US2-AS6, FR-007)", () => {
    expect(update({ date: "2037-01-01" })).toMatchObject({
      ok: false,
      error: { code: "schedule.date" },
    });
    const migrated = withSchedule({ ...held, dateNext: isoDate("2040-02-28") });
    expect(
      runAction(updateScheduledTransaction, migrated, {
        scheduledTransactionId: schedule,
        memo: "Big shop",
      }),
    ).toMatchObject({ ok: true });
  });

  it("checks the edited schedule as a new one: account, lines and amount (FR-003)", () => {
    expect(update({ transferAccountId: savings })).toMatchObject({
      ok: false,
      error: { code: "transfer.category" },
    });
    expect(update({ amount: -80_001 })).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
  });

  it("turns a transfer into an ordinary schedule, dropping the transfer's payee (review F4)", () => {
    const transfer = withSchedule({
      ...held,
      transferAccountId: savings,
      payeeId: uuid(22),
      categoryId: null,
    });
    expect(
      runAction(updateScheduledTransaction, transfer, {
        scheduledTransactionId: schedule,
        transferAccountId: null,
        categoryId: food,
      }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "ScheduledTransaction", row: { ...held, payeeId: null } }],
    });
  });

  it("refuses a schedule the plan does not hold", () => {
    expect(
      runAction(updateScheduledTransaction, state(), {
        scheduledTransactionId: schedule,
        memo: "x",
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });

  it("replaces a split's parts: kept ids updated, new ones added, the rest removed (FR-016)", () => {
    const split = withSchedule({ ...held, categoryId: null }, [
      heldPart(1, -50_000, food),
      heldPart(2, -30_000, fun),
    ]);
    const out = runAction(updateScheduledTransaction, split, {
      scheduledTransactionId: schedule,
      subtransactions: [
        { subtransactionId: uuid(31), amount: -60_000, categoryId: food },
        { subtransactionId: uuid(33), amount: -20_000, categoryId: fun },
      ],
    });
    expect(out).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "ScheduledSubtransaction",
          row: { ...heldPart(1, -60_000, food) },
        },
        {
          op: "insert",
          type: "ScheduledSubtransaction",
          row: { ...heldPart(3, -20_000, fun) },
        },
        { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(32) } },
      ],
    });
    // null takes the split away; the schedule then needs its own category, or none.
    expect(
      runAction(updateScheduledTransaction, split, {
        scheduledTransactionId: schedule,
        subtransactions: null,
        categoryId: food,
      }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "ScheduledTransaction", row: held },
        { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(31) } },
        { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(32) } },
      ],
    });
  });
});

describe("deleting a schedule (T017)", () => {
  it("deletes its parts and itself, and no entered transaction", () => {
    const split = withSchedule({ ...held, categoryId: null }, [
      heldPart(1, -50_000, food),
      heldPart(2, -30_000, fun),
    ]);
    expect(
      runAction(deleteScheduledTransaction, split, { scheduledTransactionId: schedule }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(31) } },
        { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(32) } },
        { op: "delete", type: "ScheduledTransaction", key: { id: schedule } },
      ],
    });
    expect(
      runAction(deleteScheduledTransaction, state(), { scheduledTransactionId: schedule }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });
});

describe("entering an occurrence (T020, FR-006, research R6)", () => {
  const wallet = uuid(4);
  const mortgage = uuid(8);
  // Today is 2026-12-12; a monthly schedule on the 10th is due for 2026-12-10.
  const due: RowOf<"ScheduledTransaction"> = {
    ...held,
    dateFirst: isoDate("2026-11-10"),
    dateNext: isoDate("2026-12-10"),
    flagColor: "blue",
  };
  function plan(
    row: RowOf<"ScheduledTransaction"> = due,
    parts: RowOf<"ScheduledSubtransaction">[] = [],
  ) {
    const base = state();
    const extra = planFacts().account(wallet, "cash").account(mortgage, "mortgage").build();
    return withSchedule(row, parts, {
      ...base,
      accounts: [...base.accounts, ...extra.accounts],
      categories: base.categories.map((c) => (c.id === fun ? { ...c, hidden: true } : c)),
    });
  }
  const enter = (at: PlanState, input: Record<string, unknown> = {}) =>
    runAction(enterScheduledOccurrence, at, {
      scheduledTransactionId: schedule,
      occurrenceDate: "2026-12-10",
      transactionId: uuid(40),
      now: false,
      ...input,
    });

  it("leaves its payee's default while it awaits approval, and sets it once approved (FR-013, US3 review F5, Lab L-133)", () => {
    const result = enter(plan());
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(plan(), result.changes);
    const defaultOf = (s: PlanState) => s.payees.find((p) => p.id === grocer)?.defaultCategoryId;
    expect(defaultOf(after)).toBe(defaultOf(plan()));
    const approval = runAction(approveTransactions, after, { transactionIds: [uuid(40)] });
    expect(approval.ok && defaultOf(applyChanges(after, approval.changes))).toBe(due.categoryId);
  });

  it("enters it on its date, uncleared and awaiting approval, and moves the schedule on (US2-AS4)", () => {
    expect(enter(plan())).toMatchObject({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "Transaction",
          row: {
            id: uuid(40),
            accountId: checking,
            date: "2026-12-10",
            amount: -80_000,
            payeeId: grocer,
            categoryId: food,
            memo: "Weekly shop",
            flagColor: "blue",
            cleared: "uncleared",
            approved: false,
          },
        },
        { op: "update", type: "ScheduledTransaction", row: { ...due, dateNext: "2027-01-10" } },
      ],
    });
  });

  it("counts in every figure while it awaits approval (EC:awaiting approval, L-81)", () => {
    const out = enter(plan());
    if (!out.ok) throw new Error(out.error.message);
    const after = applyChanges(plan(), out.changes);
    const december = monthFigures(after, after.today).months.find((m) => m.month === "2026-12");
    expect(december?.categories.get(food)?.activity).toBe(-80_000);
  });

  it("enters it cleared in a cash account, and approved in a loan account (R6)", () => {
    expect(enter(plan({ ...due, accountId: wallet }))).toMatchObject({
      ok: true,
      changes: [{ row: { cleared: "cleared", approved: false } }, { type: "ScheduledTransaction" }],
    });
    expect(
      enter(plan({ ...due, accountId: mortgage, categoryId: null, amount: money(50_000) })),
    ).toMatchObject({
      ok: true,
      changes: [
        { row: { cleared: "uncleared", approved: true } },
        { type: "ScheduledTransaction" },
      ],
    });
  });

  it("dates it today and approves it when entered now (US2-AS5)", () => {
    const ahead = plan({
      ...due,
      dateNext: isoDate("2026-12-20"),
      dateFirst: isoDate("2026-11-20"),
    });
    expect(enter(ahead, { occurrenceDate: "2026-12-20", now: true })).toMatchObject({
      ok: true,
      changes: [
        { row: { date: "2026-12-12", approved: true, cleared: "uncleared" } },
        { row: { dateNext: "2027-01-20" } },
        { op: "update", type: "Payee", row: { id: grocer, defaultCategoryId: food } },
      ],
    });
  });

  it("refuses to enter an occurrence before its date unless entered now", () => {
    const ahead = plan({
      ...due,
      dateNext: isoDate("2026-12-20"),
      dateFirst: isoDate("2026-11-20"),
    });
    expect(enter(ahead, { occurrenceDate: "2026-12-20" })).toMatchObject({
      ok: false,
      error: { code: "date.future" },
    });
  });

  it("ends a one-off schedule, parts and all", () => {
    const once = { ...due, frequency: "never" as const, categoryId: null };
    const parts = [heldPart(1, -50_000, food), heldPart(2, -30_000, food)];
    const out = enter(plan(once, parts), {
      subtransactions: [
        { scheduledSubtransactionId: uuid(31), subtransactionId: uuid(41) },
        { scheduledSubtransactionId: uuid(32), subtransactionId: uuid(42) },
      ],
    });
    expect(out.ok && out.changes.filter((c) => c.op === "delete")).toEqual([
      { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(31) } },
      { op: "delete", type: "ScheduledSubtransaction", key: { id: uuid(32) } },
      { op: "delete", type: "ScheduledTransaction", key: { id: schedule } },
    ]);
  });

  it("leaves a line uncategorized when its category is hidden (FR-006)", () => {
    expect(enter(plan({ ...due, categoryId: fun }))).toMatchObject({
      ok: true,
      changes: [{ row: { categoryId: null } }, { type: "ScheduledTransaction" }],
    });
  });

  it("skips an occurrence more than 12 months overdue and moves the schedule on (FR-006)", () => {
    const yearly = {
      ...due,
      frequency: "yearly" as const,
      dateFirst: isoDate("2025-11-12"),
      dateNext: isoDate("2025-11-12"),
    };
    expect(enter(plan(yearly), { occurrenceDate: "2025-11-12" })).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "ScheduledTransaction", row: { ...yearly, dateNext: "2026-11-12" } },
      ],
    });
    // 12 whole months and some days overdue is still entered, so nothing due is lost.
    const recent = { ...yearly, dateFirst: isoDate("2025-11-13"), dateNext: isoDate("2025-11-13") };
    expect(enter(plan(recent), { occurrenceDate: "2025-11-13" })).toMatchObject({
      ok: true,
      changes: [{ type: "Transaction", row: { date: "2025-11-13" } }, {}],
    });
  });

  const closing = (at: PlanState, id: string): PlanState => ({
    ...at,
    accounts: at.accounts.map((a) => (a.id === id ? { ...a, closed: true } : a)),
  });

  it("enters no occurrence of a closed account on its date, but enters it now (US4-AS3, L-124)", () => {
    const facts = closing(plan(), checking);
    expect(enter(facts)).toMatchObject({ ok: false, error: { code: "schedule.closedAccount" } });
    const out = enter(facts, { now: true });
    if (!out.ok) throw new Error(out.error.message);
    expect(
      applyChanges(facts, out.changes).transactions.find((t) => t.id === uuid(40)),
    ).toMatchObject({ accountId: checking, date: "2026-12-12", approved: true });
  });

  it("enters a transfer into a closed account, on its date or now (L-124)", () => {
    const toSavings = closing(
      plan({ ...due, transferAccountId: savings, payeeId: uuid(22), categoryId: null }),
      savings,
    );
    for (const now of [false, true]) {
      const out = enter(toSavings, { now, transferTransactionId: uuid(41) });
      if (!out.ok) throw new Error(out.error.message);
      const after = applyChanges(toSavings, out.changes);
      expect(after.transactions.find((t) => t.id === uuid(41))?.accountId).toBe(savings);
    }
  });

  it("refuses a date that is not the schedule's next one, as a second entry finds (R6)", () => {
    expect(enter(plan(), { occurrenceDate: "2026-11-10" })).toMatchObject({
      ok: false,
      error: { code: "schedule.stale" },
    });
    const out = enter(plan());
    if (!out.ok) throw new Error(out.error.message);
    expect(enter(applyChanges(plan(), out.changes), { transactionId: uuid(43) })).toMatchObject({
      ok: false,
      error: { code: "schedule.stale" },
    });
  });

  it("enters a transfer with its pair, as feature 001 records one (EC:scheduled transfer and split)", () => {
    const toSavings = plan({
      ...due,
      transferAccountId: savings,
      payeeId: uuid(22),
      categoryId: null,
    });
    const out = enter(toSavings, { transferTransactionId: uuid(41) });
    expect(out).toMatchObject({
      ok: true,
      changes: [
        {
          type: "Transaction",
          row: { id: uuid(40), transferAccountId: savings, transferTransactionId: uuid(41) },
        },
        { type: "Transaction", row: { id: uuid(41), accountId: savings, amount: 80_000 } },
        { type: "ScheduledTransaction" },
      ],
    });
    expect(enter(toSavings)).toMatchObject({
      ok: false,
      error: { code: "input.invalid", message: "a transfer needs the id of its pair" },
    });
  });

  it("enters a split part by part, each with the id given for it (EC:scheduled transfer and split)", () => {
    const split = plan({ ...due, categoryId: null }, [
      heldPart(1, -50_000, food),
      heldPart(2, -30_000, fun),
    ]);
    const ids = [
      { scheduledSubtransactionId: uuid(32), subtransactionId: uuid(42) },
      { scheduledSubtransactionId: uuid(31), subtransactionId: uuid(41) },
    ];
    expect(enter(split, { subtransactions: ids })).toMatchObject({
      ok: true,
      changes: [
        { type: "Transaction", row: { id: uuid(40), categoryId: null, amount: -80_000 } },
        { type: "Subtransaction", row: { id: uuid(41), amount: -50_000, categoryId: food } },
        { type: "Subtransaction", row: { id: uuid(42), amount: -30_000, categoryId: null } },
        { type: "ScheduledTransaction" },
      ],
    });
    expect(enter(split, { subtransactions: ids.slice(1) })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  describe("to a loan paired after the schedule was made (feature 004, FR-004, L-149)", () => {
    const loanPayee = uuid(24);
    /** The mortgage paired to a category, hidden on request; the schedule stored before that. */
    const paired = (
      row: RowOf<"ScheduledTransaction">,
      parts: RowOf<"ScheduledSubtransaction">[] = [],
      categoryId = fun,
    ) => {
      const base = plan(row, parts);
      const own = base.payees.find((p) => p.transferAccountId === savings);
      if (own === undefined) throw new Error("no transfer payee");
      return {
        ...base,
        payees: [...base.payees, { ...own, id: loanPayee, transferAccountId: mortgage }],
        categories: base.categories.map((c) =>
          c.id === categoryId ? { ...c, linkedAccountId: mortgage } : c,
        ),
      };
    };
    const toLoan = { ...due, transferAccountId: mortgage, payeeId: loanPayee };
    const categoryOf = (at: PlanState, id: string, input: Record<string, unknown> = {}) => {
      const out = enter(at, { transferTransactionId: uuid(41), ...input });
      if (!out.ok) throw new Error(out.error.message);
      const after = applyChanges(at, out.changes);
      const line = [...after.transactions, ...after.subtransactions].find((t) => t.id === id);
      if (line === undefined) throw new Error("not entered");
      return line.categoryId;
    };

    it("pays from the loan's category, whichever it was made with, hidden or not (kept ours)", () => {
      for (const own of [food, fun, null])
        for (const pays of [food, fun])
          expect(
            categoryOf(paired({ ...toLoan, categoryId: own }, [], pays), uuid(40)),
            `${String(own)} ${pays}`,
          ).toBe(pays);
    });

    it("does so for a split part and for a schedule in the loan's own account", () => {
      const part = {
        ...heldPart(1, -50_000, food),
        transferAccountId: mortgage,
        payeeId: loanPayee,
      };
      const split = paired({ ...due, categoryId: null }, [part, heldPart(2, -30_000, food)]);
      const ids = {
        scheduledSubtransactionId: uuid(31),
        subtransactionId: uuid(42),
        transferTransactionId: uuid(41),
      };
      expect(
        categoryOf(split, uuid(42), {
          transferTransactionId: null,
          subtransactions: [
            ids,
            { scheduledSubtransactionId: uuid(32), subtransactionId: uuid(43) },
          ],
        }),
      ).toBe(fun);
      const inLoan = {
        ...due,
        accountId: mortgage,
        amount: money(80_000),
        transferAccountId: checking,
        payeeId: uuid(21),
      };
      expect(categoryOf(paired(inLoan), uuid(41))).toBe(fun);
    });

    it("keeps a loan's own category while it is not paired", () => {
      const unpaired = paired(toLoan, [], "none");
      expect(categoryOf(unpaired, uuid(40))).toBe(food);
    });

    it("leaves spending uncategorized once its category pays the loan, rather than never enter it", () => {
      const spending = paired(due, [], food);
      expect(categoryOf(spending, uuid(40), { transferTransactionId: null })).toBeNull();
    });
  });
});
