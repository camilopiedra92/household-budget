import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-03-12");
const activity = (
  facts: ReturnType<ReturnType<typeof planFacts>["build"]>,
  category: string,
  month = "2026-03",
) =>
  monthFigures(facts, today)
    .months.find((m) => m.month === month)
    ?.categories.get(category)?.activity;

describe("activity from splits and transfers (FR-015, FR-016, research R8)", () => {
  it("moves each category by its own part of a 300 split (US1-AS6)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .categoryNamed("groceries")
      .categoryNamed("household")
      .categoryNamed("gifts")
      .transaction("checking", "2026-03-05", -300_000, null, { id: "split" })
      .split("split", [
        { amount: -100_000, category: "groceries" },
        { amount: -150_000, category: "household" },
        { amount: -50_000, category: "gifts" },
      ])
      .build();
    expect([
      activity(facts, "groceries"),
      activity(facts, "household"),
      activity(facts, "gifts"),
    ]).toEqual([-100_000, -150_000, -50_000]);
    expect(activity(facts, "uncategorized")).toBe(0);
  });

  it("changes no category for a transfer between two budget accounts (US1-AS11)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .account("savings", "savings")
      .transaction("checking", "2026-03-05", -100_000, null, { transferAccountId: "savings" })
      .transaction("savings", "2026-03-05", 100_000, null, { transferAccountId: "checking" })
      .build();
    expect(activity(facts, "uncategorized")).toBe(0);
  });

  it("counts a categorised transfer to a loan or tracking account under its category (US1-AS12, Lab L-9)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .account("car", "autoLoan")
      .categoryNamed("carPayment")
      .transaction("checking", "2026-03-05", -30_000, "carPayment", { transferAccountId: "car" })
      .transaction("car", "2026-03-05", 30_000, null, { transferAccountId: "checking" })
      .build();
    expect(activity(facts, "carPayment")).toBe(-30_000);
    expect(activity(facts, "uncategorized")).toBe(0);
  });

  it("counts an uncategorised transfer from a tracking account under Uncategorized, not Ready to Assign (YR-10, L-40)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .account("house", "otherAsset")
      .transaction("house", "2026-03-05", -20_000, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-03-05", 20_000, null, { transferAccountId: "house" })
      .build();
    const figures = monthFigures(facts, today).months;
    expect(activity(facts, "uncategorized")).toBe(20_000);
    expect(figures.map((m) => m.readyToAssign)).toEqual(figures.map(() => 0));
  });

  it("counts an uncategorised transfer to a tracking account under Uncategorized, deducted next month (YR-10, L-41)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .account("house", "otherAsset")
      .transaction("checking", "2026-03-05", -20_000, null, { transferAccountId: "house" })
      .transaction("house", "2026-03-05", 20_000, null, { transferAccountId: "checking" })
      .build();
    const figures = monthFigures(facts, isoDate("2026-04-12")).months;
    expect(activity(facts, "uncategorized")).toBe(-20_000);
    const readyToAssign = (month: string) => figures.find((m) => m.month === month)?.readyToAssign;
    expect([readyToAssign("2026-03"), readyToAssign("2026-04")]).toEqual([0, -20_000]);
  });

  it("treats a split part that is a transfer like a whole transfer (EC:split part transfer)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .account("savings", "savings")
      .categoryNamed("food")
      .transaction("checking", "2026-03-05", -40_000, null, { id: "s" })
      .split("s", [
        { amount: -25_000, category: "food" },
        { amount: -15_000, category: null, transferAccountId: "savings" },
      ])
      .build();
    expect(activity(facts, "food")).toBe(-25_000);
    expect(activity(facts, "uncategorized")).toBe(0);
  });

  it("raises a category's available, not Ready to Assign, for an inflow to that category (EC:inflow to a category)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .categoryNamed("refunds")
      .transaction("checking", "2026-03-05", 20_000, "refunds")
      .build();
    const month = monthFigures(facts, today).months.find((m) => m.month === "2026-03");
    expect(month?.categories.get("refunds")?.available).toBe(20_000);
  });

  it("never lets a tracking account's own transactions reach a category", () => {
    const facts = planFacts()
      .account("house", "otherAsset")
      .transaction("house", "2026-03-05", 5_000_000, null)
      .build();
    expect(activity(facts, "uncategorized")).toBe(0);
  });
});
