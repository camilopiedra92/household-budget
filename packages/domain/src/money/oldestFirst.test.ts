import { describe, expect, it } from "vitest";
import { money } from "./money.ts";
import { OldestFirst } from "./oldestFirst.ts";
import { rational } from "./rounding.ts";

describe("money spent oldest first (research R8)", () => {
  it("ages a spending by the amount-weighted mean of the deposits it draws", () => {
    const pool = new OldestFirst<number>();
    pool.deposit(0, money(100));
    pool.deposit(10, money(300));
    // 100 from day 0 and 100 from day 10, spent on day 20: ages 20 and 10, mean 15.
    expect(pool.spend(money(200), (day) => 20 - day)).toEqual(rational(15n));
    // The rest of day 10's deposit, then nothing left.
    expect(pool.spend(money(500), (day) => 30 - day)).toEqual(rational(20n));
    expect(pool.spend(money(1), () => 0)).toBeNull();
  });

  it("keeps an exact fraction and ignores a non-positive deposit", () => {
    const pool = new OldestFirst<number>();
    pool.deposit(0, money(0));
    pool.deposit(0, money(1));
    pool.deposit(1, money(2));
    expect(pool.spend(money(3), (day) => 3 - day)).toEqual(rational(7n, 3n));
  });
});
