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
import { addMonths, monthOf, type YearMonth } from "../time/time.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { applyChanges } from "./apply-changes.ts";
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

/** One assignment change an auto-assign records as a movement. */
interface Move {
  readonly categoryId: string;
  readonly month: YearMonth;
  readonly delta: Money;
  readonly id: string;
  readonly source: Source;
}

/**
 * One group of movements for a set of assignment changes (FR-015), headed by `month`; a Plan
 * Reset's moves span several months, each recorded in its own.
 */
function groupChanges(
  state: PlanState,
  month: YearMonth,
  groupId: string,
  createdAt: string,
  moves: readonly Move[],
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
  // One category's assigned amount in one month, after the moves so far.
  const assigned = new Map<string, { categoryId: string; month: YearMonth; amount: Money }>();
  const cell = (move: Move) => `${move.categoryId} ${move.month}`;
  for (const move of moves) {
    const prior =
      assigned.get(cell(move))?.amount ??
      state.assignments.find((x) => x.categoryId === move.categoryId && x.month === move.month)
        ?.amount ??
      ZERO;
    assigned.set(cell(move), {
      categoryId: move.categoryId,
      month: move.month,
      amount: add(prior, move.delta, `category ${move.categoryId}`),
    });
  }
  for (const { categoryId, month: at, amount } of assigned.values()) {
    const change = setAssignment(state, categoryId, at, amount);
    if (change !== null) changes.push(change);
  }
  for (const move of moves) {
    changes.push(
      movementRow(state, {
        id: move.id,
        month: move.month,
        fromCategoryId: move.delta > 0 ? null : move.categoryId,
        toCategoryId: move.delta > 0 ? move.categoryId : null,
        amount: move.delta > 0 ? move.delta : neg(move.delta),
        movedAt: createdAt,
        source: move.source,
        groupId,
        performedBy: state.actor,
        assignedAfter: assigned.get(cell(move))?.amount ?? null,
      }),
    );
  }
  const furthest = moves.reduce((last, m) => (m.month > last ? m.month : last), month);
  return [...changes, ...openThrough(state, furthest)];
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
        month: input.month,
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

/** The auto-assign group a step's changes recorded, if they recorded one: what undoAutoAssign takes back. */
export function autoAssignGroupOf(state: PlanState, changes: readonly FactChange[]): string | null {
  for (const c of changes) {
    if (c.op !== "insert" || c.type !== "MoneyMovementGroup") continue;
    const group = movementsOf(state, c.row.id);
    if (group.length > 0 && group.every((m) => autoAssignSources.has(m.source))) return c.row.id;
  }
  return null;
}

/** The category an auto-assign movement moved money to or from; Ready to Assign is the other side. */
function categoryOf(m: RowOf<"MoneyMovement">): string {
  const categoryId = m.toCategoryId ?? m.fromCategoryId;
  if (categoryId === null) throw new Error("an auto-assign movement names a category");
  return categoryId;
}

/** A movement's effect on its category's assigned amount. */
const deltaOf = (m: RowOf<"MoneyMovement">): Money =>
  m.toCategoryId === null ? neg(m.amount) : m.amount;

/**
 * Undoes an applied auto-assign (US3-AS5, FR-015): the opposite of each of its movements, as
 * one new group, unless a category it assigned no longer holds what it left
 * (`autoAssign.changed`) or was deleted since. A second undo finds the amounts changed.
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
    for (const m of group) {
      // A migrated auto-assign recorded none: YNAB's own undo never syncs (research R7).
      if (m.assignedAfter === null) return invalid("the auto-assign records no amounts it left");
      const categoryId = categoryOf(m);
      const refused = checkAssignable(state, categoryId);
      if (refused) return refused;
      // Changed since, whatever the order of ids or clocks: the category no longer holds what
      // the auto-assign left. One that changed and came back is undone as if it had not.
      const now = state.assignments.find((x) => x.categoryId === categoryId && x.month === m.month);
      if ((now?.amount ?? ZERO) !== m.assignedAfter) {
        return { code: "autoAssign.changed", message: "a category it assigned has changed since" };
      }
    }
    return null;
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
      group.map((m, index) => ({
        categoryId: categoryOf(m),
        month: m.month,
        delta: neg(deltaOf(m)),
        id: idAt(input.movementIds, index),
        source: m.source,
      })),
    );
  },
});

const resetInput = z.object({
  /** Client-generated ids: the group, and one movement per category and month the reset changes. */
  groupId: f.id().schema,
  movementIds: z.array(f.id().schema),
  createdAt: f.timestamp().schema,
});
type ResetInput = z.infer<typeof resetInput>;

/**
 * A Plan Reset's moves, as YNAB's web steps make them ([FRESH], research R11): "Reset Assigned
 * Amounts" in each future month from the furthest back, then "Reset Available Amounts" in this
 * month, which sends back what is left, carry-over included, and covers overspending (client
 * `SetAvailableAmountToZero`, `wrapper.pretty.js:188929`; the article: Ready to Assign then holds
 * the cash). Covering credit overspending funds a card's payment category; the article's second
 * "Reset Available Amounts" sends that back. Card payment categories otherwise keep their money,
 * as [FRESH] states for iOS. Hidden categories keep theirs, as the month-wide resets skip them.
 */
function resetMoves(state: PlanState): Omit<Move, "id">[] {
  const now = monthOf(state.today);
  const cards = new Set(
    state.categories.filter((c) => c.kind === "creditCardPayment").map((c) => c.id),
  );
  const proposed = (month: YearMonth, option: AutoAssignOption) =>
    autoAssignProposal(state, state.today, month, option, { kind: "month" })
      .changes.filter((change) => !cards.has(change.categoryId))
      .map((change) => ({
        categoryId: change.categoryId,
        month,
        delta: change.delta,
        source: sourceOf[option],
      }));
  const moves: Omit<Move, "id">[] = [];
  for (let m = state.plan.lastMonth; m > now; m = addMonths(m, -1)) {
    moves.push(...proposed(m, "resetAssigned"));
  }
  const thisMonth = proposed(now, "resetAvailable");
  moves.push(...thisMonth);
  // What the first pass put in each card's payment category, from the figures it leaves.
  const available = (s: PlanState) =>
    monthFigures(s, s.today).months.find((m) => m.month === now)?.categories;
  const before = available(state);
  const covered = applyChanges(
    state,
    groupChanges(
      state,
      now,
      "reset",
      "",
      thisMonth.map((move, index) => ({ ...move, id: String(index) })),
    ),
  );
  const after = available(covered);
  for (const id of cards) {
    const rise = sub(
      after?.get(id)?.available ?? ZERO,
      before?.get(id)?.available ?? ZERO,
      "card payment",
    );
    if (rise > 0) {
      moves.push({ categoryId: id, month: now, delta: neg(rise), source: sourceOf.resetAvailable });
    }
  }
  return moves;
}

/**
 * Plan Reset (US7-AS4, FR-020): every future month's assignments and this month's available back
 * to Ready to Assign, as one group that undo takes back whole. Cites
 * https://support.ynab.com/en_us/plan-resets-and-fresh-starts-HkXYR_c0q and register YR-76.
 */
export const planReset = defineAction<PlanState, ResetInput>({
  name: "planReset",
  input: resetInput,
  preconditions: (state, input) => {
    const moves = resetMoves(state);
    if (moves.length === 0) {
      return { code: "autoAssign.empty", message: "the plan has nothing to reset" };
    }
    return input.movementIds.length < moves.length
      ? invalid(`${String(moves.length)} movement ids are needed`)
      : null;
  },
  apply: (state, input) =>
    groupChanges(
      state,
      monthOf(state.today),
      input.groupId,
      input.createdAt,
      resetMoves(state).map((move, index) => ({ ...move, id: idAt(input.movementIds, index) })),
    ),
});
