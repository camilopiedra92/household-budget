import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { scheduleFrequencies, type PlanState, type RowOf } from "../ontology/objects.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import {
  createScheduledTransaction,
  deleteScheduledTransaction,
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
