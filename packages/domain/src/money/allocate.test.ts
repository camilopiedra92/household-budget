import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { allocate, InvalidAllocation } from "./allocate.ts";
import { money, type Money } from "./money.ts";

const m = (n: number): Money => money(n);

// Largest-remainder reference computed entirely in bigint, independent of the implementation.
function reference(total: bigint, weights: bigint[]): bigint[] {
  const sign = total < 0n ? -1n : 1n;
  const t = total * sign;
  const w = weights.reduce((a, b) => a + b, 0n);
  const floors = weights.map((x) => (t * x) / w);
  const rems = weights.map((x, i) => ({ i, r: (t * x) % w }));
  let left = t - floors.reduce((a, b) => a + b, 0n);
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rems) {
    if (left === 0n) break;
    floors[i] = (floors[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return floors.map((x) => x * sign);
}

describe("allocate (research R2)", () => {
  it("always sums exactly to the total", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -(10 ** 13), max: 10 ** 13 }),
        fc.array(fc.integer({ min: 0, max: 10 ** 13 }), { minLength: 1, maxLength: 8 }),
        (total, weights) => {
          fc.pre(weights.some((w) => w > 0));
          const parts = allocate(m(total), weights.map(m));
          expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
        },
      ),
    );
  });

  it("matches the bigint largest-remainder share at 10^13 (products near 10^26)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 ** 13 }),
        fc.array(fc.integer({ min: 0, max: 10 ** 13 }), { minLength: 1, maxLength: 6 }),
        (total, weights) => {
          fc.pre(weights.some((w) => w > 0));
          const expected = reference(BigInt(total), weights.map(BigInt)).map(Number);
          expect(allocate(m(total), weights.map(m))).toEqual(expected);
        },
      ),
    );
  });

  it("breaks ties by index: the earlier part takes the extra milliunit", () => {
    expect(allocate(m(10), [m(1), m(1), m(1)])).toEqual([4, 3, 3]);
  });

  it("allocates a negative total with the same guarantee", () => {
    expect(allocate(m(-10), [m(1), m(1), m(1)])).toEqual([-4, -3, -3]);
  });

  it("allocates zero over all-zero weights, and refuses a non-zero total over them", () => {
    expect(allocate(m(0), [m(0), m(0)])).toEqual([0, 0]);
    expect(() => allocate(m(5), [m(0), m(0)])).toThrow(InvalidAllocation);
  });

  it("refuses a negative weight", () => {
    expect(() => allocate(m(5), [m(1), m(-1)])).toThrow(InvalidAllocation);
  });
});
