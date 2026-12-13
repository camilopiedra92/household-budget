import { describe, expect, it } from "vitest";
import type { PlanFacts } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { targetFigures, type TargetFigures } from "./targets.ts";

const figures = (facts: PlanFacts, today: string, month: string): TargetFigures => {
  const found = targetFigures(facts, isoDate(today), yearMonth(month)).get("food");
  if (found === undefined) throw new Error("no figures for food");
  return found;
};

describe("a target's period, due date and months left (T009, research R3)", () => {
  it("gives a yearly 600 due in December, created in January, 12 months in January (US1-AS2)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .target("food", { amount: 600_000, cadence: 13, dueDate: isoDate("2027-12-15") })
      .build();
    expect(figures(facts, "2027-01-10", "2027-01")).toMatchObject({
      dueDate: "2027-12-15",
      monthsLeft: 12,
    });
  });

  it("gives a custom target every six months C = 6 at each period's start (US1-AS4)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .target("food", { amount: 300_000, cadenceFrequency: 6, dueDate: isoDate("2027-06-30") })
      .build();
    expect(figures(facts, "2027-01-10", "2027-01")).toMatchObject({
      dueDate: "2027-06-30",
      monthsLeft: 6,
    });
    expect(figures(facts, "2027-01-10", "2027-07")).toMatchObject({
      dueDate: "2027-12-30",
      monthsLeft: 6,
    });
  });

  it("moves a repeating target's due date by whole cadence steps from the first one", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .target("food", { amount: 90_000, cadenceFrequency: 3, dueDate: isoDate("2027-01-31") })
      .build();
    expect(figures(facts, "2027-01-10", "2027-03")).toMatchObject({
      dueDate: "2027-04-30",
      monthsLeft: 2,
    });
    // Jan 31 + 6 months, not Apr 30 + 3: each step counts from the first date.
    expect(figures(facts, "2027-01-10", "2027-05")).toMatchObject({
      dueDate: "2027-07-31",
      monthsLeft: 3,
    });
  });

  it("asks for nothing once a target that does not repeat is past due (EC: due date passed)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .target("food", { amount: 300_000, cadence: 0, dueDate: isoDate("2027-03-15") })
      .build();
    expect(figures(facts, "2027-01-10", "2027-05")).toMatchObject({
      dueDate: "2027-03-15",
      monthsLeft: -1,
      needThisMonth: 0,
    });
  });

  it("treats a monthly or undated target's period as the month itself", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .target("food", { amount: 300_000 })
      .build();
    expect(figures(facts, "2027-01-10", "2027-04")).toMatchObject({
      dueDate: null,
      monthsLeft: 1,
    });
  });
});
