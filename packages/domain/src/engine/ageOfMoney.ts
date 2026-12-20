import { monthRange } from "./monthFigures.ts";
import { sub, sum, type Money } from "../money/money.ts";
import { addR, rational, roundHalfUpDays, type Rational } from "../money/rounding.ts";
import { creditAccountTypes, isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import { daysBetween, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { byId } from "./entryOrder.ts";

/** YNAB averages the last ten ages, and shows none until more than ten (analysis doc 03 §9). */
const WINDOW = 10;

/**
 * Each month's Age of Money, in days, or null where YNAB shows none (FR-017, research R8;
 * [Age of Money](https://support.ynab.com/en_us/age-of-money-H1ZS84W1s); analysis doc 03 §9,
 * level A; register YR-22). Income is every inflow to a budget cash account but a transfer from
 * another; every outflow from those accounts but a transfer to another, card payments included,
 * spends the oldest income first; a day's entries go by amount, largest first, so its income
 * comes before its outflows and its smallest outflow first. Its age is the days that
 * money waited, weighted by amount; an outflow that finds no income left has none. A month's
 * figure is the mean of the last ten ages up to its end, rounded half up to a whole day.
 *
 * The real plans' `age_of_money` decided what the analysis's plan could not, which held only
 * Ready to Assign income and no transfer between cash accounts (T043, 2026-12-20): 48 of 56
 * and 13 of 13 months agree, where the analysis's rule (Ready to Assign income, transfers
 * spent, a day in entry order) gave 2 and 2; the analysis's 10 compared months still agree.
 * The archived plan's other 8 are no function of its entries (research R8).
 */
export function ageOfMoney(
  facts: PlanFacts,
  today: IsoDate,
): ReadonlyMap<YearMonth, number | null> {
  const cash = new Set(
    facts.accounts
      .filter((a) => isOnBudget(a.type) && !creditAccountTypes.includes(a.type))
      .map((a) => a.id),
  );
  // A split's parts that move money to another cash account, by split (FR-017).
  const movedBySplit = new Map<string, Money[]>();
  for (const part of facts.subtransactions) {
    if (part.transferAccountId === null || !cash.has(part.transferAccountId)) continue;
    movedBySplit.set(part.transactionId, [
      ...(movedBySplit.get(part.transactionId) ?? []),
      part.amount,
    ]);
  }
  // Money moved between two cash accounts neither earns nor spends: a plain transfer is left
  // out, and a split counts whole but for such parts (feature 002 review).
  const entries = facts.transactions
    .filter(
      (t) =>
        cash.has(t.accountId) && (t.transferAccountId === null || !cash.has(t.transferAccountId)),
    )
    .map((t) => {
      const moved = movedBySplit.get(t.id);
      return moved === undefined
        ? t
        : { ...t, amount: sub(t.amount, sum(moved, "age of money"), "age of money") };
    })
    .sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        // A day's entries largest amount first: its income, then its outflows smallest first;
        // equal amounts in entry order (decision 0005).
        (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0) ||
        byId(a.id, b.id),
    );

  const pool: { readonly date: IsoDate; left: bigint }[] = [];
  let oldest = 0;
  const ages: Rational[] = [];
  const result = new Map<YearMonth, number | null>();
  let next = 0;
  // Every month the plan shows, as every other figure (YR-36).
  for (const month of monthRange(facts, today)) {
    for (; next < entries.length; next += 1) {
      const t = entries[next];
      if (t === undefined || monthOf(t.date) > month) break;
      if (t.amount > 0) {
        pool.push({ date: t.date, left: BigInt(t.amount) });
      } else {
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
  }
  return result;
}
