import type { Money } from "./money.ts";
import { rational, type Rational } from "./rounding.ts";

/**
 * Money held in deposits and spent oldest first, each spending aged by the amount-weighted
 * mean of what its deposits' ages were (Age of Money, research R8). Exact: amounts are summed
 * as integers and the mean is a fraction, so no rounding happens here.
 */
export class OldestFirst<At> {
  private readonly deposits: { readonly at: At; left: bigint }[] = [];
  private oldest = 0;

  /** Adds an inflow; a non-positive amount adds nothing. */
  deposit(at: At, amount: Money): void {
    if (amount > 0) this.deposits.push({ at, left: BigInt(amount) });
  }

  /**
   * Spends `amount` from the oldest deposits on, and returns the amount-weighted mean of
   * `ageOf` over the money it found, or null when it found none.
   */
  spend(amount: Money, ageOf: (at: At) => number): Rational | null {
    let need = BigInt(amount);
    let drawn = 0n;
    let weighted = 0n;
    for (
      let deposit = this.deposits[this.oldest];
      need > 0n && deposit !== undefined;
      deposit = this.deposits[this.oldest]
    ) {
      const take = need < deposit.left ? need : deposit.left;
      deposit.left -= take;
      need -= take;
      drawn += take;
      weighted += take * BigInt(ageOf(deposit.at));
      if (deposit.left === 0n) this.oldest += 1;
    }
    return drawn > 0n ? rational(weighted, drawn) : null;
  }
}
