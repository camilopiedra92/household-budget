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
import { incomeVsExpense, netWorth, spendingBreakdown, spendingTrends } from "./reports.ts";
import { stateOf } from "./state.ts";
import { applyChanges } from "../actions/apply-changes.ts";
import { runAction } from "../actions/define.ts";
import { importTransactions } from "../actions/imports.ts";
import { recordTransaction } from "../actions/transactions.ts";
import { undoOperation, type UndoState } from "../actions/undo.ts";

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

/** A UUID for the Actions, which take no other id (test helper, as in the Action tests). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

/**
 * Plan's performance goals for feature 003 (plan.md): a 1,000-row import in under 1 s, each
 * report over 12 months of the large plan in under 1 s, and an undo in under 100 ms.
 */
// medianMs runs a step 21 times: at the 1 s goal that is 21 s, past vitest's 5 s default.
describe(
  "engine speed for feature 003 (plan.md performance goals)",
  { tags: ["bench"], timeout: 30_000 },
  () => {
    const account = uuid(1);
    const base = largePlan();
    const facts = {
      ...base,
      accounts: [...base.accounts, { ...base.accounts[0], id: account }],
    } as PlanFacts;
    const today = isoDate("2026-12-20");
    const range = { from: yearMonth("2026-01"), to: yearMonth("2026-12") };
    const state = stateOf(facts, today, "person-1");
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      transactionId: uuid(1000 + i),
      payeeId: uuid(3000 + i),
      date: `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 20)).padStart(2, "0")}`,
      amount: -1_000 - i * 10,
      payeeText: `SHOP ${String(i % 50)}`,
    }));
    const importing = { accountId: account, rows, includeBeforeReconciled: true };
    const entered = runAction(recordTransaction, state, {
      transactionId: uuid(9000),
      accountId: account,
      date: "2026-12-01",
      amount: -5_000,
      cleared: "cleared",
      approved: true,
    });
    if (!entered.ok) throw new Error(entered.error.message);
    const undoState: UndoState = {
      ...applyChanges(state, entered.changes),
      history: [
        {
          id: uuid(9001),
          action: "recordTransaction",
          actor: "person-1",
          groupId: null,
          undoes: null,
          changes: entered.changes,
        },
      ],
    };
    const undoing = { target: uuid(9001), at: "2026-12-20T12:00:00.000Z" };

    it("gives each step real work on this plan", () => {
      const imported = runAction(importTransactions, state, importing);
      if (!imported.ok) throw new Error(`${imported.error.code}: ${imported.error.message}`);
      expect(imported.changes.filter((c) => c.type === "Transaction")).toHaveLength(1000);
      expect(spendingBreakdown(facts, range).spending.length).toBeGreaterThan(0);
      expect(runAction(undoOperation, undoState, undoing).ok).toBe(true);
    });

    it.each([
      ["importTransactions (1,000 rows)", () => runAction(importTransactions, state, importing)],
      ["incomeVsExpense (12 months)", () => incomeVsExpense(facts, range)],
      ["spendingBreakdown (12 months)", () => spendingBreakdown(facts, range)],
      ["spendingTrends (12 months)", () => spendingTrends(facts, range)],
      ["netWorth (12 months)", () => netWorth(facts, range, today)],
    ] as const)("%s in under one second", (_name, run) => {
      expect(medianMs(run)).toBeLessThan(1000);
    });

    it("undoes a step in under 100 ms", () => {
      expect(medianMs(() => runAction(undoOperation, undoState, undoing))).toBeLessThan(100);
    });
  },
);
