import { describe, expect, it } from "vitest";
import { addMonths, InvalidDate, isoDate, monthOf, monthsBetween, yearMonth } from "./time.ts";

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
