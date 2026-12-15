import { describe, expect, it } from "vitest";
import {
  add,
  InvalidMoney,
  money,
  MoneyOverflow,
  neg,
  remainder,
  sub,
  sum,
  ZERO,
} from "./money.ts";

describe("Money (constitution I, research R2)", () => {
  it("rejects a non-integer amount at entry", () => {
    expect(() => money(10.5)).toThrow(InvalidMoney);
  });

  it("rejects an amount outside the safe integer range at entry", () => {
    expect(() => money(2 ** 53)).toThrow(InvalidMoney);
  });

  it("adds and subtracts exactly at household scale (10^13 milliunits)", () => {
    const big = money(10 ** 13);
    expect(add(big, money(1))).toBe(10 ** 13 + 1);
    expect(sub(big, money(10 ** 13))).toBe(ZERO);
    expect(neg(big)).toBe(-(10 ** 13));
  });

  it("throws MoneyOverflow naming its context when a sum leaves the safe range", () => {
    const max = money(Number.MAX_SAFE_INTEGER);
    expect(() => add(max, money(1), "category Groceries")).toThrow(MoneyOverflow);
    expect(() => add(max, money(1), "category Groceries")).toThrow(/category Groceries/);
  });

  it("sums a list exactly and guards every step", () => {
    expect(sum([money(1), money(2), money(-3)])).toBe(ZERO);
    expect(() => sum([money(Number.MAX_SAFE_INTEGER), money(1)], "account Checking")).toThrow(
      MoneyOverflow,
    );
  });

  it("gives what is left past whole multiples of a positive amount", () => {
    expect(remainder(money(70_000), money(25_000))).toBe(20_000);
    expect(remainder(money(50_000), money(25_000))).toBe(0);
    expect(remainder(ZERO, money(25_000))).toBe(0);
    expect(() => remainder(money(10), ZERO)).toThrow(RangeError);
  });
});
