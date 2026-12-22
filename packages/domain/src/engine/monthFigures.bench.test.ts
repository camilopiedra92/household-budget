import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { benchPlan, medianMs } from "./bench-plan.ts";
import { monthFigures } from "./monthFigures.ts";

/**
 * SC-007: figures for a 6,000-transaction plan over 48 months, 13 accounts and 100
 * categories in under 1 s (median of 20 runs after one warm-up). Three of the accounts are
 * credit cards, so a third of the spending runs through the per-card, per-date rule (YR-35).
 */
describe("engine speed (SC-007)", { tags: ["bench"] }, () => {
  it("computes a 6,000-transaction plan in under one second", () => {
    const facts = benchPlan();
    const today = isoDate("2026-12-12");
    expect(medianMs(() => monthFigures(facts, today))).toBeLessThan(1000);
  });
});
