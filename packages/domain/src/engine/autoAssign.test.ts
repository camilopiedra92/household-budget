import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { autoAssignProposal, type AutoAssignOption, type AutoAssignScope } from "./autoAssign.ts";
import { planFacts } from "./facts-builder.ts";

const today = isoDate("2026-12-15");
const december = yearMonth("2026-12");
const month = { kind: "month" } as const;

describe("auto-assign's proposals other than underfunded (T026, FR-013, research R7)", () => {
  // A: 30 assigned in October, 60 in November with 20 spent, 5 in December, so 75 available.
  // B has nothing anywhere and is never changed.
  const facts = planFacts("2026-10")
    .account("checking", "checking")
    .categoryNamed("a")
    .categoryNamed("b")
    .transaction("checking", "2026-10-01", 1_000_000, "rta")
    .assign("a", "2026-10", 30_000)
    .assign("a", "2026-11", 60_000)
    .transaction("checking", "2026-11-10", -20_000, "a")
    .assign("a", "2026-12", 5_000)
    .build();
  const proposal = (option: AutoAssignOption) =>
    autoAssignProposal(facts, today, december, option, month).changes;

  // The client sets assigned to the option's figure (`wrapper.pretty.js:188887-188929`); the
  // support article names each option (Auto-Assign: a guide).
  it.each([
    ["assignedLastMonth", 60_000],
    ["spentLastMonth", 20_000],
    ["averageAssigned", 45_000],
    ["averageSpent", 10_000],
    ["resetAssigned", 0],
    ["resetAvailable", -70_000],
  ] as const)("%s sets assigned to %d (US3-AS4)", (option, assigned) => {
    expect(proposal(option)).toEqual([{ categoryId: "a", assigned, delta: assigned - 5_000 }]);
  });

  it("resets in the plan's first month, which has no history", () => {
    const first = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("a", "2026-12", 40_000)
      .build();
    expect(autoAssignProposal(first, today, december, "resetAssigned", month).changes).toEqual([
      { categoryId: "a", assigned: 0, delta: -40_000 },
    ]);
  });

  // The client's `calculateTotalOverFundedAmount` (`wrapper.pretty.js:140384`): assigned above
  // what the target asks this month, kept where upcoming outflows need it.
  it("reduces assigned to what the target asks this month (Lab L-102: 120 against 100 gives 20)", () => {
    const over = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .target("a", { amount: 100_000 })
      .transaction("checking", "2026-12-01", 500_000, "rta")
      .assign("a", "2026-12", 120_000)
      .build();
    expect(autoAssignProposal(over, today, december, "reduceOverfunding", month).changes).toEqual([
      { categoryId: "a", assigned: 100_000, delta: -20_000 },
    ]);
  });

  it("never leaves available after upcoming outflows below zero (US3-AS4)", () => {
    const built = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .target("a", { kind: "monthlySavings", amount: 100_000 })
      .transaction("checking", "2026-12-01", 500_000, "rta")
      .assign("a", "2026-12", 150_000)
      .build();
    const facts = {
      ...built,
      scheduledTransactions: [
        {
          id: "s1",
          planId: "plan",
          accountId: "checking",
          frequency: "never" as const,
          dateFirst: isoDate("2026-12-20"),
          dateNext: isoDate("2026-12-20"),
          amount: money(-140_000),
          payeeId: null,
          categoryId: "a",
          transferAccountId: null,
          memo: null,
          flagColor: null,
        },
      ],
    };
    // 50 above the target, but 140 is due on the 20th: only 10 can go.
    expect(autoAssignProposal(facts, today, december, "reduceOverfunding", month).changes).toEqual([
      { categoryId: "a", assigned: 140_000, delta: -10_000 },
    ]);
  });

  // Lab L-102: Lab Card B, in credit, 10.00 assigned in December, offers paid last month 0.00,
  // average paid 0.00 and reduce overfunding 10.00 in January; Lab Card A, paid 5.00 from
  // checking in November, offers paid last month and average paid 5.00 in December.
  it("offers a card payment category its payments and returns what exceeds the debt (US3-AS6)", () => {
    const cards = planFacts("2026-11")
      .account("checking", "checking")
      .account("debt", "creditCard")
      .account("credit", "creditCard")
      .categoryNamed("a")
      .transaction("checking", "2026-11-01", 500_000, "rta")
      .assign("a", "2026-11", 40_000)
      .transaction("debt", "2026-11-05", -40_000, "a")
      .transaction("checking", "2026-11-20", -5_000, null, { transferAccountId: "debt" })
      .transaction("debt", "2026-11-20", 5_000, null, { transferAccountId: "checking" })
      .transaction("credit", "2026-11-01", 25_000, "rta")
      .assign("pay-credit", "2026-12", 10_000)
      .build();
    const of = (option: AutoAssignOption) =>
      autoAssignProposal(cards, today, december, option, month).changes;
    expect(of("paidLastMonth")).toContainEqual({
      categoryId: "pay-debt",
      assigned: 5_000,
      delta: 5_000,
    });
    expect(of("averagePaid")).toContainEqual({
      categoryId: "pay-debt",
      assigned: 5_000,
      delta: 5_000,
    });
    expect(of("reduceOverfunding")).toEqual([
      { categoryId: "pay-credit", assigned: 0, delta: -10_000 },
    ]);
  });

  it("covers the month's visible categories, a group or a selection (FR-013, EC:auto-assign)", () => {
    const built = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .categoryNamed("b")
      .categoryNamed("hidden")
      .transaction("checking", "2026-12-01", 500_000, "rta")
      .assign("a", "2026-12", 10_000)
      .assign("b", "2026-12", 20_000)
      .assign("hidden", "2026-12", 30_000)
      .build();
    const group = built.categoryGroups[1];
    if (group === undefined) throw new Error("the builder's standard group");
    const withOther = (hidden: boolean): PlanFacts => ({
      ...built,
      categoryGroups: [...built.categoryGroups, { ...group, id: "other", sortOrder: 2, hidden }],
      categories: built.categories.map((c) =>
        c.id === "b" ? { ...c, groupId: "other" } : c.id === "hidden" ? { ...c, hidden: true } : c,
      ),
    });
    const reset = (facts: PlanFacts, scope: AutoAssignScope) =>
      autoAssignProposal(facts, today, december, "resetAssigned", scope).changes.map(
        (c) => c.categoryId,
      );
    const facts = withOther(false);
    expect(reset(facts, month)).toEqual(["a", "b"]);
    expect(reset(facts, { kind: "group", groupId: "other" })).toEqual(["b"]);
    expect(reset(facts, { kind: "categories", categoryIds: ["b"] })).toEqual(["b"]);
    // A hidden group hides its categories.
    expect(reset(withOther(true), month)).toEqual(["a"]);
  });

  // Client code only (`calculateTotalOverFundedAmount`): no Lab case has held either yet.
  it("returns what is funded above the goal when the target asks nothing this month (R7)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("refill")
      .categoryNamed("balance")
      .target("refill", { amount: 100_000 })
      .target("balance", { kind: "targetBalance", amount: 500_000 })
      .transaction("checking", "2026-11-01", 1_000_000, "rta")
      .assign("refill", "2026-11", 150_000)
      .assign("refill", "2026-12", 30_000)
      .assign("balance", "2026-11", 450_000)
      .assign("balance", "2026-12", 200_000)
      .transaction("checking", "2026-12-05", -100_000, "balance")
      .build();
    // Refill: 150 carried and 30 assigned fund 180 against 100. Balance: 450 carried and 200
    // assigned against 500 plus December's 100 spent, so 50 too many; what it has funded
    // overall (650) against the 500 alone would say 150.
    expect(autoAssignProposal(facts, today, december, "reduceOverfunding", month).changes).toEqual([
      { categoryId: "refill", assigned: -50_000, delta: -80_000 },
      { categoryId: "balance", assigned: 150_000, delta: -50_000 },
    ]);
  });
});
