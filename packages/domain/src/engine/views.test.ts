import { describe, expect, it } from "vitest";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { autoAssignProposal } from "./autoAssign.ts";
import { planFacts } from "./facts-builder.ts";
import { stateOf } from "./state.ts";
import { presetViews, savedViewCategories } from "./views.ts";

const today = isoDate("2026-12-15");
const december = yearMonth("2026-12");
const views = (facts: PlanFacts, month = december) => presetViews(facts, today, month);

/** One category in each state, in reverse of the plan's order. */
function eachState(): PlanFacts {
  const facts = planFacts("2026-12")
    .account("checking", "checking")
    .categoryNamed("snoozed")
    .categoryNamed("available")
    .categoryNamed("over")
    .categoryNamed("under")
    .categoryNamed("spent")
    .categoryNamed("idle")
    .transaction("checking", "2026-12-01", 1_000_000, "rta")
    .transaction("checking", "2026-12-05", -10_000, "spent")
    .target("under", { amount: 50_000 })
    .assign("under", "2026-12", 20_000)
    .target("over", { amount: 50_000 })
    .assign("over", "2026-12", 70_000)
    .assign("available", "2026-12", 5_000)
    .target("available", { amount: 5_000 })
    .target("snoozed", { amount: 30_000 })
    .build();
  return {
    ...facts,
    categories: facts.categories.map((c, i, all) => ({ ...c, sortOrder: all.length - i })),
    targetSnoozes: [
      {
        planId: "plan",
        categoryId: "snoozed",
        month: december,
        snoozedAt: "2026-12-02T10:00:00.000Z",
      },
    ],
  };
}

const change = (facts: PlanFacts, id: string, fields: Partial<RowOf<"Category">>): PlanFacts => ({
  ...facts,
  categories: facts.categories.map((c) => (c.id === id ? { ...c, ...fields } : c)),
});

describe("the preset views (feature 004, US6, FR-017; register YR-94, [VIEWS])", () => {
  it("lists each category by its state, in the plan's order (US6-AS1)", () => {
    expect(views(eachState())).toEqual({
      overspent: ["spent"],
      underfunded: ["spent", "under"],
      overfunded: ["over"],
      moneyAvailable: ["under", "over", "available"],
      snoozed: ["snoozed"],
    });
  });

  it("reads a target asleep in one month as needing money in the next", () => {
    const next = views(eachState(), yearMonth("2027-01"));
    expect(next.snoozed).toEqual([]);
    expect(next.underfunded).toContain("snoozed");
  });

  it("leaves out a hidden category and those of a hidden group, until shown again (US6-AS2)", () => {
    const facts = eachState();
    expect(views(change(facts, "under", { hidden: true }))).toMatchObject({
      underfunded: ["spent"],
      moneyAvailable: ["over", "available"],
    });
    const none = {
      overspent: [],
      underfunded: [],
      overfunded: [],
      moneyAvailable: [],
      snoozed: [],
    };
    const group = (hidden: boolean): PlanFacts => ({
      ...facts,
      categoryGroups: facts.categoryGroups.map((g) => (g.id === "group" ? { ...g, hidden } : g)),
    });
    expect(views(group(true))).toEqual(none);
    expect(views(group(false))).toEqual(views(facts));
  });

  it("asks for a card's whole uncovered debt, where auto-assign takes off what overspending explains (L-151)", () => {
    const facts = planFacts("2026-12")
      .account("card", "creditCard")
      .categoryNamed("food")
      .transaction("card", "2026-12-05", -1_490, "food")
      .build();
    expect(views(facts).underfunded).toEqual(["pay-card", "food"]);
    const proposal = autoAssignProposal(facts, today, december, "underfunded", {
      kind: "categories",
      categoryIds: ["food", "pay-card"],
    });
    expect(proposal.changes.map((c) => c.categoryId)).toEqual(["food"]);
    // Covered, it needs nothing.
    const covered = planFacts("2026-12")
      .account("card", "creditCard")
      .account("checking", "checking")
      .categoryNamed("food")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("food", "2026-12", 1_490)
      .transaction("card", "2026-12-05", -1_490, "food")
      .build();
    expect(views(covered).underfunded).toEqual([]);
    expect(views(covered).moneyAvailable).toEqual(["pay-card"]);
  });

  it("lists Uncategorized as Overspent or with Money Available only (R7)", () => {
    const uncategorized = (amount: number) =>
      views(
        planFacts("2026-12")
          .account("checking", "checking")
          .transaction("checking", "2026-12-05", amount, null)
          .build(),
      );
    const none = {
      overspent: [],
      underfunded: [],
      overfunded: [],
      moneyAvailable: [],
      snoozed: [],
    };
    expect(uncategorized(-5_000)).toEqual({ ...none, overspent: ["uncategorized"] });
    expect(uncategorized(5_000)).toEqual({ ...none, moneyAvailable: ["uncategorized"] });
  });

  it("lists as underfunded what an upcoming transaction would overspend", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed("rent")
      .transaction("checking", "2026-12-01", 100_000, "rta")
      .assign("rent", "2026-12", 10_000)
      .build();
    const scheduled = (amount: number): PlanFacts => ({
      ...facts,
      scheduledTransactions: [
        {
          id: "s",
          planId: "plan",
          accountId: "checking",
          frequency: "monthly",
          dateFirst: isoDate("2026-12-20"),
          dateNext: isoDate("2026-12-20"),
          amount: amount as RowOf<"ScheduledTransaction">["amount"],
          payeeId: null,
          categoryId: "rent",
          transferAccountId: null,
          memo: null,
          flagColor: null,
        },
      ],
    });
    expect(views(scheduled(-10_001)).underfunded).toEqual(["rent"]);
    expect(views(scheduled(-10_000)).underfunded).toEqual([]);
  });
});

it("lists a saved view's shown categories in the plan's order, a hidden one again once shown (US6-AS2)", () => {
  const facts = eachState();
  const state = (of: PlanFacts) => ({
    ...stateOf(of),
    savedViewCategories: ["over", "spent", "under"].map((categoryId) => ({
      viewId: "v",
      categoryId,
      planId: "plan",
    })),
  });
  expect(savedViewCategories(state(facts), "v")).toEqual(["spent", "under", "over"]);
  expect(savedViewCategories(state(facts), "other")).toEqual([]);
  const hidden = change(facts, "under", { hidden: true });
  expect(savedViewCategories(state(hidden), "v")).toEqual(["spent", "over"]);
  const group = facts.categoryGroups.map((g) => ({ ...g, hidden: g.id === "group" }));
  expect(savedViewCategories(state({ ...facts, categoryGroups: group }), "v")).toEqual([]);
});
