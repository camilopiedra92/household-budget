import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { yearMonth } from "../time/time.ts";
import { applyChanges } from "./apply-changes.ts";
import { applyAutoAssign, planReset } from "./auto-assign.ts";
import { runAction, type ActionResult } from "./define.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const a = uuid(1);
const b = uuid(2);
const createdAt = "2026-12-12T15:00:00.000Z";

/** A with a 100 target and 20 assigned, B with a 50 target; 1,000 came in. */
function state(): PlanState {
  const facts = planFacts("2026-12")
    .account("checking", "checking")
    .categoryNamed(a)
    .categoryNamed(b)
    .target(a, { amount: 100_000 })
    .target(b, { amount: 50_000 })
    .transaction("checking", "2026-12-01", 1_000_000, "rta")
    .assign(a, "2026-12", 20_000)
    .build();
  return stateOf(facts, "2026-12-12");
}

const applied = (s: PlanState, result: ActionResult): PlanState => {
  if (!result.ok) throw new Error(`refused: ${result.error.code}`);
  return applyChanges(s, result.changes);
};

const underfunded = {
  month: "2026-12",
  option: "underfunded",
  scope: { kind: "month" },
  groupId: uuid(100),
  movementIds: [uuid(101), uuid(102)],
  createdAt,
};

describe("applyAutoAssign (T028, FR-015, research R7)", () => {
  it("records the proposal as one group of movements with the option's source (FR-015)", () => {
    const after = applied(state(), runAction(applyAutoAssign, state(), underfunded));
    expect(after.assignments.filter((x) => x.month === "2026-12")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ categoryId: a, amount: 100_000 }),
        expect.objectContaining({ categoryId: b, amount: 50_000 }),
      ]),
    );
    expect(after.moneyMovementGroups).toEqual([
      expect.objectContaining({ id: uuid(100), month: "2026-12", createdAt }),
    ]);
    expect(after.moneyMovements).toEqual([
      expect.objectContaining({
        id: uuid(101),
        fromCategoryId: null,
        toCategoryId: a,
        amount: 80_000,
        groupId: uuid(100),
        source: "auto_assign_underfunded",
      }),
      expect.objectContaining({
        id: uuid(102),
        fromCategoryId: null,
        toCategoryId: b,
        amount: 50_000,
        groupId: uuid(100),
        source: "auto_assign_underfunded",
      }),
    ]);
  });

  it("moves money back to Ready to Assign when an option lowers assigned", () => {
    const input = { ...underfunded, option: "resetAssigned", movementIds: [uuid(101)] };
    const after = applied(state(), runAction(applyAutoAssign, state(), input));
    expect(after.assignments.filter((x) => x.categoryId === a)).toEqual([]);
    expect(after.moneyMovements).toEqual([
      expect.objectContaining({
        fromCategoryId: a,
        toCategoryId: null,
        amount: 20_000,
        source: "auto_assign_reset",
      }),
    ]);
  });

  it("refuses an auto-assign that would change nothing", () => {
    const after = applied(state(), runAction(applyAutoAssign, state(), underfunded));
    const replay = { ...underfunded, groupId: uuid(110), movementIds: [uuid(111), uuid(112)] };
    expect(runAction(applyAutoAssign, after, replay)).toMatchObject({
      ok: false,
      error: { code: "autoAssign.empty" },
    });
  });

  it("refuses too few movement ids, or a missing category or group", () => {
    const refused = (result: ActionResult) => (result.ok ? null : result.error.code);
    expect(
      refused(runAction(applyAutoAssign, state(), { ...underfunded, movementIds: [uuid(101)] })),
    ).toBe("input.invalid");
    const missing = { ...underfunded, scope: { kind: "categories", categoryIds: [uuid(9)] } };
    expect(refused(runAction(applyAutoAssign, state(), missing))).toBe("ref.missing");
    const noGroup = { ...underfunded, scope: { kind: "group", groupId: uuid(9) } };
    expect(refused(runAction(applyAutoAssign, state(), noGroup))).toBe("ref.missing");
  });

  it("refuses an option the scope does not offer (review F1)", () => {
    for (const option of ["paidLastMonth", "averagePaid"]) {
      expect(
        runAction(applyAutoAssign, state(), { ...underfunded, option, movementIds: [uuid(101)] }),
      ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    }
  });
});

describe("planReset (US7-AS4, FR-020, research R11)", () => {
  const g = uuid(11);
  const h = uuid(12);
  const o = uuid(13);
  const december = yearMonth("2026-12");

  /**
   * December, the 12th: G 600 assigned, 200 spent; H 100 carried from November; O overspent by
   * 40 in cash; the card's payment category holds 30. G has 50 in January, H 70 in February.
   */
  function plan(): PlanState {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed(g)
      .categoryNamed(h)
      .categoryNamed(o)
      .transaction("checking", "2026-11-01", 2_000_000, "rta")
      .assign(h, "2026-11", 100_000)
      .assign(g, "2026-12", 600_000)
      .assign("pay-card", "2026-12", 30_000)
      .transaction("checking", "2026-12-05", -200_000, g)
      .transaction("checking", "2026-12-06", -40_000, o)
      .assign(g, "2027-01", 50_000)
      .assign(h, "2027-02", 70_000)
      .build();
    return stateOf(facts, "2026-12-12");
  }
  const reset = {
    groupId: uuid(200),
    movementIds: [201, 202, 203, 204, 205].map(uuid),
    createdAt,
  };
  const assigned = (s: PlanState, month: string) =>
    Object.fromEntries(
      s.assignments.filter((x) => x.month === month).map((x) => [x.categoryId, x.amount]),
    );
  const figures = (s: PlanState) =>
    monthFigures(s, s.today).months.find((m) => m.month === december);

  it("empties every future month, then sends this month's available back, the card's kept (US7-AS4)", () => {
    const after = applied(plan(), runAction(planReset, plan(), reset));
    expect(assigned(after, "2027-02")).toEqual({});
    expect(assigned(after, "2027-01")).toEqual({});
    // G keeps what it spent, H gives back its carry-over, O's overspending is covered.
    expect(assigned(after, "2026-12")).toEqual({
      [g]: 200_000,
      [h]: -100_000,
      [o]: 40_000,
      "pay-card": 30_000,
    });
    const month = figures(after);
    for (const id of [g, h, o]) expect(month?.categories.get(id)?.available).toBe(0);
    expect(month?.categories.get("pay-card")?.available).toBe(30_000);
    // Ready to Assign holds the cash, less what the card's payment category keeps.
    expect(month?.readyToAssign).toBe(2_000_000 - 240_000 - 30_000);
  });

  it("records the reset as one group, each movement in its own month (research R11)", () => {
    const after = applied(plan(), runAction(planReset, plan(), reset));
    expect(after.moneyMovementGroups).toEqual([
      expect.objectContaining({ id: uuid(200), month: december }),
    ]);
    expect(
      after.moneyMovements.map((m) => [m.month, m.toCategoryId ?? m.fromCategoryId, m.source]),
    ).toEqual([
      ["2027-02", h, "auto_assign_reset"],
      ["2027-01", g, "auto_assign_reset"],
      ["2026-12", g, "auto_assign_set_to_zero"],
      ["2026-12", h, "auto_assign_set_to_zero"],
      ["2026-12", o, "auto_assign_set_to_zero"],
    ]);
  });

  it("covers credit overspending and sends back what that put in the card's payment, as the second web reset does", () => {
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .account("card", "creditCard")
      .categoryNamed(g)
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .assign("pay-card", "2026-12", 30_000)
      .transaction("card", "2026-12-07", -50_000, g)
      .build();
    const before = stateOf(facts, "2026-12-12");
    const after = applied(before, runAction(planReset, before, reset));
    const month = figures(after);
    expect(month?.categories.get(g)?.available).toBe(0);
    // The card's payment keeps its own 30, and only that ([FRESH]: web step 5, iOS rule).
    expect(month?.categories.get("pay-card")?.available).toBe(30_000);
    expect(month?.readyToAssign).toBe(figures(before)?.readyToAssign);
    expect(assigned(after, "2026-12")).toEqual({ [g]: 50_000, "pay-card": -20_000 });
  });

  it("leaves a hidden category's money, as the web app's month-wide resets do (spec 002)", () => {
    const hidden = uuid(14);
    const facts = planFacts("2026-12")
      .account("checking", "checking")
      .categoryNamed(g)
      .categoryNamed(hidden)
      .transaction("checking", "2026-12-01", 1_000_000, "rta")
      .assign(g, "2026-12", 10_000)
      .assign(hidden, "2026-12", 50_000)
      .assign(hidden, "2027-01", 70_000)
      .build();
    const before = stateOf(
      {
        ...facts,
        categories: facts.categories.map((c) => (c.id === hidden ? { ...c, hidden: true } : c)),
      },
      "2026-12-12",
    );
    const after = applied(before, runAction(planReset, before, reset));
    expect(assigned(after, "2026-12")).toEqual({ [hidden]: 50_000 });
    expect(assigned(after, "2027-01")).toEqual({ [hidden]: 70_000 });
  });

  it("refuses a plan with nothing to reset, and too few movement ids", () => {
    const after = applied(plan(), runAction(planReset, plan(), reset));
    expect(runAction(planReset, after, { ...reset, groupId: uuid(400) })).toMatchObject({
      ok: false,
      error: { code: "autoAssign.empty" },
    });
    expect(
      runAction(planReset, plan(), { ...reset, movementIds: reset.movementIds.slice(0, 4) }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });
});
