import { sum, ZERO, type Money } from "../money/money.ts";
import { roundHalfAwayToStep } from "../money/rounding.ts";
import type { YearMonth } from "../time/time.ts";
import type { CategoryMonth, Figures } from "./monthFigures.ts";

export interface CategoryAverages {
  readonly assignedLastMonth: Money;
  readonly averageAssigned: Money;
  /** The month's activity, YNAB's outflows: negative when money went out. */
  readonly spentLastMonth: Money;
  readonly averageSpent: Money;
  /** A card payment category's payments (minus the transfers into the card); else zero. */
  readonly paidLastMonth: Money;
  readonly averagePaid: Money;
}

/** The support article's cap ("Auto-Assign: a guide"); the analysis's plan was too short to show it. */
const MAX_MONTHS = 12;

/**
 * Each category's averages for a month (FR-016, research R8; analysis doc 03 §8, level A):
 * the window runs from the category's first month with an assignment or activity to the month
 * before this one, at most the last 12, empty months included.
 */
export function categoryAverages(
  figures: Figures,
  month: YearMonth,
  step: number,
): ReadonlyMap<string, CategoryAverages> {
  const before = figures.months.filter((m) => m.month < month);
  const result = new Map<string, CategoryAverages>();
  // Every category gets its figures, zero where it has no history (the plan's first month).
  for (const id of new Set(figures.months.flatMap((m) => [...m.categories.keys()]))) {
    // monthFigures gives every category a row in every month, so a row's index is its month.
    const rows = before.flatMap((m) => m.categories.get(id) ?? []);
    const first = rows.findIndex((r) => r.assigned !== 0 || r.activity !== 0);
    const window = first === -1 ? [] : rows.slice(Math.max(first, rows.length - MAX_MONTHS));
    const last = rows.at(-1);
    // A card payment category averages its payments, and YNAB reports its spent figures as
    // zero (analysis doc 03 §8) but its assigned ones as assigned (Lab L-102, YR-58).
    const payment = last?.payment === true;
    const spent = (r: CategoryMonth) => (payment ? ZERO : r.activity);
    const paid = (r: CategoryMonth) => r.paymentsMade;
    result.set(id, {
      assignedLastMonth: last?.assigned ?? ZERO,
      averageAssigned: mean(window, (r) => r.assigned, step),
      spentLastMonth: last ? spent(last) : ZERO,
      averageSpent: mean(window, spent, step),
      paidLastMonth: last ? paid(last) : ZERO,
      averagePaid: mean(window, paid, step),
    });
  }
  return result;
}

function mean(
  window: readonly CategoryMonth[],
  pick: (row: CategoryMonth) => Money,
  step: number,
): Money {
  if (window.length === 0) return ZERO;
  return roundHalfAwayToStep(sum(window.map(pick), "average"), window.length, step);
}
