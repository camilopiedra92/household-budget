import { add, ZERO, type Money } from "../money/money.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import { addMonths, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { categoryFlows } from "./activity.ts";

/**
 * The budgeting engine's month figures (research R8). Pure: every input is a fact or `today`.
 * Each rule cites its source: a YNAB support article, or its docs/ynab-reference.md row.
 */

export interface CategoryMonth {
  readonly assigned: Money;
  readonly activity: Money;
  readonly available: Money;
}

export interface MonthResult {
  readonly month: YearMonth;
  readonly categories: ReadonlyMap<string, CategoryMonth>;
}

export interface Figures {
  readonly months: readonly MonthResult[];
}

const later = (a: YearMonth, b: YearMonth): YearMonth => (a > b ? a : b);
const earlier = (a: YearMonth, b: YearMonth): YearMonth => (a < b ? a : b);

/**
 * Range (research R8): from the earliest of the plan's first month, first transaction and
 * first assignment, to the later of the month after today's (YNAB keeps one extra month;
 * the independent analysis, docs/03 §12, unverified) and the last month with a non-zero
 * assignment.
 */
export function monthRange(facts: PlanFacts, today: IsoDate): YearMonth[] {
  let first = facts.plan.firstMonth;
  let last = addMonths(monthOf(today), 1);
  for (const t of facts.transactions) first = earlier(first, monthOf(t.date));
  for (const a of facts.assignments) {
    first = earlier(first, a.month);
    if (a.amount !== 0) last = later(last, a.month);
  }
  const months: YearMonth[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) months.push(m);
  return months;
}

const key = (month: YearMonth, category: string): string => `${month}|${category}`;

export function monthFigures(facts: PlanFacts, today: IsoDate): Figures {
  const months = monthRange(facts, today);
  const assigned = new Map<string, Money>();
  for (const a of facts.assignments) assigned.set(key(a.month, a.categoryId), a.amount);

  const activity = new Map<string, Money>();
  for (const flow of categoryFlows(facts)) {
    const k = key(monthOf(flow.date), flow.categoryId);
    activity.set(k, add(activity.get(k) ?? ZERO, flow.amount, `category ${flow.categoryId}`));
  }

  // The Ready to Assign inflow category holds no available amount: its amounts feed Ready to
  // Assign (FR-009, research R8 H1).
  const cells = facts.categories.filter((c) => c.kind !== "readyToAssignInflow");
  const previous = new Map<string, Money>();
  const results: MonthResult[] = [];
  for (const month of months) {
    const categories = new Map<string, CategoryMonth>();
    for (const category of cells) {
      // H1 rollover: only a positive balance carries; overspending resets to zero
      // (https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi; YR-1).
      const before = previous.get(category.id) ?? ZERO;
      const carry = before > 0 ? before : ZERO;
      const monthAssigned = assigned.get(key(month, category.id)) ?? ZERO;
      const monthActivity = activity.get(key(month, category.id)) ?? ZERO;
      const available = add(
        add(carry, monthAssigned, `category ${category.id}`),
        monthActivity,
        `category ${category.id}`,
      );
      categories.set(category.id, { assigned: monthAssigned, activity: monthActivity, available });
      previous.set(category.id, available);
    }
    results.push({ month, categories });
  }
  return { months: results };
}
