import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import type { RowOf } from "../ontology/objects.ts";
import { isoDate, yearMonth, type IsoDate } from "../time/time.ts";
import { neededBy } from "./neededBy.ts";

const target = (fields: Partial<RowOf<"Target">>): RowOf<"Target"> => ({
  categoryId: "c",
  planId: "plan",
  kind: "neededForSpending",
  cadence: 1,
  cadenceFrequency: 1,
  day: null,
  dueDate: null,
  wholeAmount: false,
  createdOn: isoDate("2026-01-01"),
  amount: money(100_000),
  ...fields,
});
const december = yearMonth("2026-12");
const first = isoDate("2026-12-01");
const due = (date: string): IsoDate => isoDate(date);

// Client `calculateCurrentGoalPeriod`'s `goalFinishDate` (`wrapper.pretty.js:140275`), the
// date auto-assign's underfunded order sorts by (research R7, YR-45).
describe("the date a target needs its money by (T027, client goalFinishDate)", () => {
  it.each([
    ["monthly savings: the month's end", { kind: "monthlySavings" as const, day: 5 }, "2026-12-31"],
    [
      "a debt payment: its day",
      { kind: "debtPayment" as const, cadence: 0, day: 15 },
      "2026-12-15",
    ],
    [
      "a debt payment without a day: the month's end",
      { kind: "debtPayment" as const, cadence: 0 },
      "2026-12-31",
    ],
    ["monthly: its day", { day: 13 }, "2026-12-13"],
    ["monthly on the 31st: the month's end", { day: 31 }, "2026-12-31"],
    [
      "an undated balance: the month's first day",
      { kind: "targetBalance" as const, cadence: 0 },
      "2026-12-01",
    ],
    [
      "a dated balance: its date",
      { kind: "targetBalanceByDate" as const, cadence: 0, dueDate: due("2027-03-31") },
      "2027-03-31",
    ],
    [
      "yearly, its date passed: rolled to the next year",
      { cadence: 13, dueDate: due("2026-06-30") },
      "2027-06-30",
    ],
    ["weekly on Mondays: the first Monday", { cadence: 2, day: 1 }, "2026-12-07"],
    ["weekly without a day: the first Saturday", { cadence: 2 }, "2026-12-05"],
    [
      "every 2 weeks from Monday 2 November: the 14th",
      { cadence: 2, cadenceFrequency: 2, dueDate: due("2026-11-02") },
      "2026-12-14",
    ],
  ])("%s", (_, fields, expected) => {
    expect(neededBy(target(fields), december, first)).toBe(expected);
  });

  it("counts a weekly target's weeks from the day given, never past the month's end", () => {
    const mondays = target({ cadence: 2, day: 1 });
    expect(neededBy(mondays, december, isoDate("2026-12-12"))).toBe("2026-12-14");
    expect(neededBy(mondays, december, isoDate("2026-12-29"))).toBe("2026-12-31");
  });
});
