import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

/**
 * SC-007: figures for a 6,000-transaction plan over 48 months, 13 accounts and 100
 * categories in under 1 s (median of 20 runs after one warm-up). Three of the accounts are
 * credit cards, so a third of the spending runs through the per-card, per-date rule (YR-35).
 */
describe("engine speed (SC-007)", { tags: ["bench"] }, () => {
  it("computes a 6,000-transaction plan in under one second", () => {
    const b = planFacts("2023-01");
    for (let a = 0; a < 13; a += 1)
      b.account(`acc${String(a)}`, a < 10 ? "checking" : "creditCard");
    for (let c = 0; c < 100; c += 1) b.categoryNamed(`cat${String(c)}`);
    for (let i = 0; i < 6000; i += 1) {
      const month = 1 + (i % 48);
      const year = 2023 + Math.floor((month - 1) / 12);
      const mm = String(((month - 1) % 12) + 1).padStart(2, "0");
      const category = i % 10 === 0 ? "rta" : `cat${String(i % 100)}`;
      b.transaction(
        // Income lands on a cash account: on a card it would share dates with spending (YR-8).
        category === "rta" ? "acc0" : `acc${String(i % 13)}`,
        `${String(year)}-${mm}-${String(1 + (i % 28)).padStart(2, "0")}`,
        i % 10 === 0 ? 2_000_000 : -10_000,
        category,
      );
    }
    const facts = b.build();
    const today = isoDate("2026-12-12");
    monthFigures(facts, today);
    const times: number[] = [];
    for (let run = 0; run < 20; run += 1) {
      const start = performance.now();
      monthFigures(facts, today);
      times.push(performance.now() - start);
    }
    times.sort((x, y) => x - y);
    const median = ((times[9] ?? 0) + (times[10] ?? 0)) / 2;
    expect(median).toBeLessThan(1000);
  });
});
