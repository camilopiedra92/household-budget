import { add, sub, sum, type Money } from "../money/money.ts";
import { rational, roundHalfUpToStep } from "../money/rounding.ts";

/**
 * The parts of a split once its difference from the total is shared out: each gains its share of
 * the parts' sum, or an equal share when all are 0, rounded to the currency's step with a tie
 * towards the greater amount, and the first takes what is left, even from 0 (feature 004, FR-021,
 * research R10; register YR-96, Lab L-144;
 * https://support.ynab.com/en_us/split-transactions-a-guide-SJLEKwY0q). Parts that sum to 0
 * without all being 0 give no proportion: the first takes it all. Exact, so a tie YNAB's float misses
 * by a hair can fall one step apart from it: kept ours (YR-96).
 */
export function distributeSplit(
  total: Money,
  parts: readonly Money[],
  step: number,
): readonly Money[] {
  const before = sum(parts, "split parts");
  const difference = BigInt(sub(total, before, "split difference"));
  const equal = parts.every((part) => part === 0);
  const shared = parts.map((part) => {
    if (!equal && before === 0) return part;
    const share = equal
      ? rational(difference, BigInt(parts.length))
      : rational(difference * BigInt(part), BigInt(before));
    return add(part, roundHalfUpToStep(share, step), "split part");
  });
  const left = sub(total, sum(shared, "split parts"), "split remainder");
  return shared.map((part, i) => (i === 0 ? add(part, left, "split part") : part));
}
