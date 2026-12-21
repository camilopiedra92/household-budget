import { add, ZERO, type Money } from "../money/money.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { addMonths, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { amountIn, targetFigures, WEEKLY } from "./targets.ts";

/** YNAB's "Cost to Be Me" (contracts/functions.md, FR-011, research R4). */
export interface CostToBeMe {
  /** Always the current calendar month. */
  readonly month: YearMonth;
  /** The month's total of targets. */
  readonly total: Money;
  /** Next month's total, given only when it is higher than this month's. */
  readonly nextMonth: { readonly month: YearMonth; readonly total: Money } | null;
  /** The household's expected income for the month, if recorded; never in Ready to Assign. */
  readonly expectedIncome: Money | null;
}

/**
 * A monthly spending target with no date counts its full amount (R4's monthly "refill up to";
 * a "set aside another" needs its full amount anyway).
 */
function isMonthlyUndated(target: RowOf<"Target">): boolean {
  return (
    target.kind === "neededForSpending" &&
    target.cadence === 1 &&
    target.cadenceFrequency === 1 &&
    target.dueDate === null
  );
}

/**
 * A month's total of targets as YNAB's client computes Cost to Be Me (R4, register YR-43 and
 * YR-52; the support article gives no formula; Lab L-87 and L-90 agree on what counts): snoozes
 * ignored, hidden categories and targets not yet valid left out, a hidden group's visible
 * categories counted (Lab L-105); a monthly refill counts its full amount, a weekly target its
 * amount per weekday, any other its need this month.
 */
function totalOf(facts: PlanFacts, today: IsoDate, month: YearMonth): Money {
  // A deleted category's target has no figures, so the figures already leave it out.
  const visible = new Set(facts.categories.filter((c) => !c.hidden).map((c) => c.id));
  const figures = targetFigures(facts, today, month);
  let total = ZERO;
  for (const target of facts.targets) {
    // targetFigures omits a target before its creation month (US1-AS9).
    const figure = figures.get(target.categoryId);
    if (figure === undefined || !visible.has(target.categoryId)) continue;
    const counts =
      isMonthlyUndated(target) || target.cadence === WEEKLY
        ? amountIn(target, month)
        : figure.needThisMonth;
    total = add(total, counts, "cost to be me");
  }
  return total;
}

/** This calendar month's Cost to Be Me, next month's when higher, and expected income. */
export function costToBeMe(facts: PlanFacts, today: IsoDate): CostToBeMe {
  const month = monthOf(today);
  const next = addMonths(month, 1);
  const total = totalOf(facts, today, month);
  const nextTotal = totalOf(facts, today, next);
  const income = facts.expectedIncomes.find((e) => e.month === month);
  return {
    month,
    total,
    nextMonth: nextTotal > total ? { month: next, total: nextTotal } : null,
    expectedIncome: income?.amount ?? null,
  };
}
