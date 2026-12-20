import { addR, rational, roundHalfUpDays, type Rational } from "../money/rounding.ts";
import { creditAccountTypes, isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import { addMonths, daysBetween, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { byId } from "./entryOrder.ts";

/** YNAB averages the last ten ages, and shows none until more than ten (analysis doc 03 §9). */
const WINDOW = 10;

/**
 * Each month's Age of Money, in days, or null where YNAB shows none (FR-017, research R8;
 * [Age of Money](https://support.ynab.com/en_us/age-of-money-H1ZS84W1s); analysis doc 03 §9,
 * level A, 11 of 11 months against YNAB; register YR-22). Income is a Ready to Assign inflow to
 * a budget cash account; every outflow from those accounts, transfers and card payments
 * included, spends the oldest income first. Its age is the days that money waited, weighted
 * by amount; an outflow that finds no income left has none. A month's figure is the mean of
 * the last ten ages up to its end, rounded half up to a whole day.
 *
 * Conflict: the support article leaves transfers out; the level-A rule, which matched YNAB's
 * own figures, counts them until the real plans' `age_of_money` settles it (T043).
 */
export function ageOfMoney(facts: PlanFacts): ReadonlyMap<YearMonth, number | null> {
  const cash = new Set(
    facts.accounts
      .filter((a) => isOnBudget(a.type) && !creditAccountTypes.includes(a.type))
      .map((a) => a.id),
  );
  const readyToAssign = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  // A day's entries in entry order (decision 0005), so an outflow entered before the day's
  // income finds none of it.
  const entries = facts.transactions
    .filter((t) => cash.has(t.accountId))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byId(a.id, b.id)));

  const pool: { readonly date: IsoDate; left: bigint }[] = [];
  let oldest = 0;
  const ages: Rational[] = [];
  const result = new Map<YearMonth, number | null>();
  let next = 0;
  for (let month = facts.plan.firstMonth; month <= facts.plan.lastMonth;) {
    for (; next < entries.length; next += 1) {
      const t = entries[next];
      if (t === undefined || monthOf(t.date) > month) break;
      if (t.amount > 0 && t.categoryId === readyToAssign) {
        pool.push({ date: t.date, left: BigInt(t.amount) });
      } else if (t.amount < 0) {
        let need = -BigInt(t.amount);
        let drawn = 0n;
        let dayWeighted = 0n;
        for (let income = pool[oldest]; need > 0n && income !== undefined; income = pool[oldest]) {
          const take = need < income.left ? need : income.left;
          income.left -= take;
          need -= take;
          drawn += take;
          dayWeighted += take * BigInt(daysBetween(income.date, t.date));
          if (income.left === 0n) oldest += 1;
        }
        if (drawn > 0n) ages.push(rational(dayWeighted, drawn));
      }
    }
    if (ages.length > WINDOW) {
      const total = ages.slice(-WINDOW).reduce(addR);
      result.set(month, roundHalfUpDays(total.num, total.den * BigInt(WINDOW)));
    } else {
      result.set(month, null);
    }
    month = addMonths(month, 1);
  }
  return result;
}
