import * as z from "zod";
import {
  autoAssignOffers,
  autoAssignOptions,
  autoAssignProposal,
  type AutoAssignOption,
} from "../engine/autoAssign.ts";
import { add, neg, sub, ZERO, type Money } from "../money/money.ts";
import { f } from "../ontology/fields.ts";
import type { PlanState, RowOf } from "../ontology/objects.ts";
import type { YearMonth } from "../time/time.ts";
import { checkAssignable, movementRow, setAssignment } from "./assignments.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { openThrough } from "./plan.ts";
import { checkRef } from "./refs.ts";

type Source = RowOf<"MoneyMovement">["source"];

/**
 * The source each option writes (research R7, kept ours): YNAB's client swaps two of them,
 * and its public API exposes none, so each is named for its option.
 */
const sourceOf: Record<AutoAssignOption, Source> = {
  underfunded: "auto_assign_underfunded",
  assignedLastMonth: "auto_assign_assigned_last_month",
  spentLastMonth: "auto_assign_spent_last_month",
  averageAssigned: "auto_assign_average_assigned",
  averageSpent: "auto_assign_average_spent",
  paidLastMonth: "auto_assign_paid_last_month",
  averagePaid: "auto_assign_average_paid",
  reduceOverfunding: "auto_assign_remove_surplus",
  resetAvailable: "auto_assign_set_to_zero",
  resetAssigned: "auto_assign_reset",
};
const autoAssignSources = new Set<Source>(Object.values(sourceOf));

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });

/** The client's id for the index-th movement; the preconditions checked there are enough. */
function idAt(ids: readonly string[], index: number): string {
  const id = ids[index];
  if (id === undefined) throw new Error("checked by the preconditions");
  return id;
}

const applyInput = z.object({
  month: f.month().schema,
  option: z.enum(autoAssignOptions),
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("month") }),
    z.object({ kind: z.literal("group"), groupId: f.id().schema }),
    z.object({ kind: z.literal("categories"), categoryIds: z.array(f.id().schema).min(1) }),
  ]),
  /** Client-generated ids: the group, and one movement per category the proposal changes. */
  groupId: f.id().schema,
  movementIds: z.array(f.id().schema),
  createdAt: f.timestamp().schema,
});
type ApplyInput = z.infer<typeof applyInput>;

const proposalOf = (state: PlanState, input: ApplyInput) =>
  autoAssignProposal(state, state.today, input.month, input.option, input.scope);

function checkScope(state: PlanState, scope: ApplyInput["scope"]): ActionError | null {
  if (scope.kind === "group") {
    const missing = checkRef(state.categoryGroups, scope.groupId, state.plan.id, "CategoryGroup");
    if (missing) return missing;
    const group = state.categoryGroups.find((g) => g.id === scope.groupId);
    return group?.deleted === true
      ? { code: "ref.missing", message: "the group is deleted" }
      : null;
  }
  if (scope.kind === "categories") {
    for (const id of scope.categoryIds) {
      const refused = checkAssignable(state, id);
      if (refused) return refused;
    }
  }
  return null;
}

/** One group of movements for a set of assignment changes in a month (FR-015). */
function groupChanges(
  state: PlanState,
  month: YearMonth,
  groupId: string,
  createdAt: string,
  moves: readonly { categoryId: string; delta: Money; id: string; source: Source }[],
): FactChange[] {
  const changes: FactChange[] = [
    {
      op: "insert",
      type: "MoneyMovementGroup",
      row: {
        id: groupId,
        planId: state.plan.id,
        month,
        note: null,
        createdAt,
        performedBy: state.actor,
      },
    },
  ];
  const assigned = new Map<string, Money>();
  for (const move of moves) {
    const prior =
      assigned.get(move.categoryId) ??
      state.assignments.find((x) => x.categoryId === move.categoryId && x.month === month)
        ?.amount ??
      ZERO;
    assigned.set(move.categoryId, add(prior, move.delta, `category ${move.categoryId}`));
  }
  for (const [categoryId, amount] of assigned) {
    const change = setAssignment(state, categoryId, month, amount);
    if (change !== null) changes.push(change);
  }
  for (const move of moves) {
    changes.push(
      movementRow(state, {
        id: move.id,
        month,
        fromCategoryId: move.delta > 0 ? null : move.categoryId,
        toCategoryId: move.delta > 0 ? move.categoryId : null,
        amount: move.delta > 0 ? move.delta : neg(move.delta),
        movedAt: createdAt,
        source: move.source,
        groupId,
        performedBy: state.actor,
      }),
    );
  }
  return [...changes, ...openThrough(state, month)];
}

/**
 * Applies an auto-assign option's proposal (FR-013 to FR-015, research R7): its assignments,
 * recorded as one MoneyMovementGroup whose movements carry the option's source. YNAB's client
 * makes a group only for two or more changes; ours always does, so undo has one step to name.
 */
export const applyAutoAssign = defineAction<PlanState, ApplyInput>({
  name: "applyAutoAssign",
  input: applyInput,
  preconditions: (state, input) => {
    const refused = checkScope(state, input.scope);
    if (refused) return refused;
    if (!autoAssignOffers(state, input.scope).includes(input.option)) {
      return invalid(`${input.option} is not offered for this scope`);
    }
    const { changes } = proposalOf(state, input);
    if (changes.length === 0) {
      return { code: "autoAssign.empty", message: "the auto-assign would change nothing" };
    }
    return input.movementIds.length < changes.length
      ? invalid(`${String(changes.length)} movement ids are needed`)
      : null;
  },
  apply: (state, input) =>
    groupChanges(
      state,
      input.month,
      input.groupId,
      input.createdAt,
      proposalOf(state, input).changes.map((change, index) => ({
        categoryId: change.categoryId,
        delta: change.delta,
        id: idAt(input.movementIds, index),
        source: sourceOf[input.option],
      })),
    ),
});

const undoInput = z.object({
  /** The group an applied auto-assign recorded. */
  groupId: f.id().schema,
  newGroupId: f.id().schema,
  /** One per movement of the undone group. */
  movementIds: z.array(f.id().schema),
  createdAt: f.timestamp().schema,
});
type UndoInput = z.infer<typeof undoInput>;

const movementsOf = (state: PlanState, groupId: string) =>
  state.moneyMovements.filter((m) => m.groupId === groupId);

/** A movement's effect on a category's assigned amount. */
const deltaFor = (m: RowOf<"MoneyMovement">, categoryId: string): Money =>
  m.toCategoryId === categoryId ? m.amount : m.fromCategoryId === categoryId ? neg(m.amount) : ZERO;

/**
 * Whether a category the group assigned to has moved since: a movement in its month on one of
 * them, entered after the group's. Ids carry entry order (decision 0005), so a later id is a
 * later change; an undo is itself such a change, so a second undo is refused too.
 */
function changedSince(state: PlanState, group: readonly RowOf<"MoneyMovement">[]): boolean {
  const ids = new Set(group.map((m) => m.id));
  const last =
    group
      .map((m) => m.id.toLowerCase())
      .sort()
      .at(-1) ?? "";
  const touched = new Set(group.flatMap((m) => [m.fromCategoryId, m.toCategoryId]));
  touched.delete(null);
  const month = group[0]?.month;
  return state.moneyMovements.some(
    (m) =>
      !ids.has(m.id) &&
      m.month === month &&
      m.id.toLowerCase() > last &&
      (touched.has(m.fromCategoryId) || touched.has(m.toCategoryId)),
  );
}

/**
 * Undoes an applied auto-assign (US3-AS5, FR-015): the opposite of each of its movements, as
 * one new group, unless a category it assigned has changed since (`autoAssign.changed`).
 */
export const undoAutoAssign = defineAction<PlanState, UndoInput>({
  name: "undoAutoAssign",
  input: undoInput,
  preconditions: (state, input) => {
    const missing = checkRef(
      state.moneyMovementGroups,
      input.groupId,
      state.plan.id,
      "MoneyMovementGroup",
    );
    if (missing) return missing;
    const group = movementsOf(state, input.groupId);
    if (group.length === 0 || group.some((m) => !autoAssignSources.has(m.source))) {
      return invalid("the group is not an auto-assign");
    }
    if (input.movementIds.length < group.length) {
      return invalid(`${String(group.length)} movement ids are needed`);
    }
    return changedSince(state, group)
      ? { code: "autoAssign.changed", message: "a category it assigned has changed since" }
      : null;
  },
  apply: (state, input) => {
    const group = movementsOf(state, input.groupId);
    const header = state.moneyMovementGroups.find((g) => g.id === input.groupId);
    if (header === undefined) throw new Error("checked by the preconditions");
    return groupChanges(
      state,
      header.month,
      input.newGroupId,
      input.createdAt,
      group.map((m, index) => {
        // An auto-assign movement has Ready to Assign on one side and a category on the other.
        const categoryId = m.toCategoryId ?? m.fromCategoryId;
        if (categoryId === null) throw new Error("an auto-assign movement names a category");
        return {
          categoryId,
          delta: sub(ZERO, deltaFor(m, categoryId)),
          id: idAt(input.movementIds, index),
          source: m.source,
        };
      }),
    );
  },
});
