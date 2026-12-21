import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  utcTimestamp,
  lastDayOf,
  addMonths,
  addMonthsToDate,
  daysBetween,
  InvalidDate,
  isoDate,
  monthOf,
  monthsBetween,
  weekdayCount,
  weekdayOf,
  yearMonth,
} from "./time.ts";

describe("IsoDate and YearMonth (research R3)", () => {
  it("adds months across a year boundary", () => {
    expect(addMonths(yearMonth("2026-12"), 1)).toBe("2027-01");
    expect(addMonths(yearMonth("2027-01"), -1)).toBe("2026-12");
    expect(addMonths(yearMonth("2026-03"), 25)).toBe("2028-04");
  });

  it("takes the month of a date", () => {
    expect(monthOf(isoDate("2026-02-28"))).toBe("2026-02");
  });

  it("rejects dates that do not exist, leap years respected", () => {
    expect(() => isoDate("2026-02-30")).toThrow(InvalidDate);
    expect(() => isoDate("2026-02-29")).toThrow(InvalidDate);
    expect(isoDate("2028-02-29")).toBe("2028-02-29");
    expect(() => isoDate("2100-02-29")).toThrow(InvalidDate);
    expect(isoDate("2000-02-29")).toBe("2000-02-29");
    expect(() => isoDate("2026-13-01")).toThrow(InvalidDate);
    expect(() => isoDate("26-1-1")).toThrow(InvalidDate);
    expect(() => yearMonth("2026-00")).toThrow(InvalidDate);
  });

  it("orders dates and months lexicographically", () => {
    expect(isoDate("2026-09-30") < isoDate("2026-10-01")).toBe(true);
    expect(yearMonth("2026-09") < yearMonth("2026-10")).toBe(true);
  });

  it("counts the months between two months", () => {
    expect(monthsBetween(yearMonth("2026-03"), yearMonth("2027-01"))).toBe(10);
    expect(monthsBetween(yearMonth("2027-01"), yearMonth("2026-03"))).toBe(-10);
  });
});

describe("date helpers for schedules and targets (feature 002, research R3 and R5)", () => {
  it("adds months to a date, the day clamped to the month's end", () => {
    expect(addMonthsToDate(isoDate("2027-01-31"), 1)).toBe("2027-02-28");
    expect(addMonthsToDate(isoDate("2028-01-31"), 1)).toBe("2028-02-29");
    expect(addMonthsToDate(isoDate("2027-01-31"), 2)).toBe("2027-03-31");
    expect(addMonthsToDate(isoDate("2027-03-31"), -1)).toBe("2027-02-28");
    expect(addMonthsToDate(isoDate("2026-12-15"), 1)).toBe("2027-01-15");
  });

  it("counts a weekday's days in a month (0 = Sunday … 6 = Saturday)", () => {
    // December 2026 starts on a Tuesday: five Tuesdays, Wednesdays and Thursdays, four Mondays.
    expect(weekdayCount(yearMonth("2026-12"), 1)).toBe(4);
    expect(weekdayCount(yearMonth("2026-12"), 2)).toBe(5);
    expect(weekdayCount(yearMonth("2026-12"), 4)).toBe(5);
    expect(weekdayCount(yearMonth("2026-12"), 5)).toBe(4);
    // February 2027 has 28 days: four of every weekday.
    for (let day = 0; day < 7; day += 1) expect(weekdayCount(yearMonth("2027-02"), day)).toBe(4);
    // March 2027 starts on a Monday: five Mondays.
    expect(weekdayCount(yearMonth("2027-03"), 1)).toBe(5);
    expect(() => weekdayCount(yearMonth("2027-03"), 7)).toThrow(RangeError);
  });

  it("names a date's weekday, 0 = Sunday … 6 = Saturday", () => {
    expect(weekdayOf(isoDate("2026-12-01"))).toBe(2);
    expect(weekdayOf(isoDate("2026-12-13"))).toBe(0);
    expect(weekdayOf(isoDate("2027-03-01"))).toBe(1);
    expect(weekdayOf(isoDate("1969-12-31"))).toBe(3);
  });

  it("counts the days from one date to another, negative when it is earlier", () => {
    expect(daysBetween(isoDate("2026-12-14"), isoDate("2027-01-04"))).toBe(21);
    expect(daysBetween(isoDate("2027-03-01"), isoDate("2027-02-01"))).toBe(-28);
    expect(daysBetween(isoDate("2026-12-14"), isoDate("2026-12-14"))).toBe(0);
  });

  it("gives every weekday four or five days, summing to the month's length", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1900 * 12, max: 2200 * 12 }), (index) => {
        const month = yearMonth(
          `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}`,
        );
        const counts = [0, 1, 2, 3, 4, 5, 6].map((day) => weekdayCount(month, day));
        const length = counts.reduce((a, b) => a + b, 0);
        expect(counts.every((c) => c === 4 || c === 5)).toBe(true);
        expect(length >= 28 && length <= 31).toBe(true);
      }),
    );
  });

  it("gives a month's last day, leap years included", () => {
    expect(lastDayOf(yearMonth("2026-12"))).toBe("2026-12-31");
    expect(lastDayOf(yearMonth("2027-02"))).toBe("2027-02-28");
    expect(lastDayOf(yearMonth("2028-02"))).toBe("2028-02-29");
    expect(lastDayOf(yearMonth("2100-02"))).toBe("2100-02-28");
    expect(lastDayOf(yearMonth("2027-04"))).toBe("2027-04-30");
  });

  it("counts a weekday from a day of the month on, that day included (Lab L-91)", () => {
    // December 2026: Mondays 7, 14, 21, 28; the 12th is a Saturday.
    expect(weekdayCount(yearMonth("2026-12"), 1, 12)).toBe(3);
    expect(weekdayCount(yearMonth("2026-12"), 1, 14)).toBe(3);
    expect(weekdayCount(yearMonth("2026-12"), 1, 15)).toBe(2);
    expect(weekdayCount(yearMonth("2026-12"), 1, 29)).toBe(0);
    expect(weekdayCount(yearMonth("2026-12"), 1, 1)).toBe(4);
  });
});

describe("utcTimestamp (T043 F1)", () => {
  it("writes any ISO 8601 time with an offset as UTC with milliseconds and Z", () => {
    expect(utcTimestamp("2026-12-12T15:00:00Z")).toBe("2026-12-12T15:00:00.000Z");
    expect(utcTimestamp("2026-12-12T15:00Z")).toBe("2026-12-12T15:00:00.000Z");
    expect(utcTimestamp("2026-12-12T10:00:00.000-05:00")).toBe("2026-12-12T15:00:00.000Z");
    expect(utcTimestamp("2026-12-31T22:30:00.5-05:00")).toBe("2027-01-01T03:30:00.500Z");
    expect(utcTimestamp("2024-03-01T04:15:00.123456+05:30")).toBe("2024-02-29T22:45:00.123Z");
    expect(utcTimestamp("2026-12-12T15:00:00.000Z")).toBe("2026-12-12T15:00:00.000Z");
  });

  it("agrees with the platform's own reading of the same instant", () => {
    const instant = fc
      .integer({ min: -2_000_000_000_000, max: 4_000_000_000_000 })
      .map((ms) => new Date(ms).toISOString());
    const offset = fc.integer({ min: -14 * 60, max: 14 * 60 }).filter((m) => m % 15 === 0);
    fc.assert(
      fc.property(instant, offset, (iso, minutes) => {
        // The same instant written in another zone, as a client may send it.
        const shifted = new Date(Date.parse(iso) + minutes * 60_000).toISOString().slice(0, 23);
        const sign = minutes < 0 ? "-" : "+";
        const abs = Math.abs(minutes);
        const zone = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
        expect(utcTimestamp(shifted + zone)).toBe(iso);
      }),
    );
  });
});
