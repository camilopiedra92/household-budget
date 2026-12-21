import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import {
  autoAssignOffers,
  autoAssignProposal,
  type AutoAssignOption,
  type AutoAssignScope,
} from "./autoAssign.ts";
import { planFacts } from "./facts-builder.ts";
import { targetFigures } from "./targets.ts";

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
    // YNAB offers the paid options for one card payment category only (client `VK`).
    const paid = (option: AutoAssignOption) =>
      autoAssignProposal(cards, today, december, option, {
        kind: "categories",
        categoryIds: ["pay-debt"],
      }).changes;
    expect(paid("paidLastMonth")).toEqual([
      { categoryId: "pay-debt", assigned: 5_000, delta: 5_000 },
    ]);
    expect(paid("averagePaid")).toEqual([
      { categoryId: "pay-debt", assigned: 5_000, delta: 5_000 },
    ]);
    expect(of("reduceOverfunding")).toEqual([
      { categoryId: "pay-credit", assigned: 0, delta: -10_000 },
    ]);
    // Lab L-104 (2026-12-20): "Spent Last Month" over the three card payment categories, Card A
    // having paid 5.00 in November, set Card B's 10.00 to 0 and left Card A at 0, not 5.00.
    const selection = { kind: "categories", categoryIds: ["pay-debt", "pay-credit"] } as const;
    expect(autoAssignProposal(cards, today, december, "spentLastMonth", selection).changes).toEqual(
      [{ categoryId: "pay-credit", assigned: 0, delta: -10_000 }],
    );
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

/** A scheduled transaction on checking, for the facts a test builds. */
const scheduled = (
  id: string,
  category: string,
  date: string,
  amount: number,
): RowOf<"ScheduledTransaction"> => ({
  id,
  planId: "plan",
  accountId: "checking",
  frequency: "never",
  dateFirst: isoDate(date),
  dateNext: isoDate(date),
  amount: money(amount),
  payeeId: null,
  categoryId: category,
  transferAccountId: null,
  memo: null,
  flagColor: null,
});

describe("auto-assign's underfunded proposal (T027, FR-014, research R7)", () => {
  const today12 = isoDate("2026-12-12");

  // Lab L-90's shape: overspent first, then by the date each is first needed, a card payment
  // category last; Ready to Assign runs out on B, funded partly.
  it("funds in YNAB's order until Ready to Assign is spent, the last entry partly (US3-AS1)", () => {
    const built = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("b")
      .categoryNamed("a")
      .categoryNamed("d")
      .categoryNamed("s")
      .target("b", { amount: 200_000, day: 17, wholeAmount: true })
      .target("a", { amount: 100_000, day: 13, wholeAmount: true })
      .transaction("checking", "2026-12-01", 250_000, "rta")
      // A card's starting debt: it stays out of Ready to Assign (Lab L-7, L-8).
      .transaction("card", "2026-12-01", -30_000, "rta")
      .transaction("checking", "2026-12-05", -20_000, "s")
      .build();
    const facts = {
      ...built,
      scheduledTransactions: [scheduled("sd", "d", "2026-12-15", -50_000)],
    };
    const proposal = autoAssignProposal(facts, today12, december, "underfunded", month);
    expect(proposal.changes).toEqual([
      { categoryId: "s", assigned: 20_000, delta: 20_000 },
      { categoryId: "a", assigned: 100_000, delta: 100_000 },
      { categoryId: "d", assigned: 50_000, delta: 50_000 },
      { categoryId: "b", assigned: 80_000, delta: 80_000 },
    ]);
    // B's other 120 and the card's 30 debt stay underfunded.
    expect(proposal.underfundedLeft).toBe(150_000);
  });

  it("funds a selection in full, even past Ready to Assign (US3-AS2)", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .categoryNamed("b")
      .target("a", { amount: 300_000 })
      .target("b", { amount: 100_000 })
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .build();
    const selected = { kind: "categories", categoryIds: ["a"] } as const;
    const proposal = autoAssignProposal(facts, today12, december, "underfunded", selected);
    expect(proposal.changes).toEqual([{ categoryId: "a", assigned: 300_000, delta: 300_000 }]);
    expect(proposal.underfundedLeft).toBe(0);
  });

  // Client `qK`: a weekly target is one entry per week left in the month, each capped at the
  // week's amount, so a later date can come between its weeks.
  it("funds a weekly target one week at a time, dated by each week (FR-014)", () => {
    // Not the plan's first month, where the weeks already past would go last.
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .categoryNamed("c")
      // Mondays; created on the 12th, it asks for the 14th, 21st and 28th (Lab L-91).
      .target("w", { amount: 25_000, cadence: 2, day: 1, createdOn: isoDate("2026-12-12") })
      .target("c", { amount: 40_000, day: 20, wholeAmount: true })
      .transaction("checking", "2026-11-01", 70_000, "rta")
      .build();
    const proposal = autoAssignProposal(facts, today12, december, "underfunded", month);
    // The 14th's 25, C's 40 by the 20th, then 5 of the 21st's week.
    expect(proposal.changes).toEqual([
      { categoryId: "w", assigned: 30_000, delta: 30_000 },
      { categoryId: "c", assigned: 40_000, delta: 40_000 },
    ]);
    expect(proposal.underfundedLeft).toBe(45_000);
  });

  // Client `calculateTotalUnderfundedAmount`: a snooze silences the target's part only (Lab
  // L-87, L-90: S overspent by 20 and snoozed got 20).
  it("funds a snoozed target's overspending and upcoming outflows only (R4)", () => {
    const built = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("s")
      .target("s", { amount: 100_000 })
      .transaction("checking", "2026-12-01", 500_000, "rta")
      .transaction("checking", "2026-12-05", -20_000, "s")
      .build();
    const facts: PlanFacts = {
      ...built,
      targetSnoozes: [
        { planId: "plan", categoryId: "s", month: december, snoozedAt: "2026-12-12T10:00:00.000Z" },
      ],
      scheduledTransactions: [scheduled("ss", "s", "2026-12-20", -10_000)],
    };
    expect(autoAssignProposal(facts, today12, december, "underfunded", month).changes).toEqual([
      { categoryId: "s", assigned: 30_000, delta: 30_000 },
    ]);
  });

  // Client `CreditCardPaymentCategory.remainingUnderfundedAmount`: the debt its available does
  // not cover, less what assigning to the payment category would not settle.
  it("asks a card payment category without a target for its uncovered debt (FR-014)", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("g")
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .transaction("card", "2026-12-01", -100_000, "rta")
      .transaction("card", "2026-12-03", -40_000, "g")
      .transaction("card", "2026-12-04", -15_000, null)
      .build();
    // 155 owed: 40 of G's unfunded spending G itself asks for, 15 waits for a category, 100 is
    // the payment category's.
    expect(autoAssignProposal(facts, today12, december, "underfunded", month).changes).toEqual([
      { categoryId: "g", assigned: 40_000, delta: 40_000 },
      { categoryId: "pay-card", assigned: 100_000, delta: 100_000 },
    ]);
  });

  // Client `qK`'s third and fourth keys: in the plan's first month, what was needed before
  // today goes after the rest of the month's, and what is needed after the month goes last.
  it("in the plan's first month, funds what is still to come first (client order)", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("p")
      .categoryNamed("q")
      .categoryNamed("r")
      .target("p", { amount: 30_000, day: 5, wholeAmount: true })
      .target("q", {
        kind: "targetBalanceByDate",
        cadence: 0,
        amount: 400_000,
        dueDate: isoDate("2027-03-31"),
      })
      .target("r", { amount: 20_000, day: 20, wholeAmount: true })
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .build();
    const changes = autoAssignProposal(facts, today12, december, "underfunded", month).changes;
    expect(changes.map((c) => c.categoryId)).toEqual(["r", "p", "q"]);
  });

  it("funds card payment categories after the others, whatever their date (Lab L-90)", () => {
    // Not the plan's first month, where dates already past go last whatever the kind.
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed("n")
      .target("pay-card", { amount: 30_000, day: 5, wholeAmount: true })
      .target("n", { amount: 50_000, day: 20, wholeAmount: true })
      .transaction("checking", "2026-11-01", 60_000, "rta")
      .build();
    expect(autoAssignProposal(facts, today12, december, "underfunded", month).changes).toEqual([
      { categoryId: "n", assigned: 50_000, delta: 50_000 },
      { categoryId: "pay-card", assigned: 10_000, delta: 10_000 },
    ]);
  });

  // Client `qK`: whole weeks already funded move the first entry on by a week each, and that
  // entry asks only what completes the week the target is part-way through.
  it("starts a weekly target past the weeks it already holds (FR-014)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .categoryNamed("c")
      .target("w", { amount: 25_000, cadence: 2, day: 1 })
      .target("c", { amount: 40_000, day: 20, wholeAmount: true })
      .transaction("checking", "2026-11-01", 90_000, "rta")
      .assign("w", "2026-12", 30_000)
      .build();
    // W holds a week and 5: the 14th's entry asks 20, then C's 40 by the 20th spends the 60.
    expect(autoAssignProposal(facts, today12, december, "underfunded", month).changes).toEqual([
      { categoryId: "w", assigned: 50_000, delta: 20_000 },
      { categoryId: "c", assigned: 40_000, delta: 40_000 },
    ]);
  });

  // Client `qK`: a target every 2 weeks gives a week its cadence leaves part-covered half its
  // amount.
  it("asks a partly covered week its share of a cadence of several weeks (FR-014)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .categoryNamed("c")
      .target("w", { amount: 50_000, cadence: 2, cadenceFrequency: 2, day: 1 })
      .target("c", { amount: 40_000, day: 15, wholeAmount: true })
      .transaction("checking", "2026-11-01", 100_000, "rta")
      .build();
    // The 7th's 50, the 14th's 25, then 25 of C's 40 by the 15th; whole two-week steps would
    // reach the 21st only after C.
    expect(autoAssignProposal(facts, today12, december, "underfunded", month).changes).toEqual([
      { categoryId: "w", assigned: 75_000, delta: 75_000 },
      { categoryId: "c", assigned: 25_000, delta: 25_000 },
    ]);
  });
});

describe("a weekly target's later weeks (T029 review F7b, client qK)", () => {
  // Client `qK` adds the later weeks when the target's finish date, before the weeks it holds
  // move it on, is in the month, and counts them from the first entry's date.
  it("adds the later weeks when only the weeks held move the date past the month", () => {
    const built = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .target("w", { amount: 25_000, cadence: 2, day: 1 })
      .transaction("checking", "2026-11-01", 1_000_000, "rta")
      .assign("w", "2026-12", 100_000)
      .build();
    const facts = {
      ...built,
      scheduledTransactions: [scheduled("sw", "w", "2026-12-20", -130_000)],
    };
    // December's four Mondays are held, so the date moves to 4 January; the 130 due on the 20th
    // leaves 30 short: 25 on the first entry, 5 on the week after.
    const proposal = autoAssignProposal(
      facts,
      isoDate("2026-12-12"),
      december,
      "underfunded",
      month,
    );
    expect(proposal.changes).toEqual([{ categoryId: "w", assigned: 130_000, delta: 30_000 }]);
    expect(proposal.underfundedLeft).toBe(0);
  });
  it("adds no later weeks when the finish date is after the month", () => {
    const built = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .target("w", { amount: 25_000, cadence: 2, day: null, dueDate: isoDate("2027-01-09") })
      .transaction("checking", "2026-11-01", 1_000_000, "rta")
      .build();
    const facts = {
      ...built,
      scheduledTransactions: [scheduled("sw", "w", "2026-12-13", -100_000)],
    };
    // Due on 9 January: one entry, dated by the 13th's outflow and capped at a week's 25,
    // though 100 is short; a later week on the 19th would fund 25 more.
    const proposal = autoAssignProposal(
      facts,
      isoDate("2026-12-12"),
      december,
      "underfunded",
      month,
    );
    expect(proposal).toEqual({
      changes: [{ categoryId: "w", assigned: 25_000, delta: 25_000 }],
      underfundedLeft: 75_000,
    });
  });
});

describe("weeks held count only for a weekly target (T029 re-check R1, client qK)", () => {
  it("proposes for a card pay-off target, whose amount is 0", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .account("card", "creditCard")
      .target("pay-card", {
        kind: "targetBalanceByDate",
        cadence: null,
        amount: 0,
        dueDate: isoDate("2027-06-01"),
      })
      .transaction("checking", "2026-11-01", 1_000_000, "rta")
      .transaction("card", "2026-11-01", -100_000, "rta")
      .build();
    // The pay-off target's underfunded this month: 100 of debt over 7 months, 14.29.
    expect(
      autoAssignProposal(facts, isoDate("2026-12-12"), december, "underfunded", month),
    ).toEqual({
      changes: [{ categoryId: "pay-card", assigned: 14_290, delta: 14_290 }],
      underfundedLeft: 0,
    });
  });
});

describe("a weekly share on the plan's step (T029 review F2, constitution I)", () => {
  it("rounds a partly covered week's share half away from zero to the plan's step", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .categoryNamed("w")
      .categoryNamed("c")
      .target("w", { amount: 50_010, cadence: 2, cadenceFrequency: 2, day: 1 })
      .target("c", { amount: 40_000, day: 15, wholeAmount: true })
      .transaction("checking", "2026-11-01", 100_000, "rta")
      .build();
    // Half of 50.01 is 25.005: 25.01 on a two-decimal plan, so C gets the 24.98 left.
    expect(
      autoAssignProposal(facts, isoDate("2026-12-12"), december, "underfunded", month).changes,
    ).toEqual([
      { categoryId: "w", assigned: 75_020, delta: 75_020 },
      { categoryId: "c", assigned: 24_980, delta: 24_980 },
    ]);
  });
});

describe("the options auto-assign offers for a scope (T029 review F1, client VK)", () => {
  const facts = planFacts("2026-11")
    .account("card", "creditCard")
    .categoryNamed("a")
    .categoryNamed("b")
    .build();
  const both = ["underfunded", "reduceOverfunding", "assignedLastMonth", "averageAssigned"];
  const resets = ["resetAvailable", "resetAssigned"];

  it("offers the spent options for several categories, a card's among them", () => {
    expect([...autoAssignOffers(facts, month)].sort()).toEqual(
      [...both, ...resets, "spentLastMonth", "averageSpent"].sort(),
    );
  });

  it("offers one card payment category its payments in place of its spending", () => {
    const card = { kind: "categories", categoryIds: ["pay-card"] } as const;
    expect([...autoAssignOffers(facts, card)].sort()).toEqual(
      [...both, ...resets, "paidLastMonth", "averagePaid"].sort(),
    );
    const one = { kind: "categories", categoryIds: ["a"] } as const;
    expect(autoAssignOffers(facts, one)).toContain("spentLastMonth");
    expect(autoAssignOffers(facts, one)).not.toContain("paidLastMonth");
  });
});

describe("a month past the plan's last (feature 002 review 6, YR-36)", () => {
  it("proposes what targetFigures reports underfunded, as assign opens that month", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("a")
      .target("a", { amount: 100_000 })
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .build();
    const month = yearMonth("2027-03");
    expect(targetFigures(facts, today, month).get("a")?.appsUnderfunded).toBe(100_000);
    expect(
      autoAssignProposal(facts, today, month, "underfunded", { kind: "month" }).changes,
    ).toEqual([{ categoryId: "a", assigned: 100_000, delta: 100_000 }]);
  });
});
