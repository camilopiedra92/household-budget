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
  updateCategoryGroup,
} from "./categories.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import { deletePayee, upsertPayee } from "./payees.ts";

/** A field of any inserted or updated row, whatever its type. */
const field = (row: Readonly<Record<string, unknown>>, name: string): unknown => row[name];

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
    const name = "🛒 Groceries ";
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
        : `${c.op} ${c.type} ${JSON.stringify(field(c.row, "categoryId") ?? field(c.row, "toCategoryId") ?? "")}`,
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
        {
          id: payee,
          planId: "plan",
          name: "Netflix",
          transferAccountId: null,
          hidden: false,
          kind: "standard" as const,
          renameOnImport: true,
          categorization: "history" as const,
          defaultCategoryId: null,
        },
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
      error: { code: "payee.system" },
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

  it("migrates two categories sharing a name in one group, which a move leaves in YNAB (YR-31, Lab L-18)", () => {
    const state = base();
    const named = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === food ? { ...c, groupId: group, name: "Groceries" } : c,
      ),
    };
    const input = { categoryId: uuid(43), groupId: group, name: "Groceries", sortOrder: 0 };
    expect(
      runAction(createCategory, { ...named, actor: migrationActor("owner") }, input),
    ).toMatchObject({ ok: true });
    expect(runAction(createCategory, named, input)).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
  });

  it("migrates a rename that YNAB holds beside a same-named category moved into the group (YR-31)", () => {
    const state = base();
    const original = state.categories.find((c) => c.id === food);
    if (original === undefined) throw new Error("the fixture has the food category");
    const moved = { ...original, groupId: group, name: "Groceries" };
    const named = {
      ...state,
      categories: [
        ...state.categories.map((c) => (c.id === food ? moved : c)),
        { ...moved, id: uuid(44), name: "Otro" },
      ],
    };
    const input = { categoryId: uuid(44), name: "Groceries" };
    expect(
      runAction(updateCategory, { ...named, actor: migrationActor("owner") }, input),
    ).toMatchObject({ ok: true });
    expect(runAction(updateCategory, named, input)).toMatchObject({
      ok: false,
      error: { code: "name.taken" },
    });
  });

  it("refuses a second category with the same name in the same group, as YNAB does (Lab L-18)", () => {
    const state = base();
    const named = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === food ? { ...c, groupId: group, name: "Groceries" } : c,
      ),
    };
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(41),
        groupId: group,
        name: "Groceries",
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
        name: "Groceries",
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
        name: "Groceries",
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
    expect(runAction(updateCategory, two, { categoryId: second, name: "Groceries" })).toMatchObject(
      {
        ok: false,
        error: { code: "name.taken" },
      },
    );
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
        c.id === food ? { ...c, groupId: group, name: "Groceries" } : c,
      ),
    };
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(48),
        groupId: group,
        name: "groceries",
        sortOrder: 0,
      }),
    ).toMatchObject({ ok: false, error: { code: "name.taken" } });
    expect(
      runAction(createCategory, named, {
        categoryId: uuid(49),
        groupId: group,
        name: "  Groceries  ",
        sortOrder: 0,
      }),
    ).toMatchObject({
      ok: true,
      changes: [{ op: "insert", type: "Category", row: { name: "  Groceries  " } }],
    });
  });
});

describe("system categories and groups (YR-34, Lab L-21)", () => {
  const internal = uuid(901);
  const cardGroup = uuid(902);
  const rta = uuid(903);
  const uncategorized = uuid(904);
  const payment = uuid(905);
  const tombstone = uuid(906);
  const system = () => {
    const state = base();
    const row = (
      id: string,
      groupId: string,
      name: string,
      kind: "standard" | "readyToAssignInflow" | "uncategorized" | "creditCardPayment",
    ) => ({
      id,
      planId: "plan",
      groupId,
      name,
      hidden: false,
      sortOrder: 0,
      kind,
      linkedAccountId: kind === "creditCardPayment" ? uuid(907) : null,
      note: null,
      deleted: id === tombstone,
    });
    return {
      ...state,
      categoryGroups: [
        ...state.categoryGroups,
        {
          id: internal,
          planId: "plan",
          name: "Internal",
          hidden: false,
          sortOrder: 0,
          kind: "internal" as const,
          deleted: false,
        },
        {
          id: cardGroup,
          planId: "plan",
          name: "Credit Card Payments",
          hidden: false,
          sortOrder: 1,
          kind: "creditCardPayments" as const,
          deleted: false,
        },
      ],
      categories: [
        ...state.categories,
        row(rta, internal, "Inflow: Ready to Assign", "readyToAssignInflow"),
        row(uncategorized, internal, "Uncategorized", "uncategorized"),
        row(payment, cardGroup, "Card", "creditCardPayment"),
        row(tombstone, group, "Old", "standard"),
      ],
    } as typeof state;
  };
  const code = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? "ok" : result.error?.code;

  it("refuses any edit of Ready to Assign, Uncategorized or their group", () => {
    for (const categoryId of [rta, uncategorized]) {
      expect(code(runAction(updateCategory, system(), { categoryId, name: "X" }))).toBe(
        "category.system",
      );
      expect(code(runAction(updateCategory, system(), { categoryId, hidden: true }))).toBe(
        "category.system",
      );
    }
    expect(
      code(runAction(updateCategoryGroup, system(), { groupId: internal, hidden: true })),
    ).toBe("category.system");
  });

  it("lets a card's payment category and its group be hidden, nothing else", () => {
    expect(code(runAction(updateCategory, system(), { categoryId: payment, hidden: true }))).toBe(
      "ok",
    );
    expect(
      code(
        runAction(updateCategory, system(), { categoryId: payment, name: "Card", hidden: true }),
      ),
    ).toBe("ok");
    expect(code(runAction(updateCategory, system(), { categoryId: payment, name: "Visa" }))).toBe(
      "category.system",
    );
    expect(code(runAction(updateCategory, system(), { categoryId: payment, groupId: group }))).toBe(
      "category.system",
    );
    expect(
      code(runAction(updateCategoryGroup, system(), { groupId: cardGroup, hidden: true })),
    ).toBe("ok");
    expect(
      code(runAction(updateCategoryGroup, system(), { groupId: cardGroup, name: "Cards" })),
    ).toBe("category.system");
  });

  // Lab session 8 (2026-12-12, web app): a card's payment category took a note, kept after a
  // reload; it could not be dragged out of its group, nor reordered within it.
  it("lets a card's payment category take a note, and keeps its place", () => {
    expect(code(runAction(updateCategory, system(), { categoryId: payment, note: "x" }))).toBe(
      "ok",
    );
    expect(code(runAction(updateCategory, system(), { categoryId: payment, sortOrder: 9 }))).toBe(
      "category.system",
    );
  });

  it("refuses a standard category created in, or moved into, a system group", () => {
    for (const groupId of [internal, cardGroup]) {
      expect(
        code(runAction(createCategory, system(), { categoryId: uuid(908), groupId, name: "New" })),
      ).toBe("category.system");
      expect(code(runAction(updateCategory, system(), { categoryId: food, groupId }))).toBe(
        "category.system",
      );
    }
  });

  it("answers an edit of a deleted category as a missing one", () => {
    expect(
      runAction(updateCategory, system(), { categoryId: tombstone, name: "Back" }),
    ).toMatchObject({
      ok: false,
      error: { code: "ref.missing", message: `no Category ${tombstone}` },
    });
  });
});
