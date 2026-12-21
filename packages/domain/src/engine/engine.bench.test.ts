import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import { scheduleFrequencies, type PlanFacts } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { ageOfMoney } from "./ageOfMoney.ts";
import { autoAssignOffers, autoAssignOptions, autoAssignProposal } from "./autoAssign.ts";
import { categoryAverages } from "./averages.ts";
import { availableBreakdown, readyToAssignBreakdown } from "./breakdowns.ts";
import { costToBeMe } from "./costToBeMe.ts";
import { planFacts } from "./facts-builder.ts";
import { loanInterest, loanPayoff, paymentForPayoffDate, unwrittenLoanEstimates } from "./loans.ts";
import { monthFigures } from "./monthFigures.ts";
import { reconciliationAdjustment } from "./reconciliation.ts";
import { dueOccurrences, upcoming } from "./schedules.ts";
import { targetFigures } from "./targets.ts";

/**
 * Plan's performance goal (plan.md, after SC-007 of feature 001): every Function this feature
 * adds, for one month of a plan the size of the larger real plan, in under 1 s; Age of Money
 * for all its months in under 1 s. The plan is synthetic (constitution VII): 6,000
 * transactions over 48 months, 13 accounts (three cards) and a loan, 100 categories, 78 of
 * them with a target, and 40 schedules across all 13 frequencies.
 */
function largePlan(): PlanFacts {
  const b = planFacts("2023-01");
  for (let a = 0; a < 13; a += 1) b.account(`acc${String(a)}`, a < 10 ? "checking" : "creditCard");
  b.account("loan", "personalLoan");
  for (let c = 0; c < 100; c += 1) b.categoryNamed(`cat${String(c)}`);
  for (let c = 0; c < 78; c += 1) b.target(`cat${String(c)}`, { amount: 100_000 + c * 1_000 });
  b.transaction("loan", "2023-01-01", -50_000_000, null, { debtTransactionType: "charge" });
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
    if (i < 48) {
      b.transaction("loan", `${String(year)}-${mm}-10`, 1_000_000, null, {
        debtTransactionType: "payment",
      });
    }
  }
  for (let m = 0; m < 48; m += 1) b.assign(`cat${String(m % 100)}`, monthAt(m), 500_000);
  const facts = b.build();
  return {
    ...facts,
    accounts: facts.accounts.map((a) =>
      a.id === "loan"
        ? {
            ...a,
            loanDetails: {
              interestRates: { [isoDate("2023-01-01")]: 12_000 },
              minimumPayments: { [isoDate("2023-01-01")]: money(1_000_000) },
              escrowAmounts: {},
            },
          }
        : a,
    ),
    scheduledTransactions: Array.from({ length: 40 }, (_, i) => ({
      id: `s${String(i)}`,
      planId: "plan",
      accountId: `acc${String(i % 10)}`,
      frequency: scheduleFrequencies[i % scheduleFrequencies.length] ?? "monthly",
      dateFirst: isoDate("2026-01-05"),
      dateNext: isoDate("2026-06-05"),
      amount: money(-50_000),
      payeeId: null,
      categoryId: `cat${String(i)}`,
      transferAccountId: null,
      memo: null,
      flagColor: null,
    })),
  };
}

function monthAt(offset: number): string {
  const year = 2023 + Math.floor(offset / 12);
  return `${String(year)}-${String((offset % 12) + 1).padStart(2, "0")}`;
}

/** The median of 20 runs after one warm-up, in milliseconds. */
function medianMs(run: () => unknown): number {
  run();
  const times: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  times.sort((x, y) => x - y);
  return ((times[9] ?? 0) + (times[10] ?? 0)) / 2;
}

describe("engine speed for feature 002 (plan.md performance goals)", { tags: ["bench"] }, () => {
  const facts = largePlan();
  const today = isoDate("2026-12-20");
  const month = yearMonth("2026-12");
  const figures = monthFigures(facts, today);
  const step = 10;
  const cases: readonly (readonly [string, () => unknown])[] = [
    ["targetFigures", () => targetFigures(facts, today, month)],
    ["costToBeMe", () => costToBeMe(facts, today)],
    ["upcoming", () => upcoming(facts, today, month)],
    ["dueOccurrences", () => dueOccurrences(facts, today)],
    ["readyToAssignBreakdown", () => readyToAssignBreakdown(figures, month)],
    ["availableBreakdown", () => availableBreakdown(figures, month, "cat1")],
    ["categoryAverages", () => categoryAverages(figures, month, step)],
    ["autoAssignOffers", () => autoAssignOffers(facts, { kind: "month" })],
    ...autoAssignOptions.map(
      (option) =>
        [
          `autoAssignProposal ${option}`,
          () => autoAssignProposal(facts, today, month, option, { kind: "month" }),
        ] as const,
    ),
    ["loanInterest", () => loanInterest(facts, "loan", month)],
    ["unwrittenLoanEstimates", () => unwrittenLoanEstimates(facts, "loan", today)],
    [
      "loanPayoff",
      () =>
        loanPayoff({
          balance: money(50_000_000),
          interestRate: 12_000,
          escrow: money(0),
          payment: money(1_000_000),
          firstMonth: month,
        }),
    ],
    [
      "paymentForPayoffDate",
      () =>
        paymentForPayoffDate({
          balance: money(50_000_000),
          interestRate: 12_000,
          escrow: money(0),
          firstMonth: month,
          payoffMonth: yearMonth("2031-12"),
          step,
        }),
    ],
    ["reconciliationAdjustment", () => reconciliationAdjustment(facts, "acc0", money(0), today)],
    ["ageOfMoney (every month)", () => ageOfMoney(facts, today)],
  ];

  it("gives every Function real work on this plan", () => {
    expect(targetFigures(facts, today, month).size).toBe(78);
    expect(dueOccurrences(facts, today).length).toBeGreaterThan(40);
    expect(upcoming(facts, today, month).size).toBeGreaterThan(0);
    expect(
      autoAssignProposal(facts, today, month, "underfunded", { kind: "month" }).changes.length,
    ).toBeGreaterThan(0);
    expect(loanInterest(facts, "loan", month).interest).toBeLessThan(0);
    expect([...ageOfMoney(facts, today).values()].some((age) => age !== null)).toBe(true);
  });

  it.each(cases)("%s in under one second", (_name, run) => {
    expect(medianMs(run)).toBeLessThan(1000);
  });
});
