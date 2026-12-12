import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isoDate, type IsoDate } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { planFacts } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

const today = isoDate("2026-06-28");
const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
const lastDay = (month: string): IsoDate => isoDate(`${month}-28`);

/** A random cash-only plan: income, spending, uncategorised amounts, transfers, assignments. */
const cashPlan = fc
  .record({
    inflows: fc.array(
      fc.record({
        m: fc.integer({ min: 0, max: 5 }),
        amount: fc.integer({ min: 1, max: 500_000 }),
      }),
      { maxLength: 8 },
    ),
    spends: fc.array(
      fc.record({
        m: fc.integer({ min: 0, max: 5 }),
        amount: fc.integer({ min: -400_000, max: 50_000 }),
        category: fc.constantFrom("a", "b", null, "loanPay"),
        account: fc.constantFrom("checking", "savings"),
      }),
      { maxLength: 20 },
    ),
    transfers: fc.array(
      fc.record({
        m: fc.integer({ min: 0, max: 5 }),
        amount: fc.integer({ min: 1, max: 100_000 }),
      }),
      { maxLength: 4 },
    ),
    assigns: fc.array(
      fc.record({
        m: fc.integer({ min: 0, max: 5 }),
        category: fc.constantFrom("a", "b", "loanPay"),
        amount: fc.integer({ min: -100_000, max: 300_000 }),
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
      if (!seen.has(k) && a.amount !== 0) b.assign(a.category, months[a.m] ?? "2026-01", a.amount);
      seen.add(k);
    }
    return b.build();
  });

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
