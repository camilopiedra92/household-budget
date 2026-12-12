import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-03-12");
const uncategorized = (facts: ReturnType<ReturnType<typeof planFacts>["build"]>, month: string) =>
  monthFigures(facts, today)
    .months.find((m) => m.month === month)
    ?.categories.get("uncategorized");

describe("Uncategorized (H6, docs/ynab-reference.md YR-11)", () => {
  it("collects amounts with no category on budget accounts (EC:no category)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .transaction("checking", "2026-03-05", -30_000, null)
      .build();
    expect(uncategorized(facts, "2026-03")).toMatchObject({
      activity: -30_000,
      available: -30_000,
    });
  });

  it("collects a split part with no category", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .categoryNamed("food")
      .transaction("checking", "2026-03-05", -40_000, null, { id: "s" })
      .split("s", [
        { amount: -25_000, category: "food" },
        { amount: -15_000, category: null },
      ])
      .build();
    expect(uncategorized(facts, "2026-03")?.activity).toBe(-15_000);
  });

  it("rolls over like any category: a negative available resets the next month (H1)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .transaction("checking", "2026-02-05", -30_000, null)
      .build();
    expect(uncategorized(facts, "2026-03")?.available).toBe(0);
  });
});
