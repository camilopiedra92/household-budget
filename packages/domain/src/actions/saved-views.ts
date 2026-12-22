import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { foldText } from "../engine/payees.ts";
import { placedViews, presetViewNames } from "../engine/views.ts";
import type { PlanState } from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { withMoved } from "./ordering.ts";
import { checkRef } from "./refs.ts";

/** YNAB's limit ([VIEWS]; register YR-94). It binds creating alone: an undo may pass it (R7). */
const maxSavedViews = 12;

/** The names of All and the presets, folded. The app adds its translated ones (constitution VIII). */
const presetNames: ReadonlySet<string> = new Set([
  "all",
  "overspent",
  "underfunded",
  "overfunded",
  "money available",
  "snoozed",
]);

/** Refuses a name another view, a preset or All has, whatever the case (Lab L-150). */
function nameTaken(state: PlanState, name: string, except?: string): ActionError | null {
  const key = foldText(name);
  return presetNames.has(key) || state.savedViews.some((v) => v.nameKey === key && v.id !== except)
    ? { code: "name.taken", message: "a view is already named so" }
    : null;
}

/** Refuses categories no view holds: repeated, not in the plan, deleted or internal. */
function badCategories(state: PlanState, ids: readonly string[]): ActionError | null {
  if (new Set(ids).size !== ids.length)
    return { code: "input.invalid", message: "a category is named twice" };
  const live = state.categories.filter((c) => !c.deleted);
  for (const id of ids) {
    const missing = checkRef(live, id, state.plan.id, "Category");
    if (missing) return missing;
    const kind = live.find((c) => c.id === id)?.kind;
    if (kind !== "standard" && kind !== "creditCardPayment")
      return { code: "category.system", message: "a view holds no internal category" };
  }
  return null;
}

const held = (state: PlanState, viewId: string): string[] =>
  state.savedViewCategories.filter((c) => c.viewId === viewId).map((c) => c.categoryId);

const holding = (state: PlanState, viewId: string, ids: readonly string[]): FactChange[] =>
  ids.map((categoryId) => ({
    op: "insert",
    type: "SavedViewCategory",
    row: { viewId, categoryId, planId: state.plan.id },
  }));

const releasing = (viewId: string, ids: readonly string[]): FactChange[] =>
  ids.map((categoryId) => ({
    op: "delete",
    type: "SavedViewCategory",
    key: { viewId, categoryId },
  }));

const nameInput = z.string().trim().min(1).max(50);
const categoriesInput = z.array(f.id().schema);

/** Takes a category out of every view, before it is deleted (US6-AS7). Hiding it does not. */
export const leavingViews = (state: PlanState, categoryId: string): FactChange[] =>
  state.savedViewCategories
    .filter((c) => c.categoryId === categoryId)
    .flatMap((c) => releasing(c.viewId, [categoryId]));

const createInput = z.object({
  viewId: f.id().schema,
  name: nameInput,
  /** May be empty: YNAB saves such a view (Lab L-150). */
  categoryIds: categoriesInput,
});

/** Saves a view, last in the order it shares with the presets (feature 004, US6; YR-94; L-150). */
export const createSavedView = defineAction<PlanState, z.infer<typeof createInput>>({
  name: "createSavedView",
  input: createInput,
  preconditions: (state, input) =>
    state.savedViews.length >= maxSavedViews
      ? { code: "view.limit", message: `a plan saves at most ${String(maxSavedViews)} views` }
      : (nameTaken(state, input.name) ?? badCategories(state, input.categoryIds)),
  apply: (state, { viewId, name, categoryIds }) => [
    {
      op: "insert",
      type: "SavedView",
      row: { id: viewId, planId: state.plan.id, name, nameKey: foldText(name) },
    },
    {
      op: "insert",
      type: "SavedViewPlace",
      row: {
        viewId,
        planId: state.plan.id,
        sortOrder: Math.max(-1, ...placedViews(state).map((v) => v.sortOrder)) + 1,
      },
    },
    ...holding(state, viewId, categoryIds),
  ],
});

const updateInput = z.object({
  viewId: f.id().schema,
  name: nameInput.optional(),
  /** The whole set of categories, not what to add. */
  categoryIds: categoriesInput.optional(),
});

/** Renames a view, or gives it another set of categories (US6-AS3), writing only what changes. */
export const updateSavedView = defineAction<PlanState, z.infer<typeof updateInput>>({
  name: "updateSavedView",
  input: updateInput,
  preconditions: (state, input) =>
    checkRef(state.savedViews, input.viewId, state.plan.id, "SavedView") ??
    (input.name === undefined ? null : nameTaken(state, input.name, input.viewId)) ??
    badCategories(state, input.categoryIds ?? []),
  apply: (state, { viewId, name, categoryIds }) => {
    const view = state.savedViews.find((v) => v.id === viewId);
    if (view === undefined) throw new Error("checked by the preconditions");
    const changes: FactChange[] = [];
    if (name !== undefined && name !== view.name)
      changes.push({
        op: "update",
        type: "SavedView",
        row: { id: viewId, name, nameKey: foldText(name) },
      });
    if (categoryIds === undefined) return changes;
    const now = held(state, viewId);
    return [
      ...changes,
      ...releasing(
        viewId,
        now.filter((id) => !categoryIds.includes(id)),
      ),
      ...holding(
        state,
        viewId,
        categoryIds.filter((id) => !now.includes(id)),
      ),
    ];
  },
});

const deleteInput = z.object({ viewId: f.id().schema });

/** Deletes a view, its categories' rows and its place first as they refer to it (US6-AS3). */
export const deleteSavedView = defineAction<PlanState, z.infer<typeof deleteInput>>({
  name: "deleteSavedView",
  input: deleteInput,
  preconditions: (state, input) =>
    checkRef(state.savedViews, input.viewId, state.plan.id, "SavedView"),
  apply: (state, { viewId }) => [
    ...releasing(viewId, held(state, viewId)),
    { op: "delete", type: "SavedViewPlace", key: { viewId } },
    { op: "delete", type: "SavedView", key: { id: viewId } },
  ],
});

const viewInput = z.union([f.id().schema, z.enum(["all", ...presetViewNames])]);
const moveInput = z.object({
  /** A saved view's id, or a preset. */
  view: viewInput,
  /** The view it goes after, or null to go first of those that can move. */
  after: viewInput.nullable(),
});

type MoveInput = z.infer<typeof moveInput>;

/**
 * Moves a saved or preset view after another, or first, and renumbers them all (US6-AS6; register
 * YR-94, Lab L-150: All and Overspent stay first). Named by its neighbour, as an account's move is.
 */
export const moveView = defineAction<PlanState, MoveInput>({
  name: "moveView",
  input: moveInput,
  preconditions: (state, { view, after }) => {
    const named = after === null ? [view] : [view, after];
    if (view === after || named.some((v) => v === "all" || v === "overspent"))
      return {
        code: "order.invalid",
        message: "All and Overspent stay first, and no view follows itself",
      };
    const placed = new Set(placedViews(state).map((v) => v.view));
    const missing = named.find((v) => !placed.has(v));
    return missing === undefined ? null : { code: "ref.missing", message: `no view ${missing}` };
  },
  apply: (state, { view, after }) =>
    withMoved(
      placedViews(state),
      (v) => v.view === view,
      (v) => v.view === after,
    ).flatMap((v, sortOrder): FactChange[] => {
      if (v.sortOrder === sortOrder) return [];
      return v.preset === null
        ? [{ op: "update", type: "SavedViewPlace", row: { viewId: v.view, sortOrder } }]
        : [
            {
              op: "update",
              type: "PresetViewPlace",
              row: { planId: state.plan.id, preset: v.preset, sortOrder },
            },
          ];
    }),
});
