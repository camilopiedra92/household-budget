import * as z from "zod";
import { add, neg } from "../money/money.ts";
import { f } from "../ontology/fields.ts";
import type { PlanState } from "../ontology/objects.ts";
import { isMigration } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";
import { leavingViews } from "./saved-views.ts";

/** Groups that are not tombstones: a deleted group is answered as a missing one. */
const liveGroups = (state: PlanState) => state.categoryGroups.filter((g) => !g.deleted);

/** Categories that are not tombstones: a deleted category is answered as a missing one. */
const liveCategories = (state: PlanState) => state.categories.filter((c) => !c.deleted);

/**
 * System categories and groups, as YNAB's web app offers them (lab L-21, 2026-12-12,
 * docs/ynab-reference.md YR-34): Ready to Assign, Uncategorized and their group are not shown,
 * so nothing about them changes; a card's payment category and the Credit Card Payments group
 * can only be hidden, and that group takes no other category. `hidden` is the field each
 * allows; a field resent at its current value changes nothing and is accepted.
 */
function systemEdit(
  row: Record<string, unknown>,
  input: Record<string, unknown>,
  allowed: readonly string[],
) {
  const changed = Object.entries(input).filter(
    ([key, value]) =>
      value !== undefined && !key.endsWith("Id") && !allowed.includes(key) && row[key] !== value,
  );
  // A category's groupId is a move; a group's own groupId only names it.
  const moved =
    "groupId" in row && input["groupId"] !== undefined && input["groupId"] !== row["groupId"];
  return changed.length > 0 || moved
    ? { code: "category.system" as const, message: "a system category or group keeps this field" }
    : null;
}

/** Only standard groups take categories made or moved by a person (YR-34). */
function standardGroup(state: PlanState, groupId: string | undefined) {
  const group = state.categoryGroups.find((g) => g.id === groupId);
  return group === undefined || group.kind === "standard"
    ? null
    : { code: "category.system" as const, message: "a system group takes no other category" };
}

const groupInput = z.object({
  groupId: f.id().schema,
  name: f.text().schema,
  hidden: z.boolean().default(false),
  sortOrder: z.int().default(0),
});

export const createCategoryGroup = defineAction<PlanState, z.infer<typeof groupInput>>({
  name: "createCategoryGroup",
  input: groupInput,
  preconditions: () => null,
  apply: (state, input): FactChange[] => [
    {
      op: "insert",
      type: "CategoryGroup",
      row: {
        id: input.groupId,
        planId: state.plan.id,
        name: input.name,
        hidden: input.hidden,
        sortOrder: input.sortOrder,
        kind: "standard",
        deleted: false,
      },
    },
  ],
});

const groupUpdate = z.object({
  groupId: f.id().schema,
  name: f.text().schema.optional(),
  hidden: z.boolean().optional(),
  sortOrder: z.int().optional(),
});

export const updateCategoryGroup = defineAction<PlanState, z.infer<typeof groupUpdate>>({
  name: "updateCategoryGroup",
  input: groupUpdate,
  preconditions: (state, input) => {
    const missing = checkRef(liveGroups(state), input.groupId, state.plan.id, "CategoryGroup");
    if (missing) return missing;
    const group = state.categoryGroups.find((g) => g.id === input.groupId);
    if (group === undefined || group.kind === "standard") return null;
    return systemEdit(group, input, group.kind === "creditCardPayments" ? ["hidden"] : []);
  },
  apply: (state, input): FactChange[] => {
    const group = state.categoryGroups.find((g) => g.id === input.groupId);
    if (group === undefined) throw new Error("checked by the preconditions");
    return [
      {
        op: "update",
        type: "CategoryGroup",
        row: { ...group, ...definedOnly(input, ["name", "hidden", "sortOrder"]) },
      },
    ];
  },
});

const groupDelete = z.object({ groupId: f.id().schema });

export const deleteCategoryGroup = defineAction<PlanState, z.infer<typeof groupDelete>>({
  name: "deleteCategoryGroup",
  input: groupDelete,
  preconditions: (state, input) => {
    const missing = checkRef(liveGroups(state), input.groupId, state.plan.id, "CategoryGroup");
    if (missing) return missing;
    const group = state.categoryGroups.find((g) => g.id === input.groupId);
    if (group?.kind !== "standard")
      return { code: "category.system", message: "system groups are not deleted" };
    return state.categories.some((c) => c.groupId === input.groupId && !c.deleted)
      ? { code: "delete.referenced", message: "the group still holds categories" }
      : null;
  },
  // A tombstone, like a deleted category: its deleted categories still point at it, and
  // YNAB's API reports deleted groups the same way (review F4, 2026-12-12).
  apply: (state, input): FactChange[] => {
    const group = state.categoryGroups.find((g) => g.id === input.groupId);
    if (group === undefined) throw new Error("checked by the preconditions");
    return [
      { op: "update", type: "CategoryGroup", row: { ...group, deleted: true, hidden: true } },
    ];
  },
});

/**
 * YNAB refuses creating or renaming a category to a name another non-deleted category in the
 * same group has; another group, or a deleted category's name, is fine. Moving is not checked
 * (Lab L-18, observed 2026-12-12), so this is a write rule, not a data invariant.
 */
function categoryNameTaken(state: PlanState, groupId: string, name: string, except?: string) {
  // A migration keeps what YNAB holds: a move there can leave two categories with one name in a
  // group (YR-31, Lab L-18), and a later create or rename must carry it across.
  if (isMigration(state.actor)) return null;
  // YNAB compares ignoring case but keeps and compares surrounding spaces (Lab L-18).
  // toLowerCase, not toLocaleLowerCase: the engine has no locale, and the result must not vary by device.
  const key = name.toLowerCase();
  return state.categories.some(
    (c) => !c.deleted && c.groupId === groupId && c.name.toLowerCase() === key && c.id !== except,
  )
    ? {
        code: "name.taken" as const,
        message: "a category with this name already exists in this group",
      }
    : null;
}

const categoryInput = z.object({
  categoryId: f.id().schema,
  groupId: f.id().schema,
  name: f.text().schema,
  hidden: z.boolean().default(false),
  sortOrder: z.int().default(0),
  note: z.string().min(1).optional(),
});

export const createCategory = defineAction<PlanState, z.infer<typeof categoryInput>>({
  name: "createCategory",
  input: categoryInput,
  preconditions: (state, input) =>
    checkRef(liveGroups(state), input.groupId, state.plan.id, "CategoryGroup") ??
    standardGroup(state, input.groupId) ??
    categoryNameTaken(state, input.groupId, input.name),
  apply: (state, input): FactChange[] => [
    {
      op: "insert",
      type: "Category",
      row: {
        id: input.categoryId,
        planId: state.plan.id,
        groupId: input.groupId,
        name: input.name,
        hidden: input.hidden,
        sortOrder: input.sortOrder,
        kind: "standard",
        linkedAccountId: null,
        note: input.note ?? null,
        deleted: false,
      },
    },
  ],
});

/**
 * A rename is checked against the target group; a move alone is not, because YNAB lets a
 * drag and drop leave two categories with one name in a group (Lab L-18).
 */
function sameNameInGroup(
  state: PlanState,
  input: { categoryId: string; groupId?: string | undefined; name?: string | undefined },
) {
  const category = state.categories.find((c) => c.id === input.categoryId);
  if (category === undefined || input.name === undefined || input.name === category.name)
    return null;
  return categoryNameTaken(state, input.groupId ?? category.groupId, input.name, category.id);
}

const categoryUpdate = z.object({
  categoryId: f.id().schema,
  groupId: f.id().schema.optional(),
  name: f.text().schema.optional(),
  hidden: z.boolean().optional(),
  sortOrder: z.int().optional(),
  note: z.string().min(1).nullable().optional(),
});

export const updateCategory = defineAction<PlanState, z.infer<typeof categoryUpdate>>({
  name: "updateCategory",
  input: categoryUpdate,
  preconditions: (state, input) => {
    const missing = checkRef(liveCategories(state), input.categoryId, state.plan.id, "Category");
    if (missing) return missing;
    const category = state.categories.find((c) => c.id === input.categoryId);
    if (category !== undefined && category.kind !== "standard")
      // A payment category is hidden and noted like any other, nothing else (YR-34, lab
      // session 8: a note kept after a reload; no move out of its group, no reorder in it).
      return systemEdit(
        category,
        input,
        category.kind === "creditCardPayment" ? ["hidden", "note"] : [],
      );
    return (
      (input.groupId === undefined
        ? null
        : (checkRef(liveGroups(state), input.groupId, state.plan.id, "CategoryGroup") ??
          standardGroup(state, input.groupId))) ?? sameNameInGroup(state, input)
    );
  },
  apply: (state, input): FactChange[] => {
    const category = state.categories.find((c) => c.id === input.categoryId);
    if (category === undefined) throw new Error("checked by the preconditions");
    return [
      {
        op: "update",
        type: "Category",
        row: {
          ...category,
          ...definedOnly(input, ["groupId", "name", "hidden", "sortOrder", "note"]),
        },
      },
    ];
  },
});

const categoryDelete = z.object({
  categoryId: f.id().schema,
  /** Required when the category has transactions (support: deleting categories). */
  reassignTo: f.id().schema.optional(),
  /** Ids for the `category_deletion` movements, one per month with assigned money. */
  movementIds: z.array(f.id().schema),
  movedAt: f.timestamp().schema,
});

/**
 * Deletes a standard category as YNAB does
 * (https://support.ynab.com/en_us/adding-removing-and-customizing-categories-a-guide-HJFO5j909,
 * docs/ynab-reference.md YR-30): with transactions, they and the assigned money move to the
 * replacement; without, the assigned money returns to Ready to Assign. Each moved month is
 * recorded as a `category_deletion` movement, and the category stays as a tombstone so that
 * history keeps pointing at it.
 */
export const deleteCategory = defineAction<PlanState, z.infer<typeof categoryDelete>>({
  name: "deleteCategory",
  input: categoryDelete,
  preconditions: (state, input) => {
    const missing = checkRef(state.categories, input.categoryId, state.plan.id, "Category");
    if (missing) return missing;
    const category = state.categories.find((c) => c.id === input.categoryId);
    if (category?.deleted === true)
      return { code: "ref.missing", message: "the category is already deleted" };
    if (category?.kind !== "standard") {
      return {
        code: "category.system",
        message: "system and payment categories are not deleted this way",
      };
    }
    const id = input.categoryId;
    // A migration replays YNAB's own deletion: YNAB already moved the transactions and money
    // and recorded its movements, which the run brings separately (data-model MoneyMovement).
    // Whatever still points at the category means the run is inconsistent (FR-023).
    if (isMigration(state.actor)) {
      const held =
        state.transactions.some((t) => t.categoryId === id) ||
        state.subtransactions.some((s) => s.categoryId === id) ||
        state.assignments.some((a) => a.categoryId === id);
      return held
        ? { code: "delete.referenced", message: `category ${id} still holds facts` }
        : null;
    }
    const hasTransactions =
      state.transactions.some((t) => t.categoryId === id) ||
      state.subtransactions.some((s) => s.categoryId === id);
    if (hasTransactions && input.reassignTo === undefined) {
      return {
        code: "delete.reassignmentRequired",
        message: "choose a category to take its transactions and money",
      };
    }
    if (input.reassignTo !== undefined) {
      const bad = checkRef(state.categories, input.reassignTo, state.plan.id, "Category");
      if (bad) return bad;
      const target = state.categories.find((c) => c.id === input.reassignTo);
      if (target?.kind !== "standard" || target.deleted || target.id === id) {
        return {
          code: "input.invalid",
          message: "the replacement must be another standard category",
        };
      }
      // A loan's paired category is used only for payments to that loan (FR-005, review F7).
      if (target.linkedAccountId !== null) {
        return {
          code: "loan.pairedCategory",
          message: "a loan's paired category cannot take another category's transactions",
        };
      }
    }
    if (input.reassignTo !== undefined) {
      const target = input.reassignTo;
      const unsafe = state.assignments.some((a) => {
        if (a.categoryId !== id) return false;
        const existing = state.assignments.find(
          (x) => x.categoryId === target && x.month === a.month,
        );
        const sum = BigInt(a.amount) + BigInt(existing?.amount ?? 0);
        return sum > BigInt(Number.MAX_SAFE_INTEGER) || sum < -BigInt(Number.MAX_SAFE_INTEGER);
      });
      if (unsafe) {
        return { code: "amount.unsafe", message: "the merged assignment would not be exact" };
      }
    }
    const needed = state.assignments.filter((a) => a.categoryId === id && a.amount !== 0).length;
    return input.movementIds.length < needed
      ? { code: "input.invalid", message: `${String(needed)} movement ids are needed` }
      : null;
  },
  apply: (state, input): FactChange[] => {
    const id = input.categoryId;
    const category = state.categories.find((c) => c.id === id);
    if (category === undefined) throw new Error("checked by the preconditions");
    const tombstone: FactChange = {
      op: "update",
      type: "Category",
      row: { ...category, deleted: true, hidden: true },
    };
    const target = input.reassignTo ?? null;
    // A payee's default follows its category to the replacement, or to none, so no new entry
    // takes a deleted category (FR-013, research R6; US3 review F2).
    const defaults: FactChange[] = state.payees
      .filter((p) => p.defaultCategoryId === id)
      .map((p) => ({ op: "update", type: "Payee", row: { ...p, defaultCategoryId: target } }));
    const views = leavingViews(state, id);
    if (isMigration(state.actor)) return [...views, tombstone, ...defaults];
    const changes: FactChange[] = [...views, ...defaults];
    // A match's import keeps its category for an unmatch to re-create; it follows the
    // transactions to the replacement, or to none (branch review F2). The migration keeps YNAB's.
    for (const p of state.matchedPartners) {
      if (p.fields.categoryId === id)
        changes.push({
          op: "update",
          type: "MatchedPartner",
          row: { ...p, fields: { ...p.fields, categoryId: target } },
        });
    }
    if (target !== null) {
      for (const t of state.transactions) {
        if (t.categoryId === id)
          changes.push({ op: "update", type: "Transaction", row: { ...t, categoryId: target } });
      }
      for (const part of state.subtransactions) {
        if (part.categoryId === id)
          changes.push({
            op: "update",
            type: "Subtransaction",
            row: { ...part, categoryId: target },
          });
      }
    }
    const moved = state.assignments.filter((a) => a.categoryId === id && a.amount !== 0);
    if (target !== null) {
      for (const a of moved) {
        const existing = state.assignments.find(
          (x) => x.categoryId === target && x.month === a.month,
        );
        if (existing === undefined) {
          changes.push({ op: "insert", type: "Assignment", row: { ...a, categoryId: target } });
          continue;
        }
        const amount = add(existing.amount, a.amount, `category ${target}`);
        // Assignment.amount is never 0: a sum of zero removes the row (review F5, 2026-12-12).
        changes.push(
          amount === 0
            ? {
                op: "delete",
                type: "Assignment",
                key: { planId: existing.planId, categoryId: target, month: existing.month },
              }
            : { op: "update", type: "Assignment", row: { ...existing, amount } },
        );
      }
    }
    for (const a of state.assignments.filter((x) => x.categoryId === id)) {
      changes.push({
        op: "delete",
        type: "Assignment",
        key: { planId: a.planId, categoryId: id, month: a.month },
      });
    }
    for (const [index, a] of moved.entries()) {
      const positive = a.amount > 0;
      const movementId = input.movementIds[index];
      // The preconditions refused fewer ids than movements.
      if (movementId === undefined) throw new Error("a movement without an id");
      changes.push({
        op: "insert",
        type: "MoneyMovement",
        row: {
          id: movementId,
          planId: state.plan.id,
          month: a.month,
          fromCategoryId: positive ? id : target,
          toCategoryId: positive ? target : id,
          amount: positive ? a.amount : neg(a.amount),
          movedAt: input.movedAt,
          note: null,
          groupId: null,
          performedBy: null,
          source: "category_deletion",
          assignedAfter: null,
        },
      });
    }
    changes.push(tombstone);
    return changes;
  },
});

/** The input's listed fields that were given, so an update changes only what was sent. */
export function definedOnly<T extends object, K extends keyof T>(
  input: T,
  keys: readonly K[],
): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (input[k] !== undefined) out[k] = input[k];
  return out;
}
