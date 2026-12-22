import { describe, expect, it } from "vitest";
import type { PlanFacts } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { costToBeMe } from "./costToBeMe.ts";
import { planFacts, type FactsBuilder } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

// Today is 12 December 2026; December has four Mondays (7, 14, 21, 28), January four.
const today = isoDate("2026-12-12");
const base = (): FactsBuilder =>
  planFacts("2026-12").categoryNamed("rent").categoryNamed("food").categoryNamed("trip");

describe("the month's total of targets, YNAB's Cost to Be Me (T015, FR-011, research R4)", () => {
  it("counts a monthly refill's full amount, a weekly one per weekday, any other its need", () => {
    const facts = planFacts("2026-11")
      .categoryNamed("rent")
      .categoryNamed("food")
      .categoryNamed("trip")
      // A monthly refill of 600 with 200 left over: counts 600, though it needs 400.
      .assign("rent", "2026-11", 200_000)
      .target("rent", { amount: 600_000 })
      // A weekly refill of 25 every Monday with 30 left over: counts 4 × 25, though it needs 70.
      .assign("food", "2026-11", 30_000)
      .target("food", { amount: 25_000, cadence: 2, day: 1 })
      // A yearly 1,200 due next November, created this month: 100 a month.
      .target("trip", { amount: 1_200_000, cadence: 13, dueDate: isoDate("2027-11-30") })
      .build();
    expect(costToBeMe(facts, today).total).toBe(600_000 + 100_000 + 100_000);
  });

  it("counts every weekday of the month for a weekly target created mid-month (Lab L-96)", () => {
    // Lab L-91 W, 10 every Monday created 2026-12-12: YNAB's December total counts all four
    // Mondays (745.00 against 735.00 counting from the 12th), though it asks only 30 (L-91).
    const facts = base()
      .target("food", { amount: 10_000, cadence: 2, day: 1, createdOn: isoDate("2026-12-12") })
      .build();
    expect(costToBeMe(facts, today).total).toBe(40_000);
  });

  it("still counts a snoozed target", () => {
    const built = base().target("rent", { amount: 600_000 }).build();
    const facts: PlanFacts = {
      ...built,
      targetSnoozes: [
        {
          planId: "plan",
          categoryId: "rent",
          month: yearMonth("2026-12"),
          snoozedAt: "2026-12-12T10:00:00.000Z",
        },
      ],
    };
    expect(costToBeMe(facts, today).total).toBe(600_000);
  });

  it("leaves out hidden categories and targets created after this month", () => {
    const built = base()
      .target("rent", { amount: 600_000 })
      .target("food", { amount: 50_000, createdOn: isoDate("2027-01-01") })
      .target("trip", { amount: 70_000 })
      .build();
    const facts: PlanFacts = {
      ...built,
      categories: built.categories.map((c) => (c.id === "trip" ? { ...c, hidden: true } : c)),
    };
    expect(costToBeMe(facts, today).total).toBe(600_000);
  });

  it("counts a visible category in a hidden group, which auto-assign skips (Lab L-105)", () => {
    // L-105 (2026-12-20): hiding the Lab plan's group of targets left Cost to Be Me at 745.00
    // and next month's at 893.34, while the month's underfunded auto-assign fell to 70.00.
    const built = base()
      .target("rent", { amount: 600_000 })
      .target("trip", { amount: 70_000 })
      .build();
    const facts: PlanFacts = {
      ...built,
      categoryGroups: built.categoryGroups.map((g) => ({ ...g, hidden: true })),
    };
    expect(costToBeMe(facts, today).total).toBe(670_000);
  });

  it("leaves out a deleted category's target", () => {
    const built = base()
      .target("rent", { amount: 600_000 })
      .target("trip", { amount: 70_000 })
      .build();
    const facts: PlanFacts = {
      ...built,
      categories: built.categories.map((c) => (c.id === "trip" ? { ...c, deleted: true } : c)),
    };
    expect(costToBeMe(facts, today).total).toBe(600_000);
  });

  it("gives next month's total only when it is higher", () => {
    // January adds a target created then.
    const higher = base()
      .target("rent", { amount: 600_000 })
      .target("food", { amount: 50_000, createdOn: isoDate("2027-01-01") })
      .build();
    expect(costToBeMe(higher, today)).toMatchObject({
      month: "2026-12",
      total: 600_000,
      nextMonth: { month: "2027-01", total: 650_000 },
    });
    const same = base().target("rent", { amount: 600_000 }).build();
    expect(costToBeMe(same, today).nextMonth).toBeNull();
  });

  it("reports the plan's expected income in every month, and never in Ready to Assign (feature 004, US2-AS1, L-136)", () => {
    const built = base()
      .account("checking", "checking")
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .build();
    const facts: PlanFacts = {
      ...built,
      expectedIncomes: [{ planId: "plan", amount: 3_000_000 as never }],
    };
    // Entered in December, still there in January and a year on.
    for (const day of ["2026-12-12", "2027-01-01", "2027-12-31"])
      expect(costToBeMe(facts, isoDate(day)).expectedIncome, day).toBe(3_000_000);
    expect(costToBeMe(built, today).expectedIncome).toBeNull();
    const ready = (f: PlanFacts) =>
      monthFigures(f, today).months.find((m) => m.month === "2026-12")?.readyToAssign;
    expect(ready(facts)).toBe(ready(built));
  });
});
