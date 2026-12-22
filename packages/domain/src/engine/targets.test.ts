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

  it("asks 50 every month of the year when 50 is assigned each month (US1-AS2)", () => {
    const months = ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"];
    let builder = planFacts("2027-01").categoryNamed("food");
    for (const m of months) builder = builder.assign("food", m, 50_000);
    const facts = builder
      .target("food", { amount: 600_000, cadence: 13, dueDate: isoDate("2027-12-15") })
      .build();
    for (const m of months) {
      expect(figures(facts, "2027-01-10", m)).toMatchObject({
        needThisMonth: 50_000,
        underfunded: 0,
      });
    }
    expect(figures(facts, "2027-01-10", "2027-07")).toMatchObject({
      overallFunded: 300_000,
      needThisMonth: 50_000,
      underfunded: 50_000,
    });
  });

  it("asks 50 a month for 300 every six months (US1-AS4)", () => {
    const months = ["2027-01", "2027-02", "2027-03"];
    let builder = planFacts("2027-01").categoryNamed("food");
    for (const m of months) builder = builder.assign("food", m, 50_000);
    const facts = builder
      .target("food", { amount: 300_000, cadenceFrequency: 6, dueDate: isoDate("2027-06-30") })
      .build();
    for (const m of months) {
      expect(figures(facts, "2027-01-10", m)).toMatchObject({
        needThisMonth: 50_000,
        underfunded: 0,
      });
    }
    expect(figures(facts, "2027-01-10", "2027-04")).toMatchObject({ underfunded: 50_000 });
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
      apps: { underfunded: 600_000 },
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
      apps: { underfunded: 600_000 },
    });
    // Once February is the current month, the money left over counts in both.
    expect(figures(facts, "2027-02-01", "2027-02")).toMatchObject({
      underfunded: 0,
      apps: { underfunded: 0 },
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

  it("expects an undated balance target in ceil(left / assigned) months, otherwise in 0", () => {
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
    // Nothing assigned in February: no pace to project from, so 0 (the analysis's level-A
    // rule; both real plans' months to budget, 38 of 38 such cells, T043).
    expect(figures(facts, "2027-01-05", "2027-02").expectedCompletion).toBe(0);
    expect(figures(balance("2027-06-30"), "2027-01-05", "2027-01").expectedCompletion).toBe(6);
    // Money taken out this month: no pace to project from, so 0.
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
    expect(figures(withdrawn, "2027-01-05", "2027-01").expectedCompletion).toBe(0);
    // Met this month: nothing left to pace, so 0.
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
    expect(figures(met, "2027-01-05", "2027-01").expectedCompletion).toBe(0);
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

describe("monthly savings, card and debt targets (T013, research R3)", () => {
  const of = (facts: PlanFacts, today: string, month: string, category: string): TargetFigures => {
    const found = targetFigures(facts, isoDate(today), yearMonth(month)).get(category);
    if (found === undefined) throw new Error(`no figures for ${category}`);
    return found;
  };
  const savings = { kind: "monthlySavings", cadence: null, cadenceFrequency: null } as const;

  it("asks a card's monthly amount whatever the card holds, and is met once it is assigned (US1-AS7, Lab L-92)", () => {
    // 40 spent on the card from a funded category: its payment category holds 40.
    const build = (assigned: number) =>
      planFacts("2026-12")
        .account("card", "creditCard")
        .categoryNamed("food")
        .assign("food", "2026-12", 40_000)
        .transaction("card", "2026-12-05", -40_000, "food")
        .assign("pay-card", "2026-12", assigned)
        .target("pay-card", { ...savings, amount: 30_000 })
        .build();
    expect(of(build(0), "2026-12-12", "2026-12", "pay-card")).toEqual({
      dueDate: null,
      monthsLeft: 1,
      goal: 30_000,
      needThisMonth: 30_000,
      overallFunded: 0,
      overallLeft: 30_000,
      underfunded: 30_000,
      percentageComplete: 0,
      expectedCompletion: 1,
      apps: expect.objectContaining({ underfunded: 30_000 }) as unknown,
      snoozed: false,
    });
    expect(of(build(30_000), "2026-12-12", "2026-12", "pay-card")).toMatchObject({
      overallFunded: 30_000,
      overallLeft: 0,
      underfunded: 0,
      percentageComplete: 100,
    });
  });

  it("targets a card's debt at the month's end when paying it off by a date (US1-AS7, Lab L-92)", () => {
    const facts = planFacts("2026-12")
      .account("card", "creditCard")
      .transaction("card", "2026-12-01", -200_000, null)
      .target("pay-card", {
        kind: "targetBalanceByDate",
        amount: 0,
        cadence: null,
        cadenceFrequency: null,
        dueDate: isoDate("2027-04-01"),
      })
      .build();
    expect(of(facts, "2026-12-12", "2026-12", "pay-card")).toMatchObject({
      monthsLeft: 5,
      needThisMonth: 40_000,
      underfunded: 40_000,
      overallFunded: 0,
      overallLeft: 200_000,
      percentageComplete: 0,
    });
    expect(of(facts, "2026-12-12", "2027-01", "pay-card")).toMatchObject({
      monthsLeft: 4,
      underfunded: 50_000,
    });
  });

  it("measures a card's pay-off by what is funded against the debt plus it, the debt falling as it is paid", () => {
    // January: 50 assigned and paid to the card, which then owes 150 and holds nothing.
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .transaction("card", "2026-12-01", -200_000, null)
      .assign("pay-card", "2027-01", 50_000)
      .transaction("checking", "2027-01-10", -50_000, null, { transferAccountId: "card" })
      .transaction("card", "2027-01-10", 50_000, null, { transferAccountId: "checking" })
      .target("pay-card", {
        kind: "targetBalanceByDate",
        amount: 0,
        cadence: null,
        cadenceFrequency: null,
        dueDate: isoDate("2027-04-01"),
      })
      .build();
    expect(of(facts, "2027-01-12", "2027-01", "pay-card")).toMatchObject({
      overallFunded: 50_000,
      overallLeft: 150_000,
      percentageComplete: 25,
    });
  });

  it("needs a debt target's payment amount each month (US6-AS4)", () => {
    // 200 left over from December counts for nothing: a debt target is paid by this month's assignment.
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 200_000)
      .assign("food", "2027-01", 120_000)
      .target("food", { kind: "debtPayment", amount: 300_000, cadence: 1, cadenceFrequency: 1 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      needThisMonth: 300_000,
      overallFunded: 120_000,
      overallLeft: 180_000,
      underfunded: 180_000,
      percentageComplete: 40,
    });
  });

  it("counts only this month's assignment toward monthly savings, not what was left over", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 500_000)
      .target("food", { ...savings, amount: 100_000 })
      .build();
    expect(figures(facts, "2027-01-05", "2027-01")).toMatchObject({
      needThisMonth: 100_000,
      overallFunded: 0,
      underfunded: 100_000,
    });
  });
});

describe("a snoozed target (T014, FR-010, research R4)", () => {
  const facts: PlanFacts = {
    ...planFacts("2026-12").categoryNamed("food").target("food", { amount: 100_000 }).build(),
    targetSnoozes: [
      {
        planId: "plan",
        categoryId: "food",
        month: yearMonth("2026-12"),
        snoozedAt: "2026-12-12T15:00:00.000Z",
      },
    ],
  };

  it("asks nothing in the apps that month, while YNAB's API keeps the target's part (US1-AS6, Lab L-87)", () => {
    expect(figures(facts, "2026-12-12", "2026-12")).toMatchObject({
      snoozed: true,
      underfunded: 100_000,
      apps: { underfunded: 0 },
      needThisMonth: 100_000,
    });
  });

  it("asks again the next month", () => {
    expect(figures(facts, "2026-12-12", "2027-01")).toMatchObject({
      snoozed: false,
      apps: { underfunded: 100_000 },
    });
  });
});

describe("a dated 'set aside another' target carries its funding within the period (Lab L-93)", () => {
  it("spreads a target that does not repeat over the months to its date (Lab L-93 N)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", {
        amount: 120_000,
        cadence: 0,
        wholeAmount: true,
        dueDate: isoDate("2027-01-01"),
      })
      .build();
    expect(figures(facts, "2026-12-12", "2026-12")).toMatchObject({
      monthsLeft: 2,
      underfunded: 60_000,
    });
  });

  it("asks nothing past the due date of a target that does not repeat (Lab L-95, February)", () => {
    // The web app's February 2027 for L-93 N (2026-12-14): no amount needed; target 120,
    // assigned so far 0, to go 120, 0%. The API serves no month past next month.
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", {
        amount: 120_000,
        cadence: 0,
        wholeAmount: true,
        dueDate: isoDate("2027-01-01"),
      })
      .build();
    expect(figures(facts, "2026-12-14", "2027-02")).toMatchObject({
      underfunded: 0,
      overallFunded: 0,
      overallLeft: 120_000,
      percentageComplete: 0,
    });
  });

  it("keeps the funding through a first period longer than one cadence step (review 66f7e05)", () => {
    const facts = planFacts("2026-06")
      .categoryNamed("food")
      .assign("food", "2026-06", 50_000)
      .target("food", {
        amount: 600_000,
        cadence: 13,
        wholeAmount: true,
        dueDate: isoDate("2027-11-09"),
      })
      .build();
    expect(figures(facts, "2026-06-12", "2026-12")).toMatchObject({
      overallFunded: 50_000,
      overallLeft: 550_000,
      percentageComplete: 8,
    });
    expect(figures(facts, "2026-06-12", "2027-11")).toMatchObject({ overallFunded: 50_000 });
    // December 2027 begins the next yearly period, from nothing.
    expect(figures(facts, "2026-06-12", "2027-12")).toMatchObject({
      dueDate: "2028-11-09",
      overallFunded: 0,
    });
  });

  // Lab L-95 (2026-12-14): every 2 months, set aside 100, created in December.
  it("spreads a first period longer than one step over all its months (Lab L-95 B)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", {
        amount: 100_000,
        cadence: 1,
        cadenceFrequency: 2,
        wholeAmount: true,
        dueDate: isoDate("2027-03-31"),
      })
      .build();
    expect(figures(facts, "2026-12-14", "2026-12")).toMatchObject({
      monthsLeft: 4,
      underfunded: 25_000,
      overallFunded: 0,
      overallLeft: 100_000,
    });
    expect(figures(facts, "2026-12-14", "2027-01")).toMatchObject({
      monthsLeft: 3,
      underfunded: 33_340,
      overallFunded: 0,
      overallLeft: 100_000,
    });
  });

  it("starts a new period from nothing, the last period's funding left aside (Lab L-95 A)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 100_000)
      .target("food", {
        amount: 100_000,
        cadence: 1,
        cadenceFrequency: 2,
        wholeAmount: true,
        dueDate: isoDate("2026-12-31"),
      })
      .build();
    expect(figures(facts, "2026-12-14", "2026-12")).toMatchObject({
      monthsLeft: 1,
      underfunded: 0,
      overallFunded: 100_000,
      percentageComplete: 100,
    });
    expect(figures(facts, "2026-12-14", "2027-01")).toMatchObject({
      monthsLeft: 2,
      underfunded: 50_000,
      overallFunded: 0,
      overallLeft: 100_000,
      percentageComplete: 0,
    });
  });

  it("sets aside the whole amount again when a repeating period begins, leftover ignored", () => {
    // 300 every six months, due 30 June; 50 assigned January to June, nothing spent.
    let builder = planFacts("2027-01").categoryNamed("food");
    for (const m of ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]) {
      builder = builder.assign("food", m, 50_000);
    }
    const facts = builder
      .target("food", {
        amount: 300_000,
        cadenceFrequency: 6,
        wholeAmount: true,
        dueDate: isoDate("2027-06-30"),
      })
      .build();
    expect(figures(facts, "2027-01-10", "2027-06")).toMatchObject({
      overallFunded: 300_000,
      underfunded: 0,
    });
    // July begins the next period: the 300 held counts for nothing, 50 a month again.
    expect(figures(facts, "2027-01-10", "2027-07")).toMatchObject({
      monthsLeft: 6,
      overallFunded: 0,
      needThisMonth: 50_000,
      underfunded: 50_000,
    });
  });

  it("asks what is left over the months left, not the whole amount again", () => {
    // Yearly 600 set aside by 9 November 2027, created December 2026, 50 assigned in December.
    const facts = planFacts("2026-12")
      .categoryNamed("food")
      .assign("food", "2026-12", 50_000)
      .target("food", {
        amount: 600_000,
        cadence: 13,
        wholeAmount: true,
        dueDate: isoDate("2027-11-09"),
      })
      .build();
    expect(figures(facts, "2026-12-12", "2026-12")).toMatchObject({
      monthsLeft: 12,
      underfunded: 0,
      overallFunded: 50_000,
      overallLeft: 550_000,
      percentageComplete: 8,
    });
    expect(figures(facts, "2026-12-12", "2027-01")).toMatchObject({
      monthsLeft: 11,
      underfunded: 50_000,
      overallFunded: 50_000,
      overallLeft: 550_000,
      percentageComplete: 8,
    });
    expect(figures(facts, "2026-12-12", "2027-02")).toMatchObject({
      monthsLeft: 10,
      underfunded: 55_000,
    });
    // The web app's January, viewed in December: "Assign $50.00 more to stay on track".
    expect(figures(facts, "2026-12-12", "2027-01")).toMatchObject({
      apps: { underfunded: 50_000 },
    });
  });
});

describe("a deleted category's target", () => {
  it("has no figures: YNAB shows a deleted category nowhere (api.ynab.com: deleted entities only in deltas)", () => {
    const built = planFacts("2026-12")
      .categoryNamed("food")
      .target("food", { amount: 600_000 })
      .build();
    const facts = {
      ...built,
      categories: built.categories.map((c) => (c.id === "food" ? { ...c, deleted: true } : c)),
    };
    expect(targetFigures(facts, isoDate("2026-12-12"), yearMonth("2026-12")).has("food")).toBe(
      false,
    );
  });
});

describe("money set aside keeps counting through a target's period once spent (Lab L-177 to L-186)", () => {
  /** `assigned` and `spent` in December, the target's creation month. */
  const december = (
    assigned: number,
    spent: number,
    target: Parameters<ReturnType<typeof planFacts>["target"]>[1],
  ) =>
    planFacts("2026-12")
      .categoryNamed("food")
      .account("checking", "checking")
      .assign("food", "2026-12", assigned)
      .transaction("checking", "2026-12-11", -spent, "food")
      .target("food", target);

  it("adds up an undated balance target's funding from its creation month (Lab L-177)", () => {
    const facts = december(81_000, 10_000, {
      kind: "targetBalance",
      amount: 50_000,
      cadence: null,
      cadenceFrequency: null,
    })
      .assign("food", "2027-01", 3_000)
      .build();
    expect(figures(facts, "2026-12-22", "2027-01")).toMatchObject({ overallFunded: 84_000 });
  });

  it("asks a yearly refill only for what was never set aside (Lab L-182)", () => {
    const facts = december(100_000, 30_000, {
      amount: 600_000,
      cadence: 13,
      dueDate: isoDate("2027-05-31"),
    }).build();
    expect(figures(facts, "2026-12-22", "2027-01")).toMatchObject({
      overallFunded: 100_000,
      overallLeft: 500_000,
      needThisMonth: 100_000,
      underfunded: 100_000,
      apps: { underfunded: 100_000 },
      percentageComplete: 16,
    });
  });

  it("does the same for a monthly refill first due next month (Lab L-182)", () => {
    const facts = december(40_000, 10_000, {
      amount: 100_000,
      dueDate: isoDate("2027-01-31"),
    }).build();
    expect(figures(facts, "2026-12-22", "2027-01")).toMatchObject({
      overallFunded: 40_000,
      underfunded: 60_000,
      apps: { underfunded: 60_000 },
    });
  });

  it("counts what a card's pay-off has set aside after a payment spends it (Lab L-183)", () => {
    const facts = planFacts("2026-12")
      .categoryNamed("shop")
      .account("checking", "checking")
      .account("card", "creditCard")
      .transaction("card", "2026-12-11", -200_000, "shop")
      .transaction("checking", "2026-12-11", -20_000, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-11", 20_000, null, { transferAccountId: "checking" })
      .assign("pay-card", "2026-12", 50_000)
      .target("pay-card", {
        kind: "targetBalanceByDate",
        amount: 0,
        cadence: null,
        cadenceFrequency: null,
        dueDate: isoDate("2027-04-01"),
      })
      .build();
    const january = targetFigures(facts, isoDate("2026-12-22"), yearMonth("2027-01"));
    expect(january.get("pay-card")).toMatchObject({
      overallFunded: 50_000,
      overallLeft: 150_000,
      needThisMonth: 37_500,
      percentageComplete: 25,
    });
  });

  it("leaves what was left over out of a refill's period that is still to begin, in the apps only (client goalOverallFunded)", () => {
    // Every two months, first due in January: February begins a period, with 100 left over.
    const facts = december(100_000, 0, {
      amount: 100_000,
      cadenceFrequency: 2,
      dueDate: isoDate("2027-01-31"),
    }).build();
    expect(figures(facts, "2026-12-22", "2027-02")).toMatchObject({
      underfunded: 0,
      apps: { underfunded: 50_000 },
    });
    expect(figures(facts, "2026-12-22", "2027-03")).toMatchObject({
      underfunded: 0,
      apps: { underfunded: 100_000 },
    });
    // February has begun: what January left counts in both.
    expect(figures(facts, "2027-02-01", "2027-03")).toMatchObject({
      underfunded: 0,
      apps: { underfunded: 0 },
    });
  });

  it("asks nothing when money is taken back from a refill already funded, whatever it spent (Lab L-186)", () => {
    const facts = december(150_000, 140_000, {
      amount: 100_000,
      dueDate: isoDate("2027-01-31"),
    })
      .assign("food", "2027-01", -20_000)
      .build();
    expect(figures(facts, "2026-12-22", "2027-01")).toMatchObject({
      overallFunded: 130_000,
      underfunded: 0,
    });
  });
});
