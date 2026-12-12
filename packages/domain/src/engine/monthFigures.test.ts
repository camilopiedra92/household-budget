import { describe, expect, it } from "vitest";
import { isoDate } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-03-12");
const cell = (figures: ReturnType<typeof monthFigures>, month: string, category: string) =>
  figures.months.find((m) => m.month === month)?.categories.get(category);

describe("month figures: range and rollover (H1, research R8)", () => {
  it("rolls 100 left in a category into the next month (US1-AS8)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .categoryNamed("groceries")
      .transaction("checking", "2026-01-01", 500_000, "rta")
      .assign("groceries", "2026-01", 300_000)
      .transaction("checking", "2026-01-10", -200_000, "groceries")
      .build();
    const figures = monthFigures(facts, today);
    expect(cell(figures, "2026-01", "groceries")).toMatchObject({
      assigned: 300_000,
      activity: -200_000,
      available: 100_000,
    });
    expect(cell(figures, "2026-02", "groceries")).toMatchObject({
      assigned: 0,
      activity: 0,
      available: 100_000,
    });
  });

  it("runs an empty plan from its first month to the month after today, all zero (EC:empty plan)", () => {
    const figures = monthFigures(planFacts("2026-01").build(), today);
    expect(figures.months.map((m) => m.month)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
    ]);
    expect(
      figures.months.every((m) => [...m.categories.values()].every((c) => c.available === 0)),
    ).toBe(true);
  });

  it("carries balances through a month with no facts (EC:month with no facts)", () => {
    const facts = planFacts()
      .account("checking", "checking")
      .categoryNamed("rent")
      .transaction("checking", "2026-01-01", 500_000, "rta")
      .assign("rent", "2026-01", 50_000)
      .build();
    expect(cell(monthFigures(facts, today), "2026-03", "rent")?.available).toBe(50_000);
  });

  it("runs to the month after the furthest assignment, which opens it (YR-36, L-47)", () => {
    const facts = planFacts().categoryNamed("trip").assign("trip", "2026-07", 10_000).build();
    expect(monthFigures(facts, today).months.at(-1)?.month).toBe("2026-08");
  });

  it("runs to the month after the plan's last month, though nothing is assigned there (YR-36, L-48)", () => {
    const facts = planFacts("2026-01").lastMonth("2026-06").build();
    expect(monthFigures(facts, today).months.at(-1)?.month).toBe("2026-07");
  });

  it("keeps a hidden category's history in its figures (EC:hidden categories)", () => {
    const builder = planFacts()
      .account("checking", "checking")
      .categoryNamed("old")
      .transaction("checking", "2026-01-01", 500_000, "rta")
      .assign("old", "2026-01", 20_000);
    const facts = builder.build();
    const hidden = {
      ...facts,
      categories: facts.categories.map((c) => (c.id === "old" ? { ...c, hidden: true } : c)),
    };
    expect(cell(monthFigures(hidden, today), "2026-02", "old")?.available).toBe(20_000);
  });

  it("leaves a deleted category's tombstone out of the figures (YR-30)", () => {
    const facts = planFacts().categoryNamed("gone").build();
    const tombstoned = {
      ...facts,
      categories: facts.categories.map((c) => (c.id === "gone" ? { ...c, deleted: true } : c)),
    };
    expect(cell(monthFigures(tombstoned, today), "2026-03", "gone")).toBeUndefined();
  });
});
