import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import { assign, moveMoney, recordMoneyMovement, recordMoneyMovementGroup } from "./assignments.ts";
import { runAction } from "./define.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const food = uuid(5);
const car = uuid(6);
const movement = uuid(50);
const movedAt = "2026-12-12T10:00:00.000Z";
const facts = (): PlanFacts =>
  planFacts().categoryNamed(food).categoryNamed(car).assign(food, "2026-12", 100_000).build();
const at = (f: PlanFacts, actor?: string) => stateOf(f, "2026-12-12", actor);
const set = (categoryId: string, amount: number) => ({
  categoryId,
  month: "2026-12",
  amount,
  movementId: movement,
  movedAt,
});

describe("assign (YR-14)", () => {
  it("sets the amount and records the difference as a manual_assign movement from Ready to Assign", () => {
    expect(runAction(assign, at(facts()), set(food, 150_000))).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Assignment",
          row: { planId: "plan", categoryId: food, month: "2026-12", amount: 150_000 },
        },
        {
          op: "insert",
          type: "MoneyMovement",
          row: {
            id: movement,
            planId: "plan",
            month: "2026-12",
            fromCategoryId: null,
            toCategoryId: food,
            amount: 50_000,
            movedAt,
            note: null,
            groupId: null,
            performedBy: "person-1",
            source: "manual_assign",
            assignedAfter: null,
          },
        },
      ],
    });
  });

  it("records a decrease as a movement from the category to Ready to Assign", () => {
    expect(runAction(assign, at(facts()), set(food, 40_000))).toMatchObject({
      ok: true,
      changes: [
        { op: "update" },
        { op: "insert", row: { fromCategoryId: food, toCategoryId: null, amount: 60_000 } },
      ],
    });
  });

  it("writes nothing when the amount is unchanged", () => {
    expect(runAction(assign, at(facts()), set(food, 100_000))).toEqual({ ok: true, changes: [] });
  });

  it("inserts a row where none was (an absent row reads 0), and removes it when set to 0", () => {
    expect(runAction(assign, at(facts()), set(car, 20_000))).toMatchObject({
      ok: true,
      changes: [
        { op: "insert", type: "Assignment", row: { categoryId: car, amount: 20_000 } },
        { row: { toCategoryId: car, amount: 20_000 } },
      ],
    });
    expect(runAction(assign, at(facts()), set(food, 0))).toMatchObject({
      ok: true,
      changes: [
        {
          op: "delete",
          type: "Assignment",
          key: { planId: "plan", categoryId: food, month: "2026-12" },
        },
        { row: { fromCategoryId: food, amount: 100_000 } },
      ],
    });
  });

  it("writes no movement for a migration actor: YNAB's own history arrives through recordMoneyMovement", () => {
    expect(runAction(assign, at(facts(), "migration:ynab:person-1"), set(food, 150_000))).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Assignment",
          row: { planId: "plan", categoryId: food, month: "2026-12", amount: 150_000 },
        },
      ],
    });
  });

  it("refuses Ready to Assign, Uncategorized and deleted categories, and off-step amounts", () => {
    const base = facts();
    // The builder's system categories have readable ids; give them UUIDs so input parsing passes.
    const f = {
      ...base,
      categories: base.categories.map((c, i) =>
        c.kind === "standard" ? c : { ...c, id: uuid(60 + i) },
      ),
    };
    const system = f.categories.filter(
      (c) => c.kind !== "standard" && c.kind !== "creditCardPayment",
    );
    expect(system.length).toBe(2);
    for (const c of system) {
      expect(runAction(assign, at(f), set(c.id, 1_000))).toMatchObject({
        ok: false,
        error: { code: "category.system" },
      });
    }
    const deleted = {
      ...f,
      categories: f.categories.map((c) => (c.id === car ? { ...c, deleted: true } : c)),
    };
    expect(runAction(assign, at(deleted), set(car, 1_000))).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    expect(runAction(assign, at(f), set(food, 1_005))).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
  });
});

describe("months open (YR-36, Lab L-47)", () => {
  const planRows = (result: ReturnType<typeof runAction>) =>
    result.ok ? result.changes.filter((c) => c.type === "Plan") : [];
  const later = { ...set(food, 10_000), month: "2027-03" };

  it("an assignment in a month past the plan's last month opens it, for anyone (months ahead are allowed)", () => {
    for (const actor of [undefined, "migration:ynab:person-1"]) {
      expect(planRows(runAction(assign, at(facts(), actor), later))).toEqual([
        { op: "update", type: "Plan", row: { id: "plan", lastMonth: "2027-03" } },
      ]);
    }
  });

  it("an assignment in an open month leaves the last month alone", () => {
    expect(planRows(runAction(assign, at(facts()), set(food, 10_000)))).toEqual([]);
  });

  it("a move in a month past the plan's last month opens it", () => {
    const move = {
      month: "2027-02",
      fromCategoryId: null,
      toCategoryId: car,
      amount: 10_000,
      movementId: movement,
      movedAt,
    };
    expect(planRows(runAction(moveMoney, at(facts()), move))).toEqual([
      { op: "update", type: "Plan", row: { id: "plan", lastMonth: "2027-02" } },
    ]);
  });
});

describe("moveMoney (US1-AS7)", () => {
  const move = (from: string | null, to: string | null, amount: number) => ({
    month: "2026-12",
    fromCategoryId: from,
    toCategoryId: to,
    amount,
    movementId: movement,
    movedAt,
  });

  it("changes both assignments and writes one manual_movement", () => {
    expect(runAction(moveMoney, at(facts()), move(food, car, 50_000))).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Assignment",
          row: { planId: "plan", categoryId: food, month: "2026-12", amount: 50_000 },
        },
        {
          op: "insert",
          type: "Assignment",
          row: { planId: "plan", categoryId: car, month: "2026-12", amount: 50_000 },
        },
        {
          op: "insert",
          type: "MoneyMovement",
          row: {
            id: movement,
            planId: "plan",
            month: "2026-12",
            fromCategoryId: food,
            toCategoryId: car,
            amount: 50_000,
            movedAt,
            note: null,
            groupId: null,
            performedBy: "person-1",
            source: "manual_movement",
            assignedAfter: null,
          },
        },
      ],
    });
  });

  it("moves from or to Ready to Assign by leaving that side empty", () => {
    expect(runAction(moveMoney, at(facts()), move(food, null, 100_000))).toMatchObject({
      ok: true,
      changes: [
        { op: "delete", type: "Assignment" },
        { type: "MoneyMovement", row: { fromCategoryId: food, toCategoryId: null } },
      ],
    });
  });

  it("refuses a move with no amount, both sides empty, or one category on both sides", () => {
    expect(runAction(moveMoney, at(facts()), move(food, car, 0))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(moveMoney, at(facts()), move(null, null, 1_000))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(moveMoney, at(facts()), move(food, food, 1_000))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("recordMoneyMovement (migration)", () => {
  it("writes only the history row, never an assignment", () => {
    const input = {
      movementId: movement,
      month: "2026-12",
      fromCategoryId: null,
      toCategoryId: food,
      amount: 5_000,
      movedAt,
      source: "auto_assign_underfunded",
      performedBy: "ynab:user-1",
    };
    expect(runAction(recordMoneyMovement, at(facts(), "migration:ynab:person-1"), input)).toEqual({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "MoneyMovement",
          row: {
            id: movement,
            planId: "plan",
            month: "2026-12",
            fromCategoryId: null,
            toCategoryId: food,
            amount: 5_000,
            movedAt,
            note: null,
            groupId: null,
            performedBy: "ynab:user-1",
            source: "auto_assign_underfunded",
            assignedAfter: null,
          },
        },
      ],
    });
  });

  it("is refused to anyone but the migration (actor.migrationOnly): history records only what happened", () => {
    const input = {
      movementId: movement,
      month: "2026-12",
      fromCategoryId: null,
      toCategoryId: food,
      amount: 5_000,
      movedAt,
      source: "manual_assign",
    };
    expect(runAction(recordMoneyMovement, at(facts()), input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
  });

  it("refuses an unknown group and accepts a recorded one", () => {
    const input = {
      movementId: movement,
      month: "2026-12",
      fromCategoryId: null,
      toCategoryId: food,
      amount: 5_000,
      movedAt,
      source: "migration",
      groupId: uuid(70),
    };
    const state = at(facts(), "migration:ynab:person-1");
    expect(runAction(recordMoneyMovement, state, input)).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    const group = {
      id: uuid(70),
      planId: "plan",
      month: "2026-12" as never,
      note: null,
      createdAt: movedAt,
      performedBy: null,
    };
    expect(
      runAction(recordMoneyMovement, { ...state, moneyMovementGroups: [group] }, input).ok,
    ).toBe(true);
  });
});

describe("recordMoneyMovementGroup (migration)", () => {
  const input = {
    groupId: uuid(70),
    month: "2026-12",
    note: "Paycheck",
    createdAt: movedAt,
    performedBy: "ynab:user-1",
  };

  it("records the group of one user action", () => {
    expect(
      runAction(recordMoneyMovementGroup, at(facts(), "migration:ynab:person-1"), input),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "MoneyMovementGroup",
          row: {
            id: uuid(70),
            planId: "plan",
            month: "2026-12",
            note: "Paycheck",
            createdAt: movedAt,
            performedBy: "ynab:user-1",
          },
        },
      ],
    });
  });

  it("is refused to anyone but the migration (actor.migrationOnly)", () => {
    expect(runAction(recordMoneyMovementGroup, at(facts()), input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
  });
});
