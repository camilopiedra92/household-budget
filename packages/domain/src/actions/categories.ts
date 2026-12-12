import * as z from "zod";
import { f } from "../ontology/fields.ts";
import type { PlanState } from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";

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
  preconditions: (state, input) =>
    checkRef(state.categoryGroups, input.groupId, state.plan.id, "category group"),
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
    const missing = checkRef(state.categoryGroups, input.groupId, state.plan.id, "category group");
    if (missing) return missing;
    const group = state.categoryGroups.find((g) => g.id === input.groupId);
    if (group?.kind !== "standard")
      return { code: "category.system", message: "system groups are not deleted" };
    return state.categories.some((c) => c.groupId === input.groupId)
      ? { code: "delete.referenced", message: "the group still holds categories" }
      : null;
  },
  apply: (_state, input): FactChange[] => [
    { op: "delete", type: "CategoryGroup", key: { id: input.groupId } },
  ],
});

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
    checkRef(state.categoryGroups, input.groupId, state.plan.id, "category group"),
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
      },
    },
  ],
});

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
  preconditions: (state, input) =>
    checkRef(state.categories, input.categoryId, state.plan.id, "category") ??
    (input.groupId === undefined
      ? null
      : checkRef(state.categoryGroups, input.groupId, state.plan.id, "category group")),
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

const categoryDelete = z.object({ categoryId: f.id().schema });

/** Deletes a standard category and its money-movement history; refused while facts refer to it. */
export const deleteCategory = defineAction<PlanState, z.infer<typeof categoryDelete>>({
  name: "deleteCategory",
  input: categoryDelete,
  preconditions: (state, input) => {
    const missing = checkRef(state.categories, input.categoryId, state.plan.id, "category");
    if (missing) return missing;
    const category = state.categories.find((c) => c.id === input.categoryId);
    if (category?.kind !== "standard") {
      return {
        code: "category.system",
        message: "system and payment categories are not deleted this way",
      };
    }
    const id = input.categoryId;
    const referenced =
      state.assignments.some((a) => a.categoryId === id && a.amount !== 0) ||
      state.transactions.some((t) => t.categoryId === id) ||
      state.subtransactions.some((s) => s.categoryId === id);
    return referenced
      ? { code: "delete.referenced", message: `category ${id} is still referred to` }
      : null;
  },
  apply: (state, input): FactChange[] => [
    ...state.moneyMovements
      .filter((m) => m.fromCategoryId === input.categoryId || m.toCategoryId === input.categoryId)
      .map((m): FactChange => ({ op: "delete", type: "MoneyMovement", key: { id: m.id } })),
    { op: "delete", type: "Category", key: { id: input.categoryId } },
  ],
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
