import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import type { RowOf } from "../ontology/objects.ts";
import { isoDate } from "../time/time.ts";
import { nextDate, occurrences } from "./schedules.ts";

type Frequency = RowOf<"ScheduledTransaction">["frequency"];

/** A synthetic schedule whose anchor is its next date unless one is given (constitution VII). */
const schedule = (frequency: Frequency, first: string, next = first) => ({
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
