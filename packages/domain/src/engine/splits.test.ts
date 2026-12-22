import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MoneyOverflow, type Money } from "../money/money.ts";
import { distributeSplit } from "./splits.ts";

const spread = (total: number, parts: readonly number[], step = 10) =>
  distributeSplit(total as Money, parts as readonly Money[], step);

describe("sharing out a split's difference (feature 004, US7, FR-021; register YR-96, [SPLIT])", () => {
  it.each([
    ["by each part's share (US7-AS1)", -110_000, [-60_000, -40_000], [-66_000, -44_000]],
    ["equally when all are 0 (US7-AS2)", -100_000, [0, 0, 0], [-33_340, -33_330, -33_330]],
    ["leaving a part at 0 beside others (US7-AS3)", -80_000, [-50_000, 0], [-80_000, 0]],
    ["to the first when they sum to 0 (EC)", -5_000, [-10_000, 10_000], [-15_000, 10_000]],
    [
      "the remainder to a first part at 0, for an inflow",
      40_010,
      [0, 10_000, 10_000],
      [-10, 20_010, 20_010],
    ],
    // -10.005 each rounds towards the greater amount, and the first takes the cent left.
    [
      "the remainder to a first part at 0, as Lab L-144 showed",
      -40_010,
      [0, -10_000, -10_000],
      [-10, -20_000, -20_000],
    ],
    ["with mixed signs", -110_000, [-150_000, 50_000], [-165_000, 55_000]],
    ["down as well as up", -50_000, [-60_000, -40_000], [-30_000, -20_000]],
    ["to its only part", -110_000, [-60_000], [-110_000]],
    ["to nothing with no parts", -110_000, [], []],
    ["nothing when nothing is left", -100_000, [-60_000, -40_000], [-60_000, -40_000]],
  ] as const)("%s", (_, total, parts, expected) => {
    expect(spread(total, parts)).toEqual(expected);
  });

  it("rounds to the step of a currency with no decimals", () => {
    expect(spread(-100_000, [0, 0, 0], 1000)).toEqual([-34_000, -33_000, -33_000]);
  });

  // Parts that nearly cancel out give proportions past any amount Money holds: refused, not lost.
  it("refuses shares beyond what Money holds exactly", () => {
    expect(() => spread(-900_719_000, [9_999_985_000, -10_000_000_000, 16_000], 1000)).toThrow(
      MoneyOverflow,
    );
  });

  it("adds up exactly to the total, for up to 100 parts and any step (SC-003)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(1, 10, 1000),
        fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
        fc.array(fc.integer({ min: -10_000_000, max: 10_000_000 }), {
          minLength: 1,
          maxLength: 100,
        }),
        (step, total, parts) => {
          const given = parts.map((p) => p * step);
          // Shares Money can hold: the case above has the others.
          const size = BigInt(given.reduce((sum, p) => sum + Math.abs(p), 0));
          const before = BigInt(Math.abs(given.reduce((sum, p) => sum + p, 0)));
          const wanted = BigInt(Math.abs(total * step));
          fc.pre(before === 0n || wanted * size < before * 2n ** 52n);
          const result = spread(total * step, given, step);
          expect(result).toHaveLength(parts.length);
          expect(result.reduce((sum, p) => sum + BigInt(p), 0n)).toBe(BigInt(total * step));
          expect(result.every((p) => p % step === 0)).toBe(true);
        },
      ),
    );
  });
});
