import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { planFacts } from "./facts-builder.ts";

describe("account balances (FR-012, docs/ynab-reference.md YR-12)", () => {
  const facts = planFacts()
    .account("checking", "checking")
    .account("car", "autoLoan")
    .account("house", "otherAsset")
    .transaction("checking", "2026-03-01", 1_000_000, "rta", { cleared: "reconciled" })
    .transaction("checking", "2026-03-02", -200_000, null, { cleared: "cleared" })
    .transaction("checking", "2026-03-03", -50_000, null, { cleared: "uncleared" })
    .transaction("checking", "2026-03-20", -10_000, null, { cleared: "cleared" })
    .transaction("car", "2026-03-01", -15_000_000, null, { cleared: "cleared" })
    .transaction("car", "2026-03-05", 500_000, null, { cleared: "cleared" })
    .transaction("house", "2026-03-01", 90_000_000, null, { cleared: "uncleared" })
    .build();

  it("counts reconciled as cleared, keeps uncleared apart, and totals both", () => {
    expect(accountBalances(facts, isoDate("2026-03-12")).get("checking")).toEqual({
      cleared: 800_000,
      uncleared: -50_000,
      total: 750_000,
    });
  });

  it("leaves out transactions dated after the as-of date", () => {
    expect(accountBalances(facts, isoDate("2026-03-02")).get("checking")?.total).toBe(800_000);
  });

  it("computes a loan as the sum of its transactions (FR-005) and a tracking account the same way", () => {
    const balances = accountBalances(facts, isoDate("2026-03-12"));
    expect(balances.get("car")?.total).toBe(-14_500_000);
    expect(balances.get("house")).toEqual({ cleared: 0, uncleared: 90_000_000, total: 90_000_000 });
  });

  it("counts each amount at the plan's step, a tie away from zero, as YNAB's balances do (YR-79)", () => {
    // A migrated plan may hold amounts off the step (YR-74): −1.085, +1.095 and −1.084 in cents.
    const offStep = planFacts()
      .account("cash", "cash")
      .transaction("cash", "2026-03-01", -1_085, null, { cleared: "cleared" })
      .transaction("cash", "2026-03-02", 1_095, null, { cleared: "uncleared" })
      .transaction("cash", "2026-03-03", -1_084, null, { cleared: "cleared" })
      .build();
    expect(accountBalances(offStep, isoDate("2026-03-12")).get("cash")).toEqual({
      cleared: -2_170,
      uncleared: 1_100,
      total: -1_070,
    });
  });
});
