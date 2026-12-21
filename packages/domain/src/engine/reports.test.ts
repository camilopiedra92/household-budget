import { describe, expect, it } from "vitest";
import { isoDate, yearMonth } from "../time/time.ts";
import { resolveRange, type RangeChoice } from "./reports.ts";

const today = isoDate("2026-12-21");
const range = (choice: RangeChoice, first = "2024-05") =>
  resolveRange(choice, yearMonth(first), today);

describe("resolveRange (FR-010, Lab L-121)", () => {
  it("ends each rolling preset at the current month", () => {
    expect(range({ preset: "thisMonth" })).toEqual({ from: "2026-12", to: "2026-12" });
    expect(range({ preset: "last3" })).toEqual({ from: "2026-10", to: "2026-12" });
    expect(range({ preset: "last6" })).toEqual({ from: "2026-07", to: "2026-12" });
    expect(range({ preset: "last12" })).toEqual({ from: "2026-01", to: "2026-12" });
    expect(range({ preset: "yearToDate" })).toEqual({ from: "2026-01", to: "2026-12" });
  });

  it("takes the previous calendar year for lastYear, and the plan's first month on for allDates", () => {
    expect(range({ preset: "lastYear" })).toEqual({ from: "2025-01", to: "2025-12" });
    expect(range({ preset: "allDates" })).toEqual({ from: "2024-05", to: "2026-12" });
  });

  it("starts no range before the plan's first month; one wholly before it is the first month alone", () => {
    expect(range({ preset: "last6" }, "2026-10")).toEqual({ from: "2026-10", to: "2026-12" });
    expect(range({ preset: "lastYear" }, "2026-10")).toEqual({ from: "2026-10", to: "2026-10" });
    expect(range({ from: yearMonth("2023-01"), to: yearMonth("2024-02") })).toEqual({
      from: "2024-05",
      to: "2024-05",
    });
  });

  it("keeps a custom range, and refuses one that ends before it starts (range.invalid)", () => {
    expect(range({ from: yearMonth("2025-03"), to: yearMonth("2025-08") })).toEqual({
      from: "2025-03",
      to: "2025-08",
    });
    expect(range({ from: yearMonth("2025-08"), to: yearMonth("2025-03") })).toMatchObject({
      code: "range.invalid",
    });
  });
});
