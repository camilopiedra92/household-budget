import { MoneyOverflow, type Money } from "./money.ts";

// Named roundings (constitution I). Each works on the exact quotient in bigint, so no float
// ever touches an amount; products of household amounts and month counts stay exact.

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

function toMoney(value: bigint, context: string): Money {
  if (value > MAX || value < -MAX) {
    throw new MoneyOverflow(`${context}: result outside ±(2^53−1) milliunits`);
  }
  return Number(value) as Money;
}

function positiveInteger(value: number, name: string): bigint {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${String(value)}`);
  }
  return BigInt(value);
}

/** ⌈n / d⌉ for d > 0; bigint division truncates toward zero. */
function ceilDiv(n: bigint, d: bigint): bigint {
  return n / d + (n % d > 0n ? 1n : 0n);
}

/**
 * The least multiple of `step` at or above numerator / denominator: what a target needs per
 * month (research R3, the level-A `round_money(…, CEIL, digits)` done without a float).
 */
export function ceilToStep(numerator: Money, denominator: number, step: number): Money {
  const unit = positiveInteger(denominator, "denominator") * positiveInteger(step, "step");
  return toMoney(ceilDiv(BigInt(numerator), unit) * BigInt(step), "ceilToStep");
}

/**
 * numerator / denominator rounded to the nearest multiple of `step`, a tie going away from
 * zero: the mean of a category's assigned or spent amounts (research R8).
 */
export function roundHalfAwayToStep(numerator: Money, denominator: number, step: number): Money {
  const unit = positiveInteger(denominator, "denominator") * positiveInteger(step, "step");
  const n = BigInt(numerator);
  const magnitude = ((n < 0n ? -n : n) * 2n + unit) / (2n * unit);
  return toMoney((n < 0n ? -magnitude : magnitude) * BigInt(step), "roundHalfAwayToStep");
}

/** ⌊part × 100 / whole⌋ clamped to 0..100, 0 when whole is 0: a target's percentage (R3). */
export function floorPercent(part: Money, whole: Money): number {
  if (whole === 0) return 0;
  const percent = floorDiv(BigInt(part) * 100n, BigInt(whole));
  return percent < 0n ? 0 : percent > 100n ? 100 : Number(percent);
}

/** ⌈left / assigned⌉ months for assigned > 0: a balance target's expected completion (R3). */
export function ceilMonths(left: Money, assigned: Money): number {
  if (assigned <= 0) throw new RangeError(`assigned must be positive, got ${String(assigned)}`);
  return Number(ceilDiv(BigInt(left), BigInt(assigned)));
}

/** ⌊n / d⌋ for d > 0. */
function floorDiv(n: bigint, d: bigint): bigint {
  return n / d - (n % d < 0n ? 1n : 0n);
}

/**
 * An exact fraction of days rounded to the nearest whole day, a tie going up (toward +∞):
 * Age of Money, whose amount-weighted ages are computed as exact fractions (research R8).
 */
export function roundHalfUpDays(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new RangeError(`denominator must be positive, got ${String(denominator)}`);
  }
  const days = floorDiv(2n * numerator + denominator, 2n * denominator);
  if (days > MAX || days < -MAX) throw new RangeError("days outside the safe integer range");
  return Number(days);
}

/** An exact fraction, den > 0 and in lowest terms: loan maths without a float (research R9). */
export interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export function rational(num: bigint, den = 1n): Rational {
  if (den === 0n) throw new RangeError("a fraction's denominator must not be zero");
  const sign = den < 0n ? -1n : 1n;
  const divisor = gcd(num, den) || 1n;
  return { num: (sign * num) / divisor, den: (sign * den) / divisor };
}

export function addR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function mulR(a: Rational, b: Rational): Rational {
  return rational(a.num * b.num, a.den * b.den);
}

export function divR(a: Rational, b: Rational): Rational {
  if (b.num === 0n) throw new RangeError("division by zero");
  return rational(a.num * b.den, a.den * b.num);
}

/** base^exponent for an integer exponent; a negative one inverts the base. */
export function powR(base: Rational, exponent: number): Rational {
  if (!Number.isSafeInteger(exponent)) throw new RangeError("the exponent must be an integer");
  const k = BigInt(Math.abs(exponent));
  const raised = rational(base.num ** k, base.den ** k);
  return exponent < 0 ? divR(rational(1n), raised) : raised;
}

/**
 * The value rounded to the nearest multiple of `step`, a tie going toward +∞, as YNAB's
 * client rounds loan interest with `Math.round` (research R9; register YR-47, Lab L-84 and L-103).
 */
export function roundHalfUpToStep(value: Rational, step: number): Money {
  const unit = value.den * positiveInteger(step, "step");
  return toMoney(floorDiv(2n * value.num + unit, 2n * unit) * BigInt(step), "roundHalfUpToStep");
}

/** The least multiple of `step` at or above the value: a loan payment for a payoff date (R9). */
export function ceilRationalToStep(value: Rational, step: number): Money {
  const unit = value.den * positiveInteger(step, "step");
  return toMoney(ceilDiv(value.num, unit) * BigInt(step), "ceilRationalToStep");
}
