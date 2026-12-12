import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures, UnsettledRule } from "./monthFigures.ts";

const today = isoDate("2026-03-12");
const rta = (facts: ReturnType<ReturnType<typeof planFacts>["build"]>, month: string) =>
  monthFigures(facts, today).months.find((m) => m.month === month)?.readyToAssign;
const base = () =>
  planFacts("2026-03").account("checking", "checking").categoryNamed("a").categoryNamed("b");

describe("Ready to Assign (FR-010, H5, docs/ynab-reference.md YR-7)", () => {
  it("shows 100 after 1,000 in with 600 assigned now and 300 next month (US1-AS4)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 1_000_000, "rta")
      .assign("a", "2026-03", 600_000)
      .assign("b", "2026-04", 300_000)
      .build();
    expect(rta(facts, "2026-03")).toBe(100_000);
    expect(rta(facts, "2026-04")).toBe(100_000);
  });

  it("stays 0 this month while an over-assigned future month goes negative (US1-AS14)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 1_000_000, "rta")
      .assign("a", "2026-03", 1_000_000)
      .assign("b", "2026-04", 200_000)
      .build();
    expect(rta(facts, "2026-03")).toBe(0);
    expect(rta(facts, "2026-04")).toBe(-200_000);
  });

  it("is not clamped when more is assigned than the plan holds (EC:Ready to Assign negative)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 100_000, "rta")
      .assign("a", "2026-03", 150_000)
      .build();
    expect(rta(facts, "2026-03")).toBe(-50_000);
  });

  it("counts split parts and negative amounts to Ready to Assign, signed (C-3, Lab L-3)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 100_000, null, { id: "pay" })
      .split("pay", [
        { amount: 60_000, category: "rta" },
        { amount: 40_000, category: "a" },
      ])
      .transaction("checking", "2026-03-02", -10_000, "rta")
      .build();
    expect(rta(facts, "2026-03")).toBe(50_000);
  });

  it("is unchanged by moving money between categories (US1-AS7)", () => {
    const before = base()
      .transaction("checking", "2026-03-01", 500_000, "rta")
      .assign("a", "2026-03", 200_000)
      .build();
    const after = base()
      .transaction("checking", "2026-03-01", 500_000, "rta")
      .assign("a", "2026-03", 150_000)
      .assign("b", "2026-03", 50_000)
      .build();
    expect(rta(after, "2026-03")).toBe(rta(before, "2026-03"));
  });

  it("lowers next month by the cash overspending of this month (US1-AS3, cash account)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 500_000, "rta")
      .transaction("checking", "2026-03-05", -50_000, "a")
      .build();
    expect(rta(facts, "2026-03")).toBe(500_000);
    expect(rta(facts, "2026-04")).toBe(450_000);
  });

  it("lowers next month by uncategorised spending on a cash account (EC:no category)", () => {
    const facts = base()
      .transaction("checking", "2026-03-01", 500_000, "rta")
      .transaction("checking", "2026-03-05", -30_000, null)
      .build();
    expect(rta(facts, "2026-04")).toBe(470_000);
  });

  it("counts an inflow to Ready to Assign that lands on a credit card (YR-8)", () => {
    const facts = base()
      .account("card", "creditCard")
      .transaction("card", "2026-03-05", 100_000, "rta")
      .build();
    expect(rta(facts, "2026-03")).toBe(100_000);
  });

  it("refuses to guess a category-month that has card spending until C-10 is settled", () => {
    const facts = base()
      .account("card", "creditCard")
      .transaction("checking", "2026-03-01", 100_000, "rta")
      .transaction("card", "2026-03-05", -40_000, "a")
      .build();
    expect(() => monthFigures(facts, today)).toThrow(UnsettledRule);
  });
});
