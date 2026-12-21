import { describe, expect, it } from "vitest";
import { isoDate, yearMonth } from "../time/time.ts";
import { categoryAverages } from "./averages.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-12-15");

describe("a category's averages (T025, FR-016, research R8)", () => {
  it("averages from the category's first month in use, the current month left out (US3-AS3)", () => {
    const facts = planFacts("2026-01")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2026-01-01", 1_000_000, "rta")
      .assign("a", "2026-02", 100_000)
      .assign("a", "2026-03", 50_000)
      .assign("a", "2026-04", 900_000)
      .build();
    const averages = categoryAverages(monthFigures(facts, today), yearMonth("2026-04"), 10);
    expect(averages.get("a")).toMatchObject({ assignedLastMonth: 50_000, averageAssigned: 75_000 });
  });

  // -100,500 over months 2 to 4 is -33,500: half away from zero gives -34,000 at a step of one
  // unit, where JavaScript's Math.round would give -33,000 (analysis doc 03 §8).
  it("counts empty months and rounds half away from zero to the step (US7-AS3)", () => {
    const facts = planFacts("2026-01")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2026-01-01", 1_000_000, "rta")
      .transaction("checking", "2026-02-10", -100_000, "a")
      .transaction("checking", "2026-04-10", -500, "a")
      .build();
    const averages = categoryAverages(monthFigures(facts, today), yearMonth("2026-05"), 1000);
    expect(averages.get("a")).toMatchObject({
      spentLastMonth: -500,
      averageSpent: -34_000,
      averageAssigned: 0,
    });
  });

  it("averages at most the last 12 months (FR-016, Auto-Assign: a guide)", () => {
    const facts = planFacts("2025-01")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2025-01-01", 1_000_000, "rta")
      .assign("a", "2025-01", 120_000)
      .assign("a", "2025-02", 12_000)
      .build();
    const averages = categoryAverages(monthFigures(facts, today), yearMonth("2026-02"), 10);
    expect(averages.get("a")).toMatchObject({ averageAssigned: 1_000 });
  });

  // YNAB reports a card payment category's payments as negative and its spent figures as zero
  // (analysis doc 03 §8; its dataset: 3 such rows, all so). Its assigned figures are what was
  // assigned (Lab L-102, 2026-12-15: Lab Card B, 10.00 assigned in December, shows 10.00 as
  // January's assigned last month and average assigned), not zero as the analysis has them.
  it("averages a card payment category's payments and assignments, with zero spent (R8)", () => {
    const facts = planFacts("2026-01")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("a")
      .transaction("checking", "2026-01-01", 1_000_000, "rta")
      .assign("a", "2026-02", 40_000)
      .transaction("card", "2026-02-05", -40_000, "a")
      .transaction("checking", "2026-02-20", -30_000, null, { transferAccountId: "card" })
      .transaction("card", "2026-02-20", 30_000, null, { transferAccountId: "checking" })
      .assign("pay-card", "2026-03", 10_000)
      .build();
    const averages = categoryAverages(monthFigures(facts, today), yearMonth("2026-04"), 10);
    expect(averages.get("pay-card")).toEqual({
      assignedLastMonth: 10_000,
      averageAssigned: 5_000,
      spentLastMonth: 0,
      averageSpent: 0,
      paidLastMonth: 0,
      averagePaid: -15_000,
    });
    expect(averages.get("a")).toMatchObject({ paidLastMonth: 0, averagePaid: 0 });
  });
});
