import { describe, expect, it } from "vitest";
import { MoneyOverflow } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-03-12");
const huge = Number.MAX_SAFE_INTEGER - 10;

describe("derived sums never wrap (EC:edge amounts, research R2)", () => {
  it("throws MoneyOverflow naming the category whose sum leaves the safe range", () => {
    const facts = planFacts("2026-03")
      .account("checking", "checking")
      .categoryNamed("big")
      .transaction("checking", "2026-03-01", huge, "big")
      .transaction("checking", "2026-03-02", huge, "big")
      .build();
    expect(() => monthFigures(facts, today)).toThrow(MoneyOverflow);
    expect(() => monthFigures(facts, today)).toThrow(/category big/);
  });

  it("throws MoneyOverflow naming the account whose balance leaves the safe range", () => {
    const facts = planFacts("2026-03")
      .account("checking", "checking")
      .transaction("checking", "2026-03-01", huge, null)
      .transaction("checking", "2026-03-02", huge, null)
      .build();
    expect(() => accountBalances(facts, today)).toThrow(/account checking/);
  });

  it("computes 10^13 milliunits exactly", () => {
    const facts = planFacts("2026-03")
      .account("checking", "checking")
      .categoryNamed("house")
      .transaction("checking", "2026-03-01", 10 ** 13, "rta")
      .assign("house", "2026-03", 10 ** 13 - 1)
      .build();
    const march = monthFigures(facts, today).months.find((m) => m.month === "2026-03");
    expect(march?.readyToAssign).toBe(1);
    expect(march?.categories.get("house")?.available).toBe(10 ** 13 - 1);
  });
});
