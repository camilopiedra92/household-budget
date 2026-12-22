import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import type { RowOf } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";
import { dueOccurrences, nextDate, occurrences, upcoming } from "./schedules.ts";

type Frequency = RowOf<"ScheduledTransaction">["frequency"];

/** A synthetic schedule whose anchor is its next date unless one is given (constitution VII). */
const schedule = (
  frequency: Frequency,
  first: string,
  next = first,
): RowOf<"ScheduledTransaction"> => ({
  id: "0195c5a0-0000-7000-8000-000000000010",
  planId: "plan",
  accountId: "0195c5a0-0000-7000-8000-000000000001",
  frequency,
  dateFirst: isoDate(first),
  dateNext: isoDate(next),
  amount: money(-80_000),
  payeeId: null,
  categoryId: null,
  transferAccountId: null,
  memo: null,
  flagColor: null,
});
const dates = (frequency: Frequency, first: string, to: string, next = first) =>
  occurrences(schedule(frequency, first, next), isoDate(next), isoDate(to));

describe("a schedule's dates (T018, FR-004, research R5)", () => {
  it("runs twice a month on the anchor day and 15 days later (US2-AS1)", () => {
    expect(dates("twiceAMonth", "2027-01-05", "2027-02-28")).toEqual([
      "2027-01-05",
      "2027-01-20",
      "2027-02-05",
      "2027-02-20",
    ]);
    // An anchor after the 15th runs on its day and 15 days before.
    expect(dates("twiceAMonth", "2027-01-20", "2027-02-28")).toEqual([
      "2027-01-20",
      "2027-02-05",
      "2027-02-20",
    ]);
    // On the 31st: the 16th and the month's last day.
    expect(dates("twiceAMonth", "2027-01-31", "2027-03-31")).toEqual([
      "2027-01-31",
      "2027-02-16",
      "2027-02-28",
      "2027-03-16",
      "2027-03-31",
    ]);
  });

  it("lands a monthly schedule on its anchor day, clamped to short months (US2-AS2, L-80)", () => {
    expect(dates("monthly", "2027-01-31", "2027-05-31")).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    // From a clamped next date it returns to the anchor (L-80: 2027-02-28, then 2027-03-31).
    expect(dates("monthly", "2027-01-31", "2027-04-30", "2027-02-28")).toEqual([
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
  });

  it("steps days for daily, weekly, every other week and every 4 weeks", () => {
    expect(dates("daily", "2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    expect(dates("daily", "2028-02-28", "2028-03-01")).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
    ]);
    expect(dates("weekly", "2027-02-22", "2027-03-15")).toEqual([
      "2027-02-22",
      "2027-03-01",
      "2027-03-08",
      "2027-03-15",
    ]);
    expect(dates("everyOtherWeek", "2026-12-25", "2027-01-22")).toEqual([
      "2026-12-25",
      "2027-01-08",
      "2027-01-22",
    ]);
    expect(dates("every4Weeks", "2027-01-31", "2027-03-31")).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-28",
    ]);
  });

  it("steps months for every other month to twice a year, on the anchor day", () => {
    expect(dates("everyOtherMonth", "2027-01-31", "2027-05-31")).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
    ]);
    expect(dates("every3Months", "2027-01-31", "2027-07-31")).toEqual([
      "2027-01-31",
      "2027-04-30",
      "2027-07-31",
    ]);
    expect(dates("every4Months", "2027-01-31", "2027-09-30")).toEqual([
      "2027-01-31",
      "2027-05-31",
      "2027-09-30",
    ]);
    expect(dates("twiceAYear", "2027-08-31", "2028-08-31")).toEqual([
      "2027-08-31",
      "2028-02-29",
      "2028-08-31",
    ]);
  });

  it("steps years from the previous date: 29 February stays on the 28th (EC, L-80)", () => {
    expect(dates("yearly", "2028-02-29", "2032-12-31")).toEqual([
      "2028-02-29",
      "2029-02-28",
      "2030-02-28",
      "2031-02-28",
      "2032-02-28",
    ]);
    expect(dates("everyOtherYear", "2028-02-29", "2032-12-31")).toEqual([
      "2028-02-29",
      "2030-02-28",
      "2032-02-28",
    ]);
  });

  it("gives a one-off schedule one date, and none after it", () => {
    const once = schedule("never", "2027-01-15");
    expect(occurrences(once, isoDate("2027-01-01"), isoDate("2030-12-31"))).toEqual(["2027-01-15"]);
    expect(nextDate(once, isoDate("2027-01-15"))).toBeNull();
  });

  it("gives the next date after a date: the schedule's own when later, else the one after", () => {
    const monthly = schedule("monthly", "2027-01-31", "2027-02-28");
    expect(nextDate(monthly, isoDate("2027-01-10"))).toBe("2027-02-28");
    expect(nextDate(monthly, isoDate("2027-02-28"))).toBe("2027-03-31");
    expect(nextDate(monthly, isoDate("2027-04-01"))).toBe("2027-04-30");
  });

  it("lists only the occurrences inside the range", () => {
    expect(
      occurrences(schedule("weekly", "2027-01-04"), isoDate("2027-01-10"), isoDate("2027-01-25")),
    ).toEqual(["2027-01-11", "2027-01-18", "2027-01-25"]);
  });
});

describe("what is upcoming in a month (T019, FR-005, research R5)", () => {
  const checking = "0195c5a0-0000-7000-8000-000000000001";
  const groceries = "0195c5a0-0000-7000-8000-000000000005";
  const fun = "0195c5a0-0000-7000-8000-000000000006";
  const base = () =>
    planFacts("2026-12")
      .account(checking, "checking")
      .categoryNamed(groceries)
      .categoryNamed(fun)
      .transaction(checking, "2026-12-01", 500_000, null)
      .assign(groceries, "2026-12", 200_000)
      .build();
  const withSchedules = (
    rows: ReturnType<typeof schedule>[],
    parts: RowOf<"ScheduledSubtransaction">[] = [],
  ) => ({ ...base(), scheduledTransactions: rows, scheduledSubtransactions: parts });
  const groceryRun = (next: string, frequency: Frequency = "never") => ({
    ...schedule(frequency, next),
    categoryId: groceries,
  });

  it("shows an outflow dated next week as upcoming, and changes no figure (US2-AS3, FR-005)", () => {
    const today = isoDate("2026-12-14");
    const facts = withSchedules([groceryRun("2026-12-21")]);
    expect(upcoming(facts, today, yearMonth("2026-12"))).toEqual(
      new Map([[groceries, { amount: -80_000, count: 1, firstDate: "2026-12-21" }]]),
    );
    expect(monthFigures(facts, today)).toEqual(monthFigures(base(), today));
    expect(accountBalances(facts, today)).toEqual(accountBalances(base(), today));
  });

  it("counts only occurrences after today and inside the month", () => {
    // Weekly from 2026-12-07: the 7th and 14th are past or today, the 21st and 28th count,
    // and 2027-01-04 opens January's four Mondays.
    const facts = withSchedules([groceryRun("2026-12-07", "weekly")]);
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2026-12"))).toEqual(
      new Map([[groceries, { amount: -160_000, count: 2, firstDate: "2026-12-21" }]]),
    );
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2027-01")).get(groceries)).toEqual({
      amount: -320_000,
      count: 4,
      firstDate: "2027-01-04",
    });
  });

  it("spreads a split by part, each part in its own category", () => {
    const split = { ...schedule("monthly", "2026-12-20"), categoryId: null };
    const part = (n: number, amount: number, categoryId: string) => ({
      id: `0195c5a0-0000-7000-8000-00000000003${String(n)}`,
      scheduledTransactionId: split.id,
      amount: money(amount),
      categoryId,
      transferAccountId: null,
      payeeId: null,
      memo: null,
    });
    const facts = withSchedules([split], [part(1, -50_000, groceries), part(2, -30_000, fun)]);
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2026-12"))).toEqual(
      new Map([
        [groceries, { amount: -50_000, count: 1, firstDate: "2026-12-20" }],
        [fun, { amount: -30_000, count: 1, firstDate: "2026-12-20" }],
      ]),
    );
  });

  it("counts a schedule kept on a tracking account by what its budget side moves (review F1)", () => {
    // Recorded, its category lives on the checking side: 100 leaves checking (FR-015).
    const brokerage = "0195c5a0-0000-7000-8000-000000000003";
    const built = base();
    const facts = {
      ...withSchedules([
        {
          ...schedule("never", "2026-12-20"),
          accountId: brokerage,
          amount: money(100_000),
          transferAccountId: checking,
          categoryId: groceries,
        },
      ]),
      accounts: [
        ...built.accounts,
        ...planFacts("2026-12").account(brokerage, "otherAsset").build().accounts,
      ],
    };
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2026-12")).get(groceries)).toEqual({
      amount: -100_000,
      count: 1,
      firstDate: "2026-12-20",
    });
  });

  it("leaves out a schedule in a closed account, and keeps one on a hidden category (Lab L-100)", () => {
    const closed = "0195c5a0-0000-7000-8000-000000000002";
    const built = base();
    const facts = {
      ...withSchedules([
        groceryRun("2026-12-20"),
        {
          ...groceryRun("2026-12-22", "monthly"),
          id: `${closed.slice(0, -2)}41`,
          accountId: closed,
        },
        { ...groceryRun("2026-12-21", "monthly"), id: `${closed.slice(0, -2)}42`, categoryId: fun },
      ]),
      accounts: [
        ...built.accounts,
        ...planFacts("2026-12")
          .account(closed, "checking")
          .build()
          .accounts.map((a) => ({ ...a, closed: true })),
      ],
      categories: built.categories.map((c) => (c.id === fun ? { ...c, hidden: true } : c)),
    };
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2026-12"))).toEqual(
      new Map([
        [groceries, { amount: -80_000, count: 1, firstDate: "2026-12-20" }],
        [fun, { amount: -80_000, count: 1, firstDate: "2026-12-21" }],
      ]),
    );
  });

  it("leaves out a schedule with no category, such as a transfer between budget accounts", () => {
    const facts = withSchedules([schedule("monthly", "2026-12-20")]);
    expect(upcoming(facts, isoDate("2026-12-14"), yearMonth("2026-12"))).toEqual(new Map());
  });
});

describe("occurrences due to be entered (T020, FR-006, research R6)", () => {
  const open = "0195c5a0-0000-7000-8000-000000000001";
  const closed = "0195c5a0-0000-7000-8000-000000000002";
  const facts = (...rows: RowOf<"ScheduledTransaction">[]) => {
    const built = planFacts("2025-01")
      .account(open, "checking")
      .account(closed, "checking")
      .build();
    return {
      ...built,
      accounts: built.accounts.map((a) => (a.id === closed ? { ...a, closed: true } : a)),
      scheduledTransactions: rows,
    };
  };
  const on = (id: number, frequency: Frequency, next: string, accountId = open) => ({
    ...schedule(frequency, next),
    id: `0195c5a0-0000-7000-8000-0000000001${String(id).padStart(2, "0")}`,
    accountId,
  });

  it("lists every occurrence on or before today, oldest first, none after (US2-AS4)", () => {
    const weekly = on(1, "weekly", "2026-11-30");
    const once = on(2, "never", "2026-12-03");
    const later = on(3, "monthly", "2026-12-15");
    expect(dueOccurrences(facts(weekly, once, later), isoDate("2026-12-14"))).toEqual([
      { scheduledTransactionId: weekly.id, date: "2026-11-30", skip: false },
      { scheduledTransactionId: once.id, date: "2026-12-03", skip: false },
      { scheduledTransactionId: weekly.id, date: "2026-12-07", skip: false },
      { scheduledTransactionId: weekly.id, date: "2026-12-14", skip: false },
    ]);
  });

  it("marks an occurrence more than 12 months before today as a skip (FR-006)", () => {
    const yearly = on(1, "yearly", "2025-11-14");
    expect(dueOccurrences(facts(yearly), isoDate("2026-12-14"))).toEqual([
      { scheduledTransactionId: yearly.id, date: "2025-11-14", skip: true },
      { scheduledTransactionId: yearly.id, date: "2026-11-14", skip: false },
    ]);
    // YNAB counts whole months: 12 of them and 29 days are still 12 (client `fireAllPending`).
    expect(dueOccurrences(facts(on(1, "never", "2025-11-15")), isoDate("2026-12-14"))).toEqual([
      { scheduledTransactionId: yearly.id, date: "2025-11-15", skip: false },
    ]);
  });

  it("lists nothing for a schedule in a closed account (FR-006)", () => {
    expect(
      dueOccurrences(facts(on(1, "monthly", "2026-12-01", closed)), isoDate("2026-12-14")),
    ).toEqual([]);
  });
});
