import { describe, expect, it } from "vitest";
import { money } from "./money.ts";
import { fitsStep, InvalidDecimals, stepOf } from "./precision.ts";

describe("plan precision (FR-002, data-model Plan.currencyDecimals)", () => {
  it("has a step of 10^(3−decimals) milliunits", () => {
    expect(stepOf(0)).toBe(1000);
    expect(stepOf(2)).toBe(10);
    expect(stepOf(3)).toBe(1);
  });

  it("refuses 10.50 in a 0-decimal plan and 10.505 in a 2-decimal plan (US4-AS1)", () => {
    expect(fitsStep(money(10_500), 0)).toBe(false);
    expect(fitsStep(money(10_505), 2)).toBe(false);
  });

  it("accepts a whole multiple of the step, negatives included", () => {
    expect(fitsStep(money(11_000), 0)).toBe(true);
    expect(fitsStep(money(-10_500), 2)).toBe(true);
  });

  it("refuses a decimal count outside 0–3", () => {
    expect(() => stepOf(4)).toThrow(InvalidDecimals);
    expect(() => stepOf(-1)).toThrow(InvalidDecimals);
  });
});
