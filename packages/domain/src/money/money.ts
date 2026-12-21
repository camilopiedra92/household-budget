declare const moneyBrand: unique symbol;
/**
 * An amount in milliunits (1 unit = 1000), always a safe integer (constitution I, research
 * R2). Arithmetic goes through the functions below, which re-check the range after every
 * step, so an overflow is never silent.
 */
export type Money = number & { readonly [moneyBrand]: true };

/** An input that is not a safe integer number of milliunits (Action code `amount.unsafe`). */
export class InvalidMoney extends Error {
  override readonly name = "InvalidMoney";
}

/** A derived figure that left the safe integer range; the message names what overflowed. */
export class MoneyOverflow extends Error {
  override readonly name = "MoneyOverflow";
}

export const ZERO = 0 as Money;

export function money(value: number): Money {
  if (!Number.isSafeInteger(value)) {
    throw new InvalidMoney(`${String(value)} is not a safe integer number of milliunits`);
  }
  return value as Money;
}

function checked(value: number, context: string): Money {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyOverflow(`${context}: result outside ±(2^53−1) milliunits`);
  }
  return value as Money;
}

export function add(a: Money, b: Money, context = "money"): Money {
  return checked(a + b, context);
}

export function sub(a: Money, b: Money, context = "money"): Money {
  return checked(a - b, context);
}

/** What is left of `a` past whole multiples of a positive `b`, with `a`'s sign. */
export function remainder(a: Money, b: Money): Money {
  if (b <= 0) throw new RangeError(`remainder needs a positive divisor, got ${String(b)}`);
  const value = a % b;
  return (value === 0 ? 0 : value) as Money;
}

/** How many whole multiples of a positive `b` fit in `a`, rounded down (a weekly target's weeks held). */
export function wholeMultiples(a: Money, b: Money): number {
  if (b <= 0) throw new RangeError(`wholeMultiples needs a positive divisor, got ${String(b)}`);
  return Math.floor(a / b);
}

export function neg(a: Money): Money {
  // Negating a safe integer is always safe: the range is symmetric.
  const value: number = a;
  return (value === 0 ? 0 : -value) as Money;
}

export function sum(values: Iterable<Money>, context = "money"): Money {
  let total = ZERO;
  for (const value of values) total = add(total, value, context);
  return total;
}
