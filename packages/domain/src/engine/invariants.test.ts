import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isoDate, type IsoDate } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import { planFacts } from "./facts-builder.ts";
import { cardPlan, cashPlan, months } from "./plan-arbitraries.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-06-28");
const lastDay = (month: string): IsoDate => isoDate(`${month}-28`);

describe("money conservation (research R8 invariant)", () => {
  it("Σ available (payment categories aside) + available-to-budget = Σ budget-account balances", () => {
    fc.assert(
      fc.property(cashPlan, (facts) => {
        const figures = monthFigures(facts, today);
        for (const month of figures.months.filter((m) => months.includes(m.month))) {
          const available = [...month.categories.values()].reduce((sum, c) => sum + c.available, 0);
          const balances = accountBalances(facts, lastDay(month.month));
          const budget = ["checking", "savings"].reduce(
            (sum, id) => sum + (balances.get(id)?.total ?? 0),
            0,
          );
          expect(available + month.availableToBudget, month.month).toBe(budget);
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("money conservation with cards (research R8 H2/H3, YR-35)", () => {
  // Card spending and refunds move a category and the card's balance alike; a payment moves
  // cash and the card's balance; resetting cash overspending moves Ready to Assign. Only four
  // things move money between these and the payment categories, which are left out: money
  // assigned to a payment category; credit overspending reset to 0 at the next month (YR-1),
  // which no account balance follows; a payment's part beyond the card's debt, which reaches
  // Ready to Assign (L-38, L-45); and a payment category's cash overspending, which next
  // month's Ready to Assign covers (C-2).
  it("Σ non-payment available + available-to-budget + assigned to payment − earlier credit overspending + earlier payment cash overspending − payments beyond debt = cash + card balances", () => {
    fc.assert(
      fc.property(cardPlan, (facts) => {
        const figures = monthFigures(facts, today);
        let assignedToPayment = 0;
        let earlierCredit = 0;
        let earlierPaymentCash = 0;
        for (const month of figures.months.filter((m) => months.includes(m.month))) {
          const cells = [...month.categories.entries()];
          let available = 0;
          let credit = 0;
          let paymentCash = 0;
          for (const [id, c] of cells) {
            if (id.startsWith("pay-")) {
              assignedToPayment += c.assigned;
              paymentCash += c.cashOverspending;
            } else {
              available += c.available;
              credit += c.creditOverspending;
            }
          }
          const balances = accountBalances(facts, lastDay(month.month));
          const accounts = ["checking", "A", "B"].reduce(
            (sum, id) => sum + (balances.get(id)?.total ?? 0),
            0,
          );
          expect(
            available +
              month.availableToBudget +
              assignedToPayment -
              earlierCredit +
              earlierPaymentCash -
              paymentsBeyondDebt(facts, lastDay(month.month)),
            month.month,
          ).toBe(accounts);
          earlierCredit += credit;
          earlierPaymentCash += paymentCash;
        }
      }),
      { numRuns: 300 },
    );
  });
});

/**
 * What payments into the cards added beyond each card's debt up to `until`. A card's debt at a
 * payment counts every other amount of the payment's date and the payments before it that
 * date, as the engine orders a date (YR-35).
 */
function paymentsBeyondDebt(facts: PlanFacts, until: string): number {
  let beyond = 0;
  for (const [index, t] of facts.transactions.entries()) {
    if (t.date > until || t.amount <= 0 || t.transferAccountId !== "checking") continue;
    const balance = facts.transactions.reduce(
      (sum, o, i) =>
        o.accountId === t.accountId &&
        (o.date < t.date || (o.date === t.date && (o.transferAccountId === null || i < index)))
          ? sum + o.amount
          : sum,
      0,
    );
    beyond += Math.max(0, t.amount - Math.max(0, -balance));
  }
  return beyond;
}

describe("a fully funded card's payment category holds its debt (H2/H3, YR-35)", () => {
  // With every category funded, each purchase moves its whole amount, except what the card's
  // own credit covers; a refund takes back only the debt it pays (L-4, L-14, L-16). The
  // payment category then always holds exactly what the card owes.
  it("payment available = the card's debt, every month", () => {
    const funded = fc
      .array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          day: fc.integer({ min: 1, max: 28 }),
          amount: fc.integer({ min: -300_000, max: 100_000 }),
          category: fc.constantFrom("a", "b"),
          card: fc.constantFrom("A", "B"),
        }),
        { maxLength: 25 },
      )
      .map((spends) => {
        const b = planFacts("2026-01")
          .account("checking", "checking")
          .account("A", "creditCard")
          .account("B", "creditCard")
          .categoryNamed("a")
          .categoryNamed("b")
          .transaction("checking", "2026-01-01", 1_000_000_000, "rta");
        for (const month of months) b.assign("a", month, 10_000_000).assign("b", month, 10_000_000);
        for (const s of spends) {
          const date = `${months[s.m] ?? "2026-01"}-${String(s.day).padStart(2, "0")}`;
          b.transaction(s.card, date, s.amount, s.category);
        }
        return b.build();
      });
    fc.assert(
      fc.property(funded, (facts) => {
        const figures = monthFigures(facts, today);
        for (const month of figures.months.filter((m) => months.includes(m.month))) {
          const balances = accountBalances(facts, lastDay(month.month));
          for (const card of ["A", "B"]) {
            const debt = Math.max(0, 0 - (balances.get(card)?.total ?? 0));
            expect(month.categories.get(`pay-${card}`)?.available, `${card} ${month.month}`).toBe(
              debt,
            );
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
