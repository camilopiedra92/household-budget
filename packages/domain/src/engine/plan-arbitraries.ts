import fc from "fast-check";
import type { PlanFacts } from "../ontology/objects.ts";
import { planFacts } from "./facts-builder.ts";

// Random plans for the engine's property tests, January to June 2026.

export const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];

/**
 * An amount in milliunits on the test plans' step (two decimals): what a member can enter. Amounts
 * off the step reach a plan only through a migration (YR-74), where YNAB's own figures stop
 * agreeing with each other (YR-79), so they have tests of their own.
 */
export const cents = (min: number, max: number): fc.Arbitrary<number> =>
  fc.integer({ min: Math.ceil(min / 10), max: Math.floor(max / 10) }).map((n) => n * 10);

/** Any milliunit amount: off the step too, as a migration may carry (YR-74). */
export const milliunits = (min: number, max: number): fc.Arbitrary<number> =>
  fc.integer({ min, max });

type Amounts = (min: number, max: number) => fc.Arbitrary<number>;

/** A random cash-only plan: income, spending, uncategorised amounts, transfers, assignments. */
const cashPlanOf = (amount: Amounts): fc.Arbitrary<PlanFacts> =>
  fc
    .record({
      inflows: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          amount: amount(1, 500_000),
        }),
        { maxLength: 8 },
      ),
      spends: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          amount: amount(-400_000, 50_000),
          category: fc.constantFrom("a", "b", null, "loanPay"),
          account: fc.constantFrom("checking", "savings"),
        }),
        { maxLength: 20 },
      ),
      transfers: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          amount: amount(1, 100_000),
        }),
        { maxLength: 4 },
      ),
      assigns: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          category: fc.constantFrom("a", "b", "loanPay"),
          amount: amount(-100_000, 300_000),
        }),
        { maxLength: 10 },
      ),
    })
    .map((g) => {
      const b = planFacts("2026-01")
        .account("checking", "checking")
        .account("savings", "savings")
        .account("car", "autoLoan")
        .categoryNamed("a")
        .categoryNamed("b")
        .categoryNamed("loanPay");
      for (const i of g.inflows)
        b.transaction("checking", `${months[i.m] ?? "2026-01"}-02`, i.amount, "rta");
      for (const s of g.spends) {
        const date = `${months[s.m] ?? "2026-01"}-10`;
        // A loan payment is a categorised transfer to the loan account (Lab L-9).
        if (s.category === "loanPay") {
          b.transaction(s.account, date, -Math.abs(s.amount), "loanPay", {
            transferAccountId: "car",
          });
          b.transaction("car", date, Math.abs(s.amount), null, { transferAccountId: s.account });
        } else b.transaction(s.account, date, s.amount, s.category);
      }
      for (const t of g.transfers) {
        const date = `${months[t.m] ?? "2026-01"}-15`;
        b.transaction("checking", date, -t.amount, null, { transferAccountId: "savings" });
        b.transaction("savings", date, t.amount, null, { transferAccountId: "checking" });
      }
      const seen = new Set<string>();
      for (const a of g.assigns) {
        const k = `${a.category}|${String(a.m)}`;
        if (!seen.has(k) && a.amount !== 0)
          b.assign(a.category, months[a.m] ?? "2026-01", a.amount);
        seen.add(k);
      }
      return b.build();
    });

/** A random plan with two cards: spending and refunds on cards and cash, payments, assignments. */
const cardPlanOf = (amount: Amounts): fc.Arbitrary<PlanFacts> =>
  fc
    .record({
      inflows: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          amount: amount(1, 500_000),
        }),
        { maxLength: 6 },
      ),
      spends: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          day: fc.integer({ min: 1, max: 28 }),
          amount: amount(-300_000, 100_000),
          category: fc.constantFrom("a", "b", null),
          account: fc.constantFrom("checking", "A", "B"),
        }),
        { maxLength: 20 },
      ),
      payments: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          day: fc.integer({ min: 1, max: 28 }),
          amount: amount(1, 200_000),
          card: fc.constantFrom("A", "B"),
        }),
        { maxLength: 6 },
      ),
      assigns: fc.array(
        fc.record({
          m: fc.integer({ min: 0, max: 5 }),
          category: fc.constantFrom("a", "b", "pay-A"),
          amount: amount(-100_000, 300_000),
        }),
        { maxLength: 10 },
      ),
    })
    .map((g) => {
      const b = planFacts("2026-01")
        .account("checking", "checking")
        .account("A", "creditCard")
        .account("B", "creditCard")
        .categoryNamed("a")
        .categoryNamed("b");
      const day = (m: number, d: number) =>
        `${months[m] ?? "2026-01"}-${String(d).padStart(2, "0")}`;
      for (const i of g.inflows) b.transaction("checking", day(i.m, 1), i.amount, "rta");
      for (const s of g.spends) b.transaction(s.account, day(s.m, s.day), s.amount, s.category);
      for (const p of g.payments) {
        b.transaction("checking", day(p.m, p.day), -p.amount, null, { transferAccountId: p.card });
        b.transaction(p.card, day(p.m, p.day), p.amount, null, { transferAccountId: "checking" });
      }
      const seen = new Set<string>();
      for (const a of g.assigns) {
        const k = `${a.category}|${String(a.m)}`;
        if (!seen.has(k) && a.amount !== 0)
          b.assign(a.category, months[a.m] ?? "2026-01", a.amount);
        seen.add(k);
      }
      return b.build();
    });

/** The plans on the step, for the invariants that tie category figures to account balances (YR-79). */
export const cashPlan = cashPlanOf(cents);
export const cardPlan = cardPlanOf(cents);
/** The plans with any milliunit, for the rules that hold off the step too. */
export const cashPlanAnyAmount = cashPlanOf(milliunits);
export const cardPlanAnyAmount = cardPlanOf(milliunits);
