import type { ActionError } from "../actions/errors.ts";
import { addMonths, monthOf, yearMonth, type IsoDate, type YearMonth } from "../time/time.ts";

/** The report ranges YNAB's Reflect offers (FR-010; Lab L-121, observed 2026-12-21). */
export type RangePreset =
  "thisMonth" | "last3" | "last6" | "last12" | "yearToDate" | "lastYear" | "allDates";
export type RangeChoice =
  { readonly preset: RangePreset } | { readonly from: YearMonth; readonly to: YearMonth };
export interface MonthRange {
  readonly from: YearMonth;
  readonly to: YearMonth;
}

/**
 * The months a report covers, both ends included. Rolling presets end at the current month; the
 * previous year is its calendar year. No range starts before the plan's first month: one that does
 * starts there, and one wholly before it is that month alone (FR-010; Lab L-121, observed
 * 2026-12-21: "Last Year" in a plan begun in October 2026 showed October 2026 alone).
 */
export function resolveRange(
  choice: RangeChoice,
  firstMonth: YearMonth,
  today: IsoDate,
): MonthRange | ActionError {
  const current = monthOf(today);
  const year = current.slice(0, 4);
  const asked = "preset" in choice ? presetRange(choice.preset, current, year, firstMonth) : choice;
  if (asked.to < asked.from) {
    return { code: "range.invalid", message: "a range that ends before it starts" };
  }
  if (asked.to < firstMonth) return { from: firstMonth, to: firstMonth };
  return { from: asked.from < firstMonth ? firstMonth : asked.from, to: asked.to };
}

function presetRange(
  preset: RangePreset,
  current: YearMonth,
  year: string,
  firstMonth: YearMonth,
): MonthRange {
  switch (preset) {
    case "thisMonth":
      return { from: current, to: current };
    case "last3":
      return { from: addMonths(current, -2), to: current };
    case "last6":
      return { from: addMonths(current, -5), to: current };
    case "last12":
      return { from: addMonths(current, -11), to: current };
    case "yearToDate":
      return { from: yearMonth(`${year}-01`), to: current };
    case "lastYear": {
      const previous = String(Number(year) - 1).padStart(4, "0");
      return { from: yearMonth(`${previous}-01`), to: yearMonth(`${previous}-12`) };
    }
    case "allDates":
      return { from: firstMonth, to: current };
  }
}
