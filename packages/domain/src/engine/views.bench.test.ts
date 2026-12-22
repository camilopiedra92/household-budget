import { describe, expect, it } from "vitest";
import { isoDate, yearMonth } from "../time/time.ts";
import type { Money } from "../money/money.ts";
import { benchPlan, medianMs } from "./bench-plan.ts";
import { presetViews } from "./views.ts";

/** Feature 004, SC-007: the five preset views of a month on the 6,000-transaction plan. */
describe("preset view speed (004, SC-007)", { tags: ["bench"] }, () => {
  it("computes the five views in under 1.1 seconds", () => {
    const plan = benchPlan();
    // A target on every category, so that Underfunded and Overfunded have work to do.
    const facts = {
      ...plan,
      targets: plan.categories
        .filter((c) => c.kind === "standard")
        .map((c) => ({
          categoryId: c.id,
          planId: "plan",
          kind: "neededForSpending" as const,
          amount: 50_000 as Money,
          cadence: 1,
          cadenceFrequency: 1,
          day: null,
          dueDate: null,
          wholeAmount: false,
          createdOn: isoDate("2023-01-01"),
        })),
    };
    const today = isoDate("2026-12-12");
    const month = yearMonth("2026-12");
    expect(presetViews(facts, today, month).underfunded.length).toBeGreaterThan(50);
    expect(medianMs(() => presetViews(facts, today, month))).toBeLessThan(1100);
  });
});
