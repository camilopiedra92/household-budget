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

describe("funded, left, need and underfunded (T010, research R3)", () => {
  // December 2026 leaves 200 in food; January is the viewed and current month.
  const leftOver = (target: { amount: number; wholeAmount?: boolean }) =>
    planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 200_000)
      .target("food", target)
      .build();

  it("needs 600 for set aside another and 400 for refill up to, with 200 left over (US1-AS1)", () => {
    expect(
      figures(leftOver({ amount: 600_000, wholeAmount: true }), "2027-01-05", "2027-01"),
    ).toMatchObject({
      overallFunded: 0,
      overallLeft: 600_000,
      needThisMonth: 600_000,
      underfunded: 600_000,
      appsUnderfunded: 600_000,
    });
    expect(figures(leftOver({ amount: 600_000 }), "2027-01-05", "2027-01")).toMatchObject({
      overallFunded: 200_000,
      overallLeft: 400_000,
      needThisMonth: 400_000,
      underfunded: 400_000,
    });
  });

  it("spreads what a balance-by-date target lacks over the months left (US1-AS5)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 400_000)
      .target("food", {
        kind: "targetBalanceByDate",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
        dueDate: isoDate("2027-06-30"),
      })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      monthsLeft: 6,
      overallLeft: 600_000,
      needThisMonth: 100_000,
      underfunded: 100_000,
    });
  });

  it("subtracts what is assigned this month from the need", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .assign("food", "2027-01", 250_000)
      .target("food", { amount: 600_000 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      overallFunded: 250_000,
      needThisMonth: 600_000,
      underfunded: 350_000,
    });
  });

  it("asks a future month for the full refill in the apps, not in the API (US1-AS8, FR-009)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .assign("food", "2027-01", 600_000)
      .target("food", { amount: 600_000 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-02")).toMatchObject({
      underfunded: 0,
      appsUnderfunded: 600_000,
    });
    // Once February is the current month, the money left over counts in both.
    expect(figures(facts, "2027-02-01", "2027-02")).toMatchObject({
      underfunded: 0,
      appsUnderfunded: 0,
    });
  });

  it("asks a refill target for its full amount on an overspent category (EC, Lab L-88)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .account("checking", "checking")
      .transaction("checking", "2027-01-03", -30_000, "food")
      .target("food", { amount: 100_000 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      needThisMonth: 100_000,
      underfunded: 100_000,
    });
  });

  it("takes the negative-assign branch: an unassigned surplus asks for nothing more (R3)", () => {
    // 300 left over, 50 taken back this month: the target of 100 is over-met.
    const surplus = (target: object) =>
      planFacts("2026-12")
        .categoryNamed("food")
        .assign("food", "2026-12", 300_000)
        .assign("food", "2027-01", -50_000)
        .target("food", { amount: 100_000, ...target })
        .build();
    expect(figures(surplus({}), "2027-01-05", "2027-01")).toMatchObject({ underfunded: 0 });
    const byDate = {
      kind: "targetBalanceByDate",
      cadence: null,
      cadenceFrequency: null,
      dueDate: isoDate("2027-06-30"),
    } as const;
    expect(figures(surplus(byDate), "2027-01-05", "2027-01")).toMatchObject({ underfunded: 0 });
  });

  it("measures a balance-by-date surplus against available, a spending one against funded (R3)", () => {
    // 300 left over, 50 taken back and 100 spent: available 150, funded 250.
    const spent = (target: object) =>
      planFacts("2026-12")
        .categoryNamed("food")
        .account("checking", "checking")
        .assign("food", "2026-12", 300_000)
        .assign("food", "2027-01", -50_000)
        .transaction("checking", "2027-01-03", -100_000, "food")
        .target("food", { amount: 180_000, ...target })
        .build();
    const byDate = {
      kind: "targetBalanceByDate",
      cadence: null,
      cadenceFrequency: null,
      dueDate: isoDate("2027-06-30"),
    } as const;
    expect(figures(spent(byDate), "2027-01-05", "2027-01")).toMatchObject({ underfunded: 30_000 });
    expect(figures(spent({}), "2027-01-05", "2027-01")).toMatchObject({ underfunded: 0 });
  });

  it("keeps a past-due target's funded from the month before, not what is left (R3)", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .account("checking", "checking")
      .assign("food", "2027-01", 100_000)
      .transaction("checking", "2027-02-10", -40_000, "food")
      .target("food", { amount: 300_000, cadence: 0, dueDate: isoDate("2027-02-28") })
      .build();
    expect(figures(facts, "2027-03-05", "2027-03")).toMatchObject({
      monthsLeft: 0,
      overallFunded: 100_000,
      overallLeft: 200_000,
    });
  });

  it("asks an undated balance target for nothing, and leaves what it lacks", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 400_000)
      .target("food", {
        kind: "targetBalance",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
      })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      overallLeft: 600_000,
      needThisMonth: 0,
      underfunded: 0,
    });
  });
});

describe("weekly targets (T011, research R3)", () => {
  it("needs 25 for each Monday: 100 in a four-Monday month, 125 in a five-Monday one (US1-AS3)", () => {
    const facts = planFacts("2027-02")
      .categoryNamed("food")
      .target("food", { amount: 25_000, cadence: 2, day: 1, wholeAmount: true })
      .build();
    // February 2027 has four Mondays, March 2027 five.
    expect(figures(facts, "2027-02-01", "2027-02")).toMatchObject({
      needThisMonth: 100_000,
      underfunded: 100_000,
      monthsLeft: 1,
    });
    expect(figures(facts, "2027-03-01", "2027-03")).toMatchObject({
      needThisMonth: 125_000,
      underfunded: 125_000,
    });
  });

  it("asks the creation month only for the weekdays from the day it was created (Lab L-91)", () => {
    // Created on Saturday 12 December 2026: Mondays 14, 21 and 28 are left; January has four.
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", {
        amount: 10_000,
        cadence: 2,
        day: 1,
        wholeAmount: true,
        createdOn: isoDate("2026-12-12"),
      })
      .build();
    expect(figures(facts, "2026-12-12", "2026-12")).toMatchObject({
      needThisMonth: 30_000,
      underfunded: 30_000,
      overallLeft: 30_000,
    });
    expect(figures(facts, "2026-12-12", "2027-01")).toMatchObject({ underfunded: 40_000 });
  });
});

describe("percentage complete, expected completion and the creation-month gate (T012, R3)", () => {
  const balance = (dueDate: string | null) =>
    planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 400_000)
      .target("food", {
        kind: dueDate === null ? "targetBalance" : "targetBalanceByDate",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
        dueDate: dueDate === null ? null : isoDate(dueDate),
      })
      .build();

  it("is 40% complete holding 400 of 1,000, asking nothing undated and spreading the rest by date (US1-AS5)", () => {
    expect(figures(balance(null), "2027-01-05", "2027-01")).toMatchObject({
      percentageComplete: 40,
      needThisMonth: 0,
      underfunded: 0,
    });
    expect(figures(balance("2027-06-30"), "2027-01-05", "2027-01")).toMatchObject({
      percentageComplete: 40,
      needThisMonth: 100_000,
    });
  });

  it("measures a balance target by what the category holds, after its spending", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("food")
      .assign("food", "2026-12", 400_000)
      .transaction("checking", "2027-01-03", -100_000, "food")
      .target("food", {
        kind: "targetBalance",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
      })
      .build();
    // 400 carried in, 100 spent: it holds 300 though 400 is funded.
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      overallFunded: 400_000,
      percentageComplete: 30,
    });
  });

  it("measures a spending target by what is funded against its amount", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .assign("food", "2027-01", 150_000)
      .target("food", { amount: 600_000 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01").percentageComplete).toBe(25);
  });

  it("gives 0% when the month aims at nothing: a weekly target created after its last weekday", () => {
    // Tuesday 29 December 2026: no Monday is left in the month.
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 5_000)
      .target("food", {
        amount: 10_000,
        cadence: 2,
        day: 1,
        wholeAmount: true,
        createdOn: isoDate("2026-12-29"),
      })
      .build();
    expect(figures(facts, "2026-12-29", "2026-12")).toMatchObject({ percentageComplete: 0 });
  });

  it("expects an undated balance target in ceil(left / assigned) months, otherwise in C", () => {
    const facts = planFacts("2027-01")
      .categoryNamed("food")
      .assign("food", "2027-01", 300_000)
      .target("food", {
        kind: "targetBalance",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
      })
      .build();
    // 700 left at 300 a month: three months.
    expect(figures(facts, "2027-01-05", "2027-01").expectedCompletion).toBe(3);
    // Nothing assigned in February: C, the month itself.
    expect(figures(facts, "2027-01-05", "2027-02").expectedCompletion).toBe(1);
    expect(figures(balance("2027-06-30"), "2027-01-05", "2027-01").expectedCompletion).toBe(6);
    // Money taken out this month: no pace to project from, so C.
    const withdrawn = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 500_000)
      .assign("food", "2027-01", -100_000)
      .target("food", {
        kind: "targetBalance",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
      })
      .build();
    expect(figures(withdrawn, "2027-01-05", "2027-01").expectedCompletion).toBe(1);
    // Met this month: nothing left to pace, so C.
    const met = planFacts("2027-01")
      .categoryNamed("food")
      .assign("food", "2027-01", 1_000_000)
      .target("food", {
        kind: "targetBalance",
        amount: 1_000_000,
        cadence: null,
        cadenceFrequency: null,
      })
      .build();
    expect(figures(met, "2027-01-05", "2027-01").expectedCompletion).toBe(1);
  });

  it("publishes no figures before the creation month, as YNAB's API gives null there (US1-AS9)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", { amount: 120_000, createdOn: isoDate("2027-01-01") })
      .build();
    const month = (m: string) => targetFigures(facts, isoDate("2026-12-12"), yearMonth(m));
    expect(month("2026-12").has("food")).toBe(false);
    expect(month("2027-01").get("food")).toMatchObject({
      underfunded: 120_000,
      percentageComplete: 0,
    });
  });
});
