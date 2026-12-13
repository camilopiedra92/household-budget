import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { money, MoneyOverflow } from "./money.ts";
import {
  addR,
  ceilRationalToStep,
  ceilToStep,
  divR,
  floorPercent,
  ceilMonths,
  mulR,
  powR,
  rational,
  roundHalfAwayToStep,
  roundHalfUpDays,
  roundHalfUpToStep,
  subR,
  type Rational,
} from "./rounding.ts";

const steps = fc.constantFrom(1, 10, 100, 1000);

describe("ceilToStep (research R3)", () => {
  it("is the least multiple of the step at or above the exact quotient, for any sign", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(10 ** 13), max: 10 ** 13 }),
        fc.integer({ min: 1, max: 600 }),
        steps,
        (numerator, denominator, step) => {
          const result = ceilToStep(money(numerator), denominator, step);
          expect(result % step === 0).toBe(true);
          // result ≥ n/d and result − step < n/d, compared exactly in bigint
          expect(BigInt(result) * BigInt(denominator) >= BigInt(numerator)).toBe(true);
          expect((BigInt(result) - BigInt(step)) * BigInt(denominator) < BigInt(numerator)).toBe(
            true,
          );
        },
      ),
    );
  });

  it("needs 50,000 a month for 600,000 over 12 months, and rounds 100,000 / 3 up to the step", () => {
    expect(ceilToStep(money(600_000), 12, 1000)).toBe(50_000);
    expect(ceilToStep(money(100_000), 3, 1000)).toBe(34_000);
    expect(ceilToStep(money(-100_000), 3, 1000)).toBe(-33_000);
  });

  it("refuses a denominator that is not a positive integer", () => {
    expect(() => ceilToStep(money(1), 0, 1)).toThrow(RangeError);
  });

  it("throws MoneyOverflow when the result leaves the safe range", () => {
    expect(() => ceilToStep(money(Number.MAX_SAFE_INTEGER), 1, 1000)).toThrow(MoneyOverflow);
  });
});

describe("roundHalfAwayToStep (research R8)", () => {
  it("is within half a step of the exact quotient, ties going away from zero", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(10 ** 13), max: 10 ** 13 }),
        fc.integer({ min: 1, max: 12 }),
        steps,
        (numerator, denominator, step) => {
          const result = roundHalfAwayToStep(money(numerator), denominator, step);
          expect(result % step === 0).toBe(true);
          // |2·(result·d − n)| ≤ step·d, exactly in bigint
          const twice = 2n * (BigInt(result) * BigInt(denominator) - BigInt(numerator));
          const bound = BigInt(step) * BigInt(denominator);
          expect(twice <= bound && twice >= -bound).toBe(true);
          if (twice === bound || twice === -bound) {
            // a tie: the result lies further from zero than the quotient
            expect(Math.abs(result) * denominator > Math.abs(numerator)).toBe(true);
          }
        },
      ),
    );
  });

  it("averages 1,000 and 2,000 to 1,500 at a step of 10, and to 2,000 at a step of 1,000 (a tie)", () => {
    expect(roundHalfAwayToStep(money(3_000), 2, 1000)).toBe(2_000);
    expect(roundHalfAwayToStep(money(-3_000), 2, 1000)).toBe(-2_000);
    expect(roundHalfAwayToStep(money(3_000), 2, 10)).toBe(1_500);
    expect(roundHalfAwayToStep(money(1_000), 3, 1000)).toBe(0);
  });
});

describe("roundHalfUpDays (research R8)", () => {
  it("rounds an exact fraction of days to the nearest day, a tie going up", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 16n }),
        (numerator, denominator) => {
          const days = roundHalfUpDays(numerator, denominator);
          const twice = 2n * (BigInt(days) * denominator - numerator);
          expect(twice > -denominator && twice <= denominator).toBe(true);
        },
      ),
    );
  });

  it("gives 3 for 2.5 days and -2 for -2.5 days", () => {
    expect(roundHalfUpDays(5n, 2n)).toBe(3);
    expect(roundHalfUpDays(-5n, 2n)).toBe(-2);
    expect(roundHalfUpDays(7n, 3n)).toBe(2);
  });

  it("refuses a denominator that is not positive", () => {
    expect(() => roundHalfUpDays(1n, 0n)).toThrow(RangeError);
  });
});

const small = fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n });
const positive = fc.bigInt({ min: 1n, max: 10n ** 9n });
const fraction = fc.tuple(small, positive).map(([n, d]) => rational(n, d));
const nonZero = fraction.filter((r) => r.num !== 0n);
const same = (a: Rational, b: Rational): boolean => a.num * b.den === b.num * a.den;

describe("exact rationals for loan maths (research R9)", () => {
  it("keeps every value in lowest terms with a positive denominator", () => {
    expect(rational(6n, -4n)).toEqual({ num: -3n, den: 2n });
    expect(rational(0n, 7n)).toEqual({ num: 0n, den: 1n });
    expect(() => rational(1n, 0n)).toThrow(RangeError);
  });

  it("adds, subtracts, multiplies and divides as fractions do", () => {
    fc.assert(
      fc.property(fraction, nonZero, (a, b) => {
        expect(same(subR(addR(a, b), b), a)).toBe(true);
        expect(same(divR(mulR(a, b), b), a)).toBe(true);
      }),
    );
  });

  it("raises to a power as repeated multiplication, negative exponents included", () => {
    fc.assert(
      fc.property(nonZero, fc.integer({ min: -6, max: 6 }), (base, exponent) => {
        let expected = rational(1n);
        for (let i = 0; i < Math.abs(exponent); i += 1) expected = mulR(expected, base);
        if (exponent < 0) expected = divR(rational(1n), expected);
        expect(powR(base, exponent)).toEqual(expected);
      }),
    );
  });

  it("rounds half toward +∞ to the step: -2.5 → -2, 2.5 → 3", () => {
    expect(roundHalfUpToStep(rational(-5n, 2n), 1)).toBe(-2);
    expect(roundHalfUpToStep(rational(5n, 2n), 1)).toBe(3);
    fc.assert(
      fc.property(fraction, fc.constantFrom(1, 10, 1000), (value, step) => {
        const result = roundHalfUpToStep(value, step);
        expect(result % step === 0).toBe(true);
        const twice = 2n * (BigInt(result) * value.den - value.num);
        const bound = BigInt(step) * value.den;
        expect(twice > -bound && twice <= bound).toBe(true);
      }),
    );
  });

  it("rounds up to the step: the least step multiple at or above the value", () => {
    expect(ceilRationalToStep(rational(10_001n, 10n), 1000)).toBe(2000);
    fc.assert(
      fc.property(fraction, fc.constantFrom(1, 10, 1000), (value, step) => {
        const result = ceilRationalToStep(value, step);
        expect(result % step === 0).toBe(true);
        expect(BigInt(result) * value.den >= value.num).toBe(true);
        expect((BigInt(result) - BigInt(step)) * value.den < value.num).toBe(true);
      }),
    );
  });

  it("refuses division by zero and throws MoneyOverflow outside the safe range", () => {
    expect(() => divR(rational(1n), rational(0n))).toThrow(RangeError);
    expect(() => roundHalfUpToStep(rational(10n ** 17n), 1)).toThrow(MoneyOverflow);
    expect(() => ceilRationalToStep(rational(-(10n ** 17n)), 1)).toThrow(MoneyOverflow);
  });
});

describe("floorPercent (research R3)", () => {
  it("is the whole percent at or below part / whole, clamped to 0..100", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(2 ** 53) + 1, max: 2 ** 53 - 1 }),
        fc.integer({ min: 1, max: 2 ** 53 - 1 }),
        (part, whole) => {
          const result = floorPercent(money(part), money(whole));
          expect(Number.isInteger(result) && result >= 0 && result <= 100).toBe(true);
          const p = BigInt(part) * 100n;
          const w = BigInt(whole);
          if (result > 0 && result < 100) {
            expect(BigInt(result) * w <= p && p < BigInt(result + 1) * w).toBe(true);
          }
          if (result === 0) expect(p < w).toBe(true);
          if (result === 100) expect(p >= 100n * w).toBe(true);
        },
      ),
    );
  });

  it("floors, and gives 0 on a zero whole", () => {
    expect(floorPercent(money(400_000), money(1_000_000))).toBe(40);
    expect(floorPercent(money(999), money(1000))).toBe(99);
    expect(floorPercent(money(5), money(0))).toBe(0);
  });
});

describe("ceilMonths (research R3)", () => {
  it("is the least whole number of months at or above left / assigned", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 ** 53 - 1 }),
        fc.integer({ min: 1, max: 2 ** 53 - 1 }),
        (left, assigned) => {
          const result = BigInt(ceilMonths(money(left), money(assigned)));
          const l = BigInt(left);
          const a = BigInt(assigned);
          expect(result * a >= l && (result - 1n) * a < l).toBe(true);
        },
      ),
    );
  });

  it("rounds a part month up", () => {
    expect(ceilMonths(money(700_000), money(300_000))).toBe(3);
    expect(ceilMonths(money(600_000), money(300_000))).toBe(2);
  });

  it("refuses an assigned amount that is not positive", () => {
    expect(() => ceilMonths(money(1), money(0))).toThrow(RangeError);
  });
});
