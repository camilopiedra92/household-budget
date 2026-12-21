import { describe, expect, it } from "vitest";
import { isoDate, yearMonth } from "../time/time.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { accountBalances } from "./accountBalances.ts";
import { planFacts } from "./facts-builder.ts";
import {
  incomeVsExpense,
  netWorth,
  resolveRange,
  spendingBreakdown,
  spendingTrends,
  type RangeChoice,
} from "./reports.ts";

const today = isoDate("2026-12-21");

const payee = (id: string, kind: RowOf<"Payee">["kind"] = "standard"): RowOf<"Payee"> => ({
  id,
  planId: "plan",
  name: id,
  transferAccountId: null,
  hidden: false,
  kind,
  renameOnImport: true,
  categorization: "history",
  defaultCategoryId: null,
});
const withPayees = (facts: PlanFacts, payees: readonly RowOf<"Payee">[]): PlanFacts => ({
  ...facts,
  payees: [...facts.payees, ...payees],
});
const interest = (facts: PlanFacts): PlanFacts => ({
  ...facts,
  categories: [
    ...facts.categories,
    {
      id: "cci",
      planId: "plan",
      groupId: "group",
      name: "Credit Card Interest",
      hidden: false,
      sortOrder: 9,
      kind: "creditCardInterest",
      linkedAccountId: null,
      note: null,
      deleted: false,
    },
  ],
});
const months = (from: string, to: string) => ({ from: yearMonth(from), to: yearMonth(to) });
const range = (choice: RangeChoice, first = "2024-05") =>
  resolveRange(choice, yearMonth(first), today);

describe("resolveRange (FR-010, Lab L-121)", () => {
  it("ends each rolling preset at the current month", () => {
    expect(range({ preset: "thisMonth" })).toEqual({ from: "2026-12", to: "2026-12" });
    expect(range({ preset: "last3" })).toEqual({ from: "2026-10", to: "2026-12" });
    expect(range({ preset: "last6" })).toEqual({ from: "2026-07", to: "2026-12" });
    expect(range({ preset: "last12" })).toEqual({ from: "2026-01", to: "2026-12" });
    expect(range({ preset: "yearToDate" })).toEqual({ from: "2026-01", to: "2026-12" });
  });

  it("takes the previous calendar year for lastYear, and the plan's first month on for allDates", () => {
    expect(range({ preset: "lastYear" })).toEqual({ from: "2025-01", to: "2025-12" });
    expect(range({ preset: "allDates" })).toEqual({ from: "2024-05", to: "2026-12" });
  });

  it("starts no range before the plan's first month; one wholly before it is the first month alone", () => {
    expect(range({ preset: "last6" }, "2026-10")).toEqual({ from: "2026-10", to: "2026-12" });
    expect(range({ preset: "lastYear" }, "2026-10")).toEqual({ from: "2026-10", to: "2026-10" });
    expect(range({ from: yearMonth("2023-01"), to: yearMonth("2024-02") })).toEqual({
      from: "2024-05",
      to: "2024-05",
    });
  });

  it("keeps a custom range, and refuses one that ends before it starts (range.invalid)", () => {
    expect(range({ from: yearMonth("2025-03"), to: yearMonth("2025-08") })).toEqual({
      from: "2025-03",
      to: "2025-08",
    });
    expect(range({ from: yearMonth("2025-08"), to: yearMonth("2025-03") })).toMatchObject({
      code: "range.invalid",
    });
  });
});

describe("incomeVsExpense (FR-007, [IVE])", () => {
  it("counts every Ready to Assign amount as income by payee, a reconciliation adjustment too (US2-AS1)", () => {
    const facts = withPayees(
      planFacts("2026-10")
        .account("checking", "checking")
        .transaction("checking", "2026-12-01", 3_000_000, "rta", { payeeId: "employer" })
        .transaction("checking", "2026-12-05", -40_000, "rta", { payeeId: "adjust" })
        .build(),
      [payee("employer"), payee("adjust", "reconciliationAdjustment")],
    );
    const report = incomeVsExpense(facts, months("2026-12", "2026-12"));
    expect(report.income.map((l) => [l.id, l.total])).toEqual([
      ["adjust", -40_000],
      ["employer", 3_000_000],
    ]);
    expect(report.totalIncome.total).toBe(2_960_000);
  });

  it("nets a refund into its category, never income (US2-AS2)", () => {
    const facts = planFacts("2026-10")
      .account("checking", "checking")
      .categoryNamed("clothing")
      .transaction("checking", "2026-12-02", -120_000, "clothing")
      .transaction("checking", "2026-12-09", 20_000, "clothing")
      .build();
    const report = incomeVsExpense(facts, months("2026-12", "2026-12"));
    expect(
      report.expenses.map((g) => [
        g.groupId,
        g.categories.map((c) => [c.id, c.total]),
        g.total.total,
      ]),
    ).toEqual([["group", [["clothing", -100_000]], -100_000]]);
    expect(report.income).toEqual([]);
  });

  it("leaves out card payments, starting balances and tracking activity; a transfer to tracking counts on the budget side (US2-AS3, L-121)", () => {
    const facts = withPayees(
      planFacts("2026-10")
        .account("checking", "checking")
        .account("card", "creditCard")
        .account("house", "otherAsset")
        .categoryNamed("home")
        .transaction("checking", "2026-12-01", 500_000, "rta", { payeeId: "opening" })
        .transaction("card", "2026-12-01", -80_000, null, { payeeId: "opening" })
        .transaction("checking", "2026-12-03", -50_000, null, { transferAccountId: "card" })
        .transaction("card", "2026-12-03", 50_000, null, { transferAccountId: "checking" })
        .transaction("house", "2026-12-04", 9_000_000, null)
        .transaction("house", "2026-12-05", -10_000, null, { transferAccountId: "checking" })
        .transaction("checking", "2026-12-05", 10_000, null, { transferAccountId: "house" })
        .transaction("checking", "2026-12-06", -30_000, "home", { transferAccountId: "house" })
        .transaction("house", "2026-12-06", 30_000, null, { transferAccountId: "checking" })
        .build(),
      [payee("opening", "startingBalance")],
    );
    const report = incomeVsExpense(facts, months("2026-12", "2026-12"));
    expect(report.income).toEqual([]);
    // An uncategorised transfer between a budget account and a tracking one counts on the budget
    // side under Uncategorized, as the categoryFlows put it (L-121: −500.00 to a loan was there).
    expect(report.uncategorized.total).toBe(10_000);
    expect(report.totalExpenses.total).toBe(-20_000);
  });

  it("gives a column per month, the average as the exact quotient, and the total; net in each (US2-AS4, US2-AS6, L-121)", () => {
    const facts = planFacts("2026-10")
      .account("cash", "cash")
      .categoryNamed("e")
      .transaction("cash", "2026-10-10", -10_000, "e")
      .transaction("cash", "2026-11-10", -20_000, "e")
      .transaction("cash", "2026-12-21", -5_000, "e")
      .transaction("cash", "2026-12-01", 100_000, "rta")
      .build();
    const report = incomeVsExpense(facts, months("2026-10", "2026-12"));
    expect(report.months).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(report.totalExpenses).toEqual({
      id: null,
      months: [-10_000, -20_000, -5_000],
      average: { num: -35_000n, den: 3n },
      total: -35_000,
    });
    expect(report.netIncome).toEqual({
      id: null,
      months: [-10_000, -20_000, 95_000],
      average: { num: 65_000n, den: 3n },
      total: 65_000,
    });
  });

  it("puts uncategorised amounts in one row and leaves the Credit Card Interest category out (FR-007, L-110)", () => {
    const facts = interest(
      planFacts("2026-10")
        .account("card", "creditCard")
        .transaction("card", "2026-12-01", -7_000, null)
        .transaction("card", "2026-12-02", -1_100, "cci")
        .build(),
    );
    const report = incomeVsExpense(facts, months("2026-12", "2026-12"));
    expect(report.uncategorized.total).toBe(-7_000);
    expect(report.expenses).toEqual([]);
    expect(report.totalExpenses.total).toBe(-7_000);
  });

  it("filters by account and by category (FR-007)", () => {
    const facts = planFacts("2026-10")
      .account("cash", "cash")
      .account("checking", "checking")
      .categoryNamed("a")
      .categoryNamed("b")
      .transaction("cash", "2026-12-01", -1_000, "a")
      .transaction("checking", "2026-12-01", -2_000, "a")
      .transaction("checking", "2026-12-01", -4_000, "b")
      .build();
    const range = months("2026-12", "2026-12");
    expect(incomeVsExpense(facts, range, { accountIds: ["checking"] }).totalExpenses.total).toBe(
      -6_000,
    );
    expect(incomeVsExpense(facts, range, { categoryIds: ["a"] }).totalExpenses.total).toBe(-3_000);
  });
});

describe("spendingBreakdown and spendingTrends (FR-008, [SB], [TRENDS])", () => {
  /** November and December: a, b and hidden d spend, c is refunded past its spending, e is idle. */
  const facts = (): PlanFacts => {
    const built = interest(
      planFacts("2026-10")
        .account("checking", "checking")
        .account("card", "creditCard")
        .categoryNamed("a")
        .categoryNamed("b")
        .categoryNamed("c")
        .categoryNamed("d")
        .categoryNamed("e")
        .transaction("checking", "2026-11-03", -25_000, "a")
        .transaction("checking", "2026-12-03", -25_000, "a")
        .transaction("checking", "2026-11-04", -10_000, "b")
        .transaction("card", "2026-12-04", -10_000, "b")
        .transaction("checking", "2026-11-05", -5_000, "c")
        .transaction("checking", "2026-12-05", 15_000, "c")
        .transaction("checking", "2026-12-06", -1_000, "d")
        .transaction("card", "2026-12-07", -7_000, null)
        .transaction("card", "2026-12-08", -3_000, "cci")
        .transaction("checking", "2026-12-01", 100_000, "rta")
        .build(),
    );
    return {
      ...built,
      categories: built.categories.map((c) => (c.id === "d" ? { ...c, hidden: true } : c)),
    };
  };
  const range = months("2026-11", "2026-12");

  it("ranks spending by share, uncategorised included, and lists inflow-exceeding categories apart (US2-AS5)", () => {
    const report = spendingBreakdown(facts(), range);
    expect(report.spending.map((l) => [l.id, l.groupId, l.total, l.share])).toEqual([
      ["a", "group", -50_000, 6410],
      ["b", "group", -20_000, 2564],
      ["uncategorized", null, -7_000, 898],
      ["d", "group", -1_000, 128],
    ]);
    expect(report.spending[0]?.months).toEqual([-25_000, -25_000]);
    expect(report.totalSpending.total).toBe(-78_000);
    expect(report.positiveInflow.map((l) => [l.id, l.total])).toEqual([["c", 10_000]]);
  });

  it("gives Trends by group and category per month, inflows netted into the month, uncategorised left out (US2-AS8, L-110)", () => {
    const report = spendingTrends(facts(), range);
    expect(report.months).toEqual(["2026-11", "2026-12"]);
    expect(
      report.groups.map((g) => [g.groupId, g.categories.map((c) => [c.id, c.months])]),
    ).toEqual([
      [
        "group",
        [
          ["a", [-25_000, -25_000]],
          ["b", [-10_000, -10_000]],
          ["c", [-5_000, 15_000]],
          ["d", [0, -1_000]],
        ],
      ],
    ]);
    expect(report.total).toEqual({
      id: null,
      months: [-40_000, -21_000],
      average: { num: -30_500n, den: 1n },
      total: -61_000,
    });
  });

  it("filters both by account and by category (FR-008)", () => {
    expect(
      spendingBreakdown(facts(), range, { accountIds: ["card"] }).spending.map((l) => l.id),
    ).toEqual(["b", "uncategorized"]);
    expect(spendingTrends(facts(), range, { categoryIds: ["a", "c"] }).total.total).toBe(-40_000);
  });
});

describe("netWorth (FR-009, [NW], L-111)", () => {
  const facts = (): PlanFacts =>
    planFacts("2026-10")
      .account("checking", "checking")
      .account("card", "creditCard")
      .account("house", "otherAsset")
      .account("mortgage", "mortgage")
      .transaction("checking", "2026-10-01", 1_000_000, "rta")
      .transaction("card", "2026-10-05", -200_000, null)
      .transaction("house", "2026-11-01", 90_000_000, null)
      .transaction("mortgage", "2026-11-01", -70_000_000, null)
      .transaction("checking", "2026-12-02", -1_500_000, null)
      .transaction("checking", "2026-12-30", 900_000, "rta")
      .build();

  it("gives assets, debts and net at each month end, tracking and loans included, each account by its balance's sign (US2-AS7)", () => {
    const report = netWorth(facts(), months("2026-10", "2026-11"), isoDate("2026-12-21"));
    expect(report.months).toEqual(["2026-10", "2026-11"]);
    expect(report.assets).toEqual([1_000_000, 91_000_000]);
    expect(report.debts).toEqual([-200_000, -70_200_000]);
    expect(report.net).toEqual([800_000, 20_800_000]);
    expect(report.accounts.map((a) => [a.id, a.balances])).toEqual([
      ["checking", [1_000_000, 1_000_000]],
      ["card", [-200_000, -200_000]],
      ["house", [0, 90_000_000]],
      ["mortgage", [0, -70_000_000]],
    ]);
  });

  it("takes the current month at today, and an account overdrawn counts among the debts (US2-AS7, L-111)", () => {
    const report = netWorth(facts(), months("2026-12", "2026-12"), isoDate("2026-12-21"));
    expect(report.assets).toEqual([90_000_000]);
    expect(report.debts).toEqual([-70_700_000]);
    expect(report.net).toEqual([19_300_000]);
  });

  it("equals the sum of accountBalances at each month end, and filters by account (FR-009)", () => {
    const plan = facts();
    const balances = accountBalances(plan, isoDate("2026-11-30"));
    const sum = [...balances.values()].reduce((acc, b) => acc + b.total, 0);
    expect(netWorth(plan, months("2026-11", "2026-11"), isoDate("2026-12-21")).net).toEqual([sum]);
    const card = netWorth(plan, months("2026-11", "2026-11"), isoDate("2026-12-21"), {
      accountIds: ["card", "house"],
    });
    expect([card.assets, card.debts, card.net]).toEqual([[90_000_000], [-200_000], [89_800_000]]);
  });

  it("counts a loan's estimates not yet written, as YNAB's client writes them on load (L-121, YR-80)", () => {
    // Opened in November at 10,000.00 and 12%, paid 300.00 in December: December's interest
    // estimate is −100.00 (US6-AS1), unwritten until the household opens the plan.
    const built = planFacts("2026-11")
      .account("loan", "personalLoan")
      .transaction("loan", "2026-11-05", -10_000_000, null, {
        payeeId: "starting",
        debtTransactionType: "charge",
      })
      .transaction("loan", "2026-12-10", 300_000, null, { debtTransactionType: "payment" })
      .build();
    const facts = withPayees(
      {
        ...built,
        accounts: built.accounts.map((a) => ({
          ...a,
          loanDetails: {
            interestRates: { [isoDate("2026-11-01")]: 12_000 },
            minimumPayments: {},
            escrowAmounts: {},
          },
        })),
      },
      [payee("starting", "startingBalance")],
    );
    const report = netWorth(facts, months("2026-11", "2026-12"), isoDate("2026-12-21"));
    expect(report.accounts).toEqual([{ id: "loan", balances: [-10_000_000, -9_800_000] }]);
  });

  it("counts a closed account with its balance (US2-AS7, L-111)", () => {
    const built = planFacts("2026-10")
      .account("old", "checking")
      .transaction("old", "2026-12-01", -1_170, null)
      .build();
    const closed = { ...built, accounts: built.accounts.map((a) => ({ ...a, closed: true })) };
    const report = netWorth(closed, months("2026-12", "2026-12"), isoDate("2026-12-21"));
    expect([report.debts, report.net]).toEqual([[-1_170], [-1_170]]);
  });
});

describe("spendingTrends and tracking accounts (US2-AS8, [TRENDS])", () => {
  it("counts only a categorised transfer from a budget account to a tracking one", () => {
    const facts = planFacts("2026-10")
      .account("checking", "checking")
      .account("house", "otherAsset")
      .categoryNamed("home")
      .transaction("checking", "2026-12-02", -30_000, "home", { transferAccountId: "house" })
      .transaction("house", "2026-12-02", 30_000, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-12-03", -10_000, null, { transferAccountId: "house" })
      .transaction("house", "2026-12-03", 10_000, null, { transferAccountId: "checking" })
      .transaction("house", "2026-12-04", -999, "home")
      .build();
    const report = spendingTrends(facts, months("2026-12", "2026-12"));
    expect(report.groups.map((g) => g.categories.map((c) => [c.id, c.total]))).toEqual([
      [["home", -30_000]],
    ]);
    expect(report.total.total).toBe(-30_000);
  });
});
