import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import { yearMonth } from "../time/time.ts";
import {
  createCategory,
  createCategoryGroup,
  deleteCategory,
  deleteCategoryGroup,
  updateCategory,
} from "./categories.ts";
import { runAction } from "./define.ts";
import { deletePayee, upsertPayee } from "./payees.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const group = uuid(1);
const food = uuid(2);

const base = () =>
  stateOf({
    ...planFacts().categoryNamed(food).build(),
    categoryGroups: [
      ...planFacts().build().categoryGroups,
      {
        id: group,
        planId: "plan",
        name: "Needs",
        hidden: false,
        sortOrder: 2,
        kind: "standard" as const,
        deleted: false,
      },
    ],
  });

describe("category, group and payee Actions (contracts/actions.md)", () => {
  it("creates a group and a category in it, keeping names byte for byte (EC:names)", () => {
    const name = "🛒 Mercado ";
    expect(
      runAction(createCategoryGroup, base(), { groupId: uuid(3), name: "Wants", sortOrder: 3 }).ok,
    ).toBe(true);
    const result = runAction(createCategory, base(), {
      categoryId: uuid(4),
      groupId: group,
      name,
      sortOrder: 0,
    });
    expect(result).toMatchObject({
      ok: true,
      changes: [{ op: "insert", type: "Category", row: { name, kind: "standard" } }],
    });
  });

  it("refuses a group of another plan exactly as a missing one, revealing nothing (US4-AS3)", () => {
    const state = base();
    const foreign = {
      ...state,
      categoryGroups: [
        ...state.categoryGroups,
        {
          id: uuid(5),
          planId: "other",
          name: "X",
          hidden: false,
          sortOrder: 0,
          kind: "standard" as const,
          deleted: false,
        },
      ],
    };
    expect(
      runAction(createCategory, foreign, {
        categoryId: uuid(6),
        groupId: uuid(5),
        name: "Y",
        sortOrder: 0,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "ref.missing", message: `no CategoryGroup ${uuid(5)}` },
    });
  });

  it("moves a category to another group, keeping its history (EC:category moved between groups)", () => {
    const result = runAction(updateCategory, base(), { categoryId: food, groupId: group });
    expect(result).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Category", row: { id: food, groupId: group } }],
    });
  });

  it("moves a deleted category's transactions and assigned money to its replacement (support: deleting categories)", () => {
    const target = uuid(20);
    const facts = planFacts()
      .account(uuid(21), "checking")
      .categoryNamed(food)
      .categoryNamed(target)
      .assign(food, "2026-02", 30_000)
      .assign(target, "2026-02", 5_000)
      .assign(food, "2026-03", 10_000)
      .transaction(uuid(21), "2026-02-10", -20_000, food, { id: uuid(22) })
      .build();
    const state = {
      ...stateOf(facts),
      moneyMovements: [
        {
          id: uuid(7),
          planId: "plan",
          month: yearMonth("2026-02"),
          fromCategoryId: null,
          toCategoryId: food,
          amount: money(30_000),
          movedAt: "2026-02-01T00:00:00.000Z",
          note: null,
          groupId: null,
          performedBy: null,
          source: "manual_assign" as const,
        },
      ],
    };
    const result = runAction(deleteCategory, state, {
      categoryId: food,
      reassignTo: target,
      movementIds: [uuid(30), uuid(31)],
      movedAt: "2026-03-12T10:00:00.000Z",
    });
    if (!result.ok) throw new Error(result.error.message);
    const summary = result.changes.map((c) =>
      c.op === "delete"
        ? `delete ${c.type}`
        : `${c.op} ${c.type} ${JSON.stringify(c.row["categoryId"] ?? c.row["toCategoryId"] ?? "")}`,
    );
    expect(summary).toEqual([
      `update Transaction "${target}"`,
      `update Assignment "${target}"`,
      `insert Assignment "${target}"`,
      "delete Assignment",
      "delete Assignment",
      `insert MoneyMovement "${target}"`,
      `insert MoneyMovement "${target}"`,
      `update Category ""`,
    ]);
    const merged = result.changes.find((c) => c.op === "update" && c.type === "Assignment");
    expect(merged).toMatchObject({ row: { month: "2026-02", amount: 35_000 } });
    expect(
      result.changes.filter((c) => c.op === "insert" && c.type === "MoneyMovement"),
    ).toMatchObject([
      { row: { source: "category_deletion", fromCategoryId: food, amount: 30_000 } },
      { row: { source: "category_deletion", fromCategoryId: food, amount: 10_000 } },
    ]);
  });

  it("requires a replacement when the category has transactions", () => {
    const facts = planFacts()
      .account(uuid(21), "checking")
      .categoryNamed(food)
      .transaction(uuid(21), "2026-02-10", -20_000, food)
      .build();
    expect(
      runAction(deleteCategory, stateOf(facts), {
        categoryId: food,
        movementIds: [],
        movedAt: "2026-03-12T10:00:00.000Z",
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "delete.reassignmentRequired" },
    });
  });

  it("returns a category's assigned money to Ready to Assign when it has no transactions", () => {
    const facts = planFacts().categoryNamed(food).assign(food, "2026-03", 10_000).build();
    const result = runAction(deleteCategory, stateOf(facts), {
      categoryId: food,
      movementIds: [uuid(30)],
      movedAt: "2026-03-12T10:00:00.000Z",
    });
    expect(result.ok && result.changes.map((c) => `${c.op} ${c.type}`)).toEqual([
      "delete Assignment",
      "insert MoneyMovement",
      "update Category",
    ]);
    expect(result.ok && result.changes[1]).toMatchObject({
      row: { fromCategoryId: food, toCategoryId: null, source: "category_deletion" },
    });
  });

  it("reassigns money without leaving a zero assignment, and refuses an unsafe sum (review F5)", () => {
    const target = uuid(40);
    const facts = planFacts()
      .categoryNamed(food)
      .categoryNamed(target)
      .assign(food, "2026-02", 30_000)
      .assign(target, "2026-02", -30_000)
      .build();
    const input = {
      categoryId: food,
      reassignTo: target,
      movementIds: [uuid(41)],
      movedAt: "2026-03-12T10:00:00.000Z",
    };
    const result = runAction(deleteCategory, stateOf(facts), input);
    expect(result.ok && result.changes.filter((c) => c.type === "Assignment")).toEqual([
      {
        op: "delete",
        type: "Assignment",
        key: { planId: "plan", categoryId: target, month: "2026-02" },
      },
      {
        op: "delete",
        type: "Assignment",
        key: { planId: "plan", categoryId: food, month: "2026-02" },
      },
    ]);
    const huge = {
      ...facts,
      assignments: facts.assignments.map((a) => ({ ...a, amount: money(Number.MAX_SAFE_INTEGER) })),
    };
    expect(runAction(deleteCategory, stateOf(huge), input)).toMatchObject({
      ok: false,
      error: { code: "amount.unsafe" },
    });
  });

  it("refuses to delete a system category or a non-empty group", () => {
    const state = base();
    expect(
      runAction(deleteCategory, state, {
        categoryId: "rta",
        movementIds: [],
        movedAt: "2026-03-12T10:00:00.000Z",
      }),
    ).toMatchObject({ ok: false });
    const withChild = {
      ...state,
      categories: state.categories.map((c) => (c.id === food ? { ...c, groupId: group } : c)),
    };
    expect(runAction(deleteCategoryGroup, withChild, { groupId: group })).toMatchObject({
      ok: false,
      error: { code: "delete.referenced" },
    });
  });

  it("deletes a group that holds only deleted categories, keeping it as a tombstone (review F4)", () => {
    const state = base();
    const onlyTombstone = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === food ? { ...c, groupId: group, deleted: true, hidden: true } : c,
      ),
    };
    const result = runAction(deleteCategoryGroup, onlyTombstone, { groupId: group });
    expect(result).toMatchObject({
      ok: true,
      changes: [
        { op: "update", type: "CategoryGroup", row: { id: group, deleted: true, hidden: true } },
      ],
    });
    const after = {
      ...onlyTombstone,
      categoryGroups: onlyTombstone.categoryGroups.map((g) =>
        g.id === group ? { ...g, deleted: true, hidden: true } : g,
      ),
    };
    expect(
      runAction(createCategory, after, { categoryId: uuid(9), groupId: group, name: "New" }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    expect(runAction(updateCategory, after, { categoryId: food, groupId: group })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    expect(runAction(deleteCategoryGroup, after, { groupId: group })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("creates and renames a payee, and refuses to delete a transfer payee or one in use", () => {
    const payee = uuid(8);
    expect(
      runAction(upsertPayee, base(), { payeeId: payee, name: "Netflix", hidden: false }).ok,
    ).toBe(true);
    const withPayee = {
      ...base(),
      payees: [
        { id: payee, planId: "plan", name: "Netflix", transferAccountId: null, hidden: false },
      ],
    };
    expect(
      runAction(upsertPayee, withPayee, { payeeId: payee, name: "Netflix Inc", hidden: true }),
    ).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Payee", row: { name: "Netflix Inc", hidden: true } }],
    });
    expect(runAction(deletePayee, withPayee, { payeeId: payee }).ok).toBe(true);
    const transferPayee = {
      ...withPayee,
      payees: withPayee.payees.map((p) => ({ ...p, transferAccountId: "acc" })),
    };
    expect(runAction(deletePayee, transferPayee, { payeeId: payee })).toMatchObject({
      ok: false,
      error: { code: "delete.referenced" },
    });
  });

  it("creates a new category with the name of a deleted one: a new id, the tombstone untouched", () => {
    const facts = planFacts().categoryNamed(food).build();
    const deleted = runAction(deleteCategory, stateOf(facts), {
      categoryId: food,
      movementIds: [],
      movedAt: "2026-03-12T10:00:00.000Z",
    });
    if (!deleted.ok) throw new Error(deleted.error.message);
    const tombstoned = stateOf({
      ...facts,
      categories: facts.categories.map((c) =>
        c.id === food ? { ...c, deleted: true, hidden: true } : c,
      ),
    });
    const withGroup = {
      ...tombstoned,
      categoryGroups: [
        ...tombstoned.categoryGroups,
        {
          id: group,
          planId: "plan",
          name: "Needs",
          hidden: false,
          sortOrder: 2,
          kind: "standard" as const,
          deleted: false,
        },
      ],
    };
    const created = runAction(createCategory, withGroup, {
      categoryId: uuid(40),
      groupId: group,
      name: food,
      sortOrder: 0,
    });
    expect(created).toMatchObject({
      ok: true,
      changes: [
        { op: "insert", type: "Category", row: { id: uuid(40), name: food, deleted: false } },
      ],
    });
  });

  it("refuses a second category with the same name in the same group, as YNAB does (Lab L-18)", () => {
    const state = base();
    const named = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === food ? { ...c, groupId: group, name: "Mercado" } : c,
      ),
    };
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(41),
        groupId: group,
        name: "Mercado",
        sortOrder: 0,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
    const other = uuid(42);
    const otherGroup = {
      ...named,
      categoryGroups: [
        ...named.categoryGroups,
        {
          id: other,
          planId: "plan",
          name: "Other",
          hidden: false,
          sortOrder: 9,
          kind: "standard" as const,
          deleted: false,
        },
      ],
    };
    expect(
      runAction(createCategory, otherGroup, {
        categoryId: uuid(43),
        groupId: other,
        name: "Mercado",
        sortOrder: 0,
      }).ok,
    ).toBe(true);
    const tombstoned = {
      ...named,
      categories: named.categories.map((c) => (c.id === food ? { ...c, deleted: true } : c)),
    };
    expect(
      runAction(createCategory, tombstoned, {
        categoryId: uuid(44),
        groupId: group,
        name: "Mercado",
        sortOrder: 0,
      }).ok,
    ).toBe(true);
    const second = uuid(45);
    const two = {
      ...named,
      categories: [
        ...named.categories,
        ...named.categories
          .filter((c) => c.id === food)
          .map((c) => ({ ...c, id: second, name: "Otro" })),
      ],
    };
    expect(runAction(updateCategory, two, { categoryId: second, name: "Mercado" })).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
  });

  it("allows moving a category into a group that already has one with its name, as YNAB's drag and drop does (Lab L-18)", () => {
    const state = base();
    const other = uuid(46);
    const moved = uuid(47);
    const withBoth = {
      ...state,
      categoryGroups: [
        ...state.categoryGroups,
        {
          id: other,
          planId: "plan",
          name: "Other",
          hidden: false,
          sortOrder: 9,
          kind: "standard" as const,
          deleted: false,
        },
      ],
      categories: [
        ...state.categories.map((c) =>
          c.id === food ? { ...c, groupId: group, name: "Same" } : c,
        ),
        ...state.categories
          .filter((c) => c.id === food)
          .map((c) => ({ ...c, id: moved, groupId: other, name: "Same" })),
      ],
    };
    expect(runAction(updateCategory, withBoth, { categoryId: moved, groupId: group }).ok).toBe(
      true,
    );
    expect(
      runAction(updateCategory, withBoth, { categoryId: moved, groupId: group, name: "Same" }).ok,
    ).toBe(true);
  });

  it("compares names ignoring case but not surrounding spaces, and stores them as typed (Lab L-18)", () => {
    const state = base();
    const named = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === food ? { ...c, groupId: group, name: "Mercado" } : c,
      ),
    };
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(48),
        groupId: group,
        name: "mercado",
        sortOrder: 0,
      }),
    ).toMatchObject({ ok: false, error: { code: "name.taken" } });
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(49),
        groupId: group,
        name: "  Mercado  ",
        sortOrder: 0,
      }),
    ).toMatchObject({
      ok: true,
      changes: [{ op: "insert", type: "Category", row: { name: "  Mercado  " } }],
    });
  });
});
