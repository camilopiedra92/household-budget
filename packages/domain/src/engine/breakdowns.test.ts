import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { money, sum } from "../money/money.ts";
import { notImported, type PlanFacts, type RowOf } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { availableBreakdown, readyToAssignBreakdown } from "./breakdowns.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";
import { cardPlanAnyAmount, cashPlanAnyAmount } from "./plan-arbitraries.ts";

const today = isoDate("2026-12-14");
const line = (amount: number) => ({ amount, applies: amount !== 0 });

describe("Ready to Assign broken down (T022, FR-001, research R13)", () => {
  // November: 1,000 in, 300 assigned, 50 spent unassigned (cash overspending). December: 200
  // in on checking, 30 in on a card that owes nothing, 100 assigned, and 40 assigned in January.
  const facts = planFacts("2026-11")
    .account("checking", "checking")
    .account("card", "creditCard")
    .categoryNamed("a")
    .categoryNamed("b")
    .transaction("checking", "2026-11-01", 1_000_000, "rta")
    .assign("a", "2026-11", 300_000)
    .transaction("checking", "2026-11-10", -50_000, "b")
    .transaction("checking", "2026-12-01", 200_000, "rta")
    .transaction("card", "2026-12-02", 30_000, "rta")
    .assign("a", "2026-12", 100_000)
    .assign("a", "2027-01", 40_000)
    .build();

  it("gives every line, adding up to Ready to Assign (US4-AS1, The Plan Header)", () => {
    const figures = monthFigures(facts, today);
    const breakdown = readyToAssignBreakdown(figures, yearMonth("2026-12"));
    expect(breakdown).toEqual({
      leftOverFromLastMonth: line(700_000),
      readyToAssignInflows: line(230_000),
      inflowFromDebtAccounts: line(0),
      cashOverspendingLastMonth: line(-50_000),
      assignedThisMonth: line(-100_000),
      assignedInFuture: line(-40_000),
      readyToAssign: 740_000,
    });
    expect(figures.months.find((m) => m.month === "2026-12")?.readyToAssign).toBe(740_000);
  });

  it("marks a zero line as not applying (US4-AS2, Lab plan 2026-12-12)", () => {
    const breakdown = readyToAssignBreakdown(monthFigures(facts, today), yearMonth("2027-01"));
    expect(breakdown).toEqual({
      leftOverFromLastMonth: line(780_000),
      readyToAssignInflows: line(0),
      inflowFromDebtAccounts: line(0),
      cashOverspendingLastMonth: line(0),
      assignedThisMonth: line(-40_000),
      assignedInFuture: line(0),
      readyToAssign: 740_000,
    });
    expect(Object.is(breakdown.cashOverspendingLastMonth.amount, 0)).toBe(true);
    expect(Object.is(breakdown.assignedInFuture.amount, 0)).toBe(true);
  });

  it("counts assigned in future only while both it and the month's total are positive (R13)", () => {
    const short = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 150_000)
      .assign("a", "2027-01", 40_000)
      .build();
    expect(
      readyToAssignBreakdown(monthFigures(short, today), yearMonth("2026-12")).assignedInFuture,
    ).toEqual(line(0));
    const partly = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 70_000)
      .assign("a", "2027-01", 40_000)
      .build();
    expect(readyToAssignBreakdown(monthFigures(partly, today), yearMonth("2026-12"))).toMatchObject(
      { assignedInFuture: line(-30_000), readyToAssign: 0 },
    );
  });

  // YNAB's web app lists income onto a card with every other amount filed to Ready to Assign,
  // and showed no line for debt accounts (Lab L-101, 2026-12-14).
  it("files income beyond a card's debt with the Ready to Assign inflows (YR-8, Lab L-101)", () => {
    // The card owes 5 from the same date's spending: 20 in pays it, and 15 is income.
    const card = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("x")
      .transaction("card", "2026-12-12", 20_000, "rta")
      .transaction("card", "2026-12-12", -5_000, "x")
      .build();
    expect(readyToAssignBreakdown(monthFigures(card, today), yearMonth("2026-12"))).toMatchObject({
      readyToAssignInflows: line(15_000),
      readyToAssign: 15_000,
    });
  });
});

describe("the inflow from debt accounts line (US8-AS1, C-16 settled by Lab L-118, YR-73)", () => {
  // A card owing 200 from November's spending, a card owing nothing, a loan and checking.
  const base = () =>
    planFacts("2026-11")
      .account("checking", "checking")
      .account("owing", "creditCard")
      .account("clear", "creditCard")
      .account("loan", "mortgage")
      .categoryNamed("x")
      .transaction("owing", "2026-11-05", -200_000, "x");
  const lines = (facts: PlanFacts) =>
    readyToAssignBreakdown(monthFigures(facts, today), yearMonth("2026-12"));

  it("holds a cash advance and a payment beyond a card's debt", () => {
    const advance = base()
      .transaction("owing", "2026-12-03", -2_180, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-12-03", 2_180, null, { transferAccountId: "owing" })
      .build();
    expect(lines(advance)).toMatchObject({
      inflowFromDebtAccounts: line(2_180),
      readyToAssignInflows: line(0),
    });
    const beyond = base()
      .transaction("checking", "2026-12-03", -1_180, null, { transferAccountId: "clear" })
      .transaction("clear", "2026-12-03", 1_180, null, { transferAccountId: "checking" })
      .build();
    expect(lines(beyond)).toMatchObject({
      inflowFromDebtAccounts: line(1_180),
      readyToAssignInflows: line(0),
    });
  });

  it("leaves a loan draw filed to Ready to Assign on the inflows line, and card income in debt on neither", () => {
    const draw = base()
      .transaction("loan", "2026-12-03", -3_180, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-12-03", 3_180, "rta", { transferAccountId: "loan" })
      .build();
    expect(lines(draw)).toMatchObject({
      inflowFromDebtAccounts: line(0),
      readyToAssignInflows: line(3_180),
    });
    const income = base().transaction("owing", "2026-12-03", 1_180, "rta").build();
    expect(lines(income)).toMatchObject({
      inflowFromDebtAccounts: line(0),
      readyToAssignInflows: line(0),
    });
  });
});

describe("a category's available broken down (T023, FR-002, research R13)", () => {
  // November: a gets 100 and spends 30 (70 left over); b spends 50 unassigned (overspent).
  // December: a gets 50, spends 20 in cash and 15 on a card the plan funds.
  const facts = planFacts("2026-11")
    .account("checking", "checking")
    .account("card", "creditCard")
    .categoryNamed("a")
    .categoryNamed("b")
    .transaction("checking", "2026-11-01", 1_000_000, "rta")
    .assign("a", "2026-11", 100_000)
    .transaction("checking", "2026-11-05", -30_000, "a")
    .transaction("checking", "2026-11-06", -50_000, "b")
    .assign("a", "2026-12", 50_000)
    .transaction("checking", "2026-12-05", -20_000, "a")
    .transaction("card", "2026-12-06", -15_000, "a")
    .build();
  const figures = monthFigures(facts, today);

  it("gives cash left over, assigned, cash and credit spending, adding up (US4-AS3)", () => {
    expect(availableBreakdown(figures, yearMonth("2026-12"), "a")).toEqual({
      kind: "spending",
      cashLeftOver: 70_000,
      assignedThisMonth: 50_000,
      cashSpending: -20_000,
      creditSpending: -15_000,
      available: 85_000,
    });
  });

  it("carries no cash left over from an overspent month (YR-1)", () => {
    expect(availableBreakdown(figures, yearMonth("2026-12"), "b")).toMatchObject({
      cashLeftOver: 0,
      available: 0,
    });
  });

  // YNAB's inspector shows a payment category's Funded Spending and Payments Made (Lab L-101,
  // 2026-12-14); Payments Made is minus the month's on-budget transfers into the card (client
  // `paymentsMadeThisMonth`).
  it("shows a card payment category's funded spending and payments made (Lab L-101)", () => {
    expect(availableBreakdown(figures, yearMonth("2026-12"), "pay-card")).toEqual({
      kind: "payment",
      cashLeftOver: 0,
      assignedThisMonth: 0,
      fundedSpending: 15_000,
      paymentsMade: 0,
      available: 15_000,
    });
    const paid = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 40_000)
      .transaction("card", "2026-12-06", -40_000, "a")
      .transaction("checking", "2026-12-10", -25_000, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-10", 25_000, null, { transferAccountId: "checking" })
      // Money out of the card is no payment: only transfers into it count.
      .transaction("card", "2026-12-12", -5_000, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-12-12", 5_000, null, { transferAccountId: "card" })
      .build();
    expect(availableBreakdown(monthFigures(paid, today), yearMonth("2026-12"), "pay-card")).toEqual(
      {
        kind: "payment",
        cashLeftOver: 0,
        assignedThisMonth: 0,
        fundedSpending: 40_000,
        paymentsMade: -25_000,
        available: 15_000,
      },
    );
  });
});

describe("a card payment category's lines (US8-AS1, Lab L-118, YR-73)", () => {
  it("leaves a card-to-card payment out of Funded Spending and a tracking payment out of both", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .account("other", "creditCard")
      .account("tracking", "otherAsset")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 10_000)
      .transaction("card", "2026-12-02", -10_000, "a")
      .transaction("tracking", "2026-12-05", -1_190, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-05", 1_190, null, { transferAccountId: "tracking" })
      .transaction("other", "2026-12-06", -1_290, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-06", 1_290, null, { transferAccountId: "other" })
      .transaction("checking", "2026-12-07", -1_390, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-07", 1_390, null, { transferAccountId: "checking" })
      .build();
    const figures = monthFigures(facts, today);
    const activity = figures.months
      .find((m) => m.month === "2026-12")
      ?.categories.get("pay-card")?.activity;
    expect(availableBreakdown(figures, yearMonth("2026-12"), "pay-card")).toMatchObject({
      kind: "payment",
      fundedSpending: (activity ?? 0) + 1_390,
      paymentsMade: -2_680,
    });
  });
});

describe("a payment held as a split part on the card (YR-56, YR-10)", () => {
  it("counts a transfer part into the card in Payments Made", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 10_000)
      .transaction("card", "2026-12-02", -10_000, "a")
      .transaction("checking", "2026-12-05", -3_000, null, { transferAccountId: "card" })
      .transaction("card", "2026-12-05", 4_000, null, { id: "split" })
      .split("split", [
        { amount: 3_000, category: null, transferAccountId: "checking" },
        { amount: 1_000, category: "a" },
      ])
      .build();
    expect(
      availableBreakdown(monthFigures(facts, today), yearMonth("2026-12"), "pay-card"),
    ).toMatchObject({
      paymentsMade: -3_000,
    });
  });
});

describe("the breakdowns add up (SC-004, research R13)", () => {
  // Card plans gain income filed to Ready to Assign on the cards, which the inflows line carries.
  const withCardIncome = fc
    .tuple(
      cardPlanAnyAmount,
      fc.array(
        fc.record({
          card: fc.constantFrom("A", "B"),
          month: fc.constantFrom("2026-01", "2026-03", "2026-05"),
          amount: fc.integer({ min: -50_000, max: 150_000 }),
        }),
        { maxLength: 4 },
      ),
    )
    .map(([facts, incomes]): PlanFacts => ({
      ...facts,
      transactions: [
        ...facts.transactions,
        ...incomes.map((i, n): RowOf<"Transaction"> => ({
          id: `income${String(n)}`,
          planId: facts.plan.id,
          accountId: i.card,
          date: isoDate(`${i.month}-20`),
          amount: money(i.amount),
          payeeId: null,
          categoryId: "rta",
          transferAccountId: null,
          transferTransactionId: null,
          memo: null,
          cleared: "cleared",
          approved: true,
          debtTransactionType: null,
          flagColor: null,
          ...notImported,
        })),
      ],
    }));

  it("gives Ready to Assign's lines summing to it, every month", () => {
    fc.assert(
      fc.property(fc.oneof(cashPlanAnyAmount, withCardIncome), (facts) => {
        const figures = monthFigures(facts, today);
        for (const { month, readyToAssign } of figures.months) {
          const { readyToAssign: total, ...lines } = readyToAssignBreakdown(figures, month);
          expect(total, month).toBe(readyToAssign);
          expect(
            sum(
              Object.values(lines).map((l) => l.amount),
              "lines",
            ),
            month,
          ).toBe(total);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("gives each category's lines summing to its available, every month", () => {
    fc.assert(
      fc.property(fc.oneof(cashPlanAnyAmount, withCardIncome), (facts) => {
        const figures = monthFigures(facts, today);
        for (const { month, categories } of figures.months) {
          for (const [id, { available }] of categories) {
            const b = availableBreakdown(figures, month, id);
            const lines =
              b.kind === "payment"
                ? [b.cashLeftOver, b.assignedThisMonth, b.fundedSpending, b.paymentsMade]
                : [b.cashLeftOver, b.assignedThisMonth, b.cashSpending, b.creditSpending];
            expect(b.available, `${month} ${id}`).toBe(available);
            expect(sum(lines, "lines"), `${month} ${id}`).toBe(available);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
