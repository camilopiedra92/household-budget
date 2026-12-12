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

  it("refuses a category in a group of another plan (US4-AS3, ref.crossPlan)", () => {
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
      error: { code: "ref.crossPlan" },
    });
  });

  it("moves a category to another group, keeping its history (EC:category moved between groups)", () => {
    const result = runAction(updateCategory, base(), { categoryId: food, groupId: group });
    expect(result).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Category", row: { id: food, groupId: group } }],
    });
  });

  it("deletes a category with its money movements, and refuses while an assignment or transaction refers to it", () => {
    const state = {
      ...base(),
      moneyMovements: [
        {
          id: uuid(7),
          planId: "plan",
          month: yearMonth("2026-03"),
          fromCategoryId: null,
          toCategoryId: food,
          amount: money(10),
          movedAt: "2026-03-01T00:00:00.000Z",
          note: null,
          groupId: null,
          performedBy: null,
          source: "manual_assign" as const,
        },
      ],
    };
    const result = runAction(deleteCategory, state, { categoryId: food });
    expect(result.ok && result.changes.map((c) => `${c.op} ${c.type}`)).toEqual([
      "delete MoneyMovement",
      "delete Category",
    ]);
    const assigned = stateOf(planFacts().categoryNamed(food).assign(food, "2026-03", 1000).build());
    expect(runAction(deleteCategory, assigned, { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "delete.referenced" },
    });
  });

  it("refuses to delete a system category or a non-empty group", () => {
    const state = base();
    expect(runAction(deleteCategory, state, { categoryId: "rta" })).toMatchObject({ ok: false });
    const withChild = {
      ...state,
      categories: state.categories.map((c) => (c.id === food ? { ...c, groupId: group } : c)),
    };
    expect(runAction(deleteCategoryGroup, withChild, { groupId: group })).toMatchObject({
      ok: false,
      error: { code: "delete.referenced" },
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
});
