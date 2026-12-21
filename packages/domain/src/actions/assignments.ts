import * as z from "zod";
import { money, neg, sub } from "../money/money.ts";
import { fitsStep } from "../money/precision.ts";
import { f } from "../ontology/fields.ts";
import { moneyMovementSources, type PlanState, type RowOf } from "../ontology/objects.ts";
import type { YearMonth } from "../time/time.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { openThrough } from "./plan.ts";
import { checkRef } from "./refs.ts";

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });

/** History is imported only by a migration, so it holds nothing that did not happen (owner, 2026-12-12). */
const historyOnly = migrationOnly("records past movements as history");

function checkAmount(state: PlanState, amount: number): ActionError | null {
  if (!Number.isSafeInteger(amount)) {
    return {
      code: "amount.unsafe",
      message: "the amount is not a safe integer number of milliunits",
    };
  }
  if (!fitsStep(money(amount), state.plan.currencyDecimals)) {
    return { code: "amount.precision", message: "the amount does not fit the plan's precision" };
  }
  return null;
}

/**
 * A category money can be assigned to or moved from: any category of the plan that is not
 * deleted, and not Ready to Assign's inflow or Uncategorized, which hold no assignments
 * (research R8 H1, H5, H6).
 */
export function checkAssignable(state: PlanState, categoryId: string): ActionError | null {
  const missing = checkRef(state.categories, categoryId, state.plan.id, "Category");
  if (missing) return missing;
  const category = state.categories.find((c) => c.id === categoryId);
  if (category?.deleted === true)
    return { code: "ref.missing", message: "the category is deleted" };
  if (category?.kind === "readyToAssignInflow" || category?.kind === "uncategorized") {
    return {
      code: "category.system",
      message: "Ready to Assign and Uncategorized hold no assignments",
    };
  }
  return null;
}

const assignedIn = (state: PlanState, categoryId: string, month: string) =>
  state.assignments.find((a) => a.categoryId === categoryId && a.month === month);

/** The change that sets a category's assigned amount for a month; an absent row reads 0. */
export function setAssignment(
  state: PlanState,
  categoryId: string,
  month: YearMonth,
  amount: number,
): FactChange | null {
  const prior = assignedIn(state, categoryId, month);
  const key = { planId: state.plan.id, categoryId, month };
  if ((prior?.amount ?? 0) === amount) return null;
  if (amount === 0) return { op: "delete", type: "Assignment", key };
  const row = { ...key, amount: money(amount) };
  return prior === undefined
    ? { op: "insert", type: "Assignment", row }
    : { op: "update", type: "Assignment", row };
}

export interface Movement {
  id: string;
  month: YearMonth;
  fromCategoryId: string | null;
  toCategoryId: string | null;
  amount: number;
  movedAt: string;
  source: RowOf<"MoneyMovement">["source"];
  note?: string | null | undefined;
  groupId?: string | null | undefined;
  performedBy: string | null;
  assignedAfter?: number | null | undefined;
}

export function movementRow(state: PlanState, m: Movement): FactChange {
  return {
    op: "insert",
    type: "MoneyMovement",
    row: {
      id: m.id,
      planId: state.plan.id,
      month: m.month,
      fromCategoryId: m.fromCategoryId,
      toCategoryId: m.toCategoryId,
      amount: money(m.amount),
      movedAt: m.movedAt,
      note: m.note ?? null,
      groupId: m.groupId ?? null,
      performedBy: m.performedBy,
      source: m.source,
      assignedAfter: m.assignedAfter == null ? null : money(m.assignedAfter),
    },
  };
}

/** A safe integer, or null when the exact result would leave the safe range. */
function safe(value: bigint): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

const assignInput = z.object({
  categoryId: f.id().schema,
  month: f.month().schema,
  amount: z.number(),
  /** Client-generated id of the history row, used only when one is written. */
  movementId: f.id().schema,
  movedAt: f.timestamp().schema,
});
type AssignInput = z.infer<typeof assignInput>;

/**
 * Sets a category's assigned amount for a month. The difference is recorded as a
 * `manual_assign` movement between Ready to Assign and the category (register YR-14).
 */
export const assign = defineAction<PlanState, AssignInput>({
  name: "assign",
  input: assignInput,
  preconditions: (state, input) => {
    const bad = checkAmount(state, input.amount) ?? checkAssignable(state, input.categoryId);
    if (bad) return bad;
    const prior = assignedIn(state, input.categoryId, input.month)?.amount ?? 0;
    return safe(BigInt(input.amount) - BigInt(prior)) === null
      ? {
          code: "amount.unsafe",
          message: "the change in the assigned amount is not a safe integer",
        }
      : null;
  },
  apply: (state, input) => {
    const change = setAssignment(state, input.categoryId, input.month, input.amount);
    if (change === null) return [];
    // An assignment opens its month and so the next (YR-36, Lab L-47).
    const opened = openThrough(state, input.month);
    if (isMigration(state.actor)) return [change, ...opened];
    const prior = assignedIn(state, input.categoryId, input.month)?.amount ?? money(0);
    // Safe: the preconditions checked this difference in BigInt.
    const delta = sub(money(input.amount), prior, `category ${input.categoryId}`);
    const movement = movementRow(state, {
      id: input.movementId,
      month: input.month,
      fromCategoryId: delta > 0 ? null : input.categoryId,
      toCategoryId: delta > 0 ? input.categoryId : null,
      amount: delta > 0 ? delta : neg(delta),
      movedAt: input.movedAt,
      source: "manual_assign",
      performedBy: state.actor,
    });
    return [change, movement, ...opened];
  },
});

const moveInput = z.object({
  month: f.month().schema,
  /** null is Ready to Assign. */
  fromCategoryId: f.id().schema.nullable(),
  toCategoryId: f.id().schema.nullable(),
  amount: z.number(),
  movementId: f.id().schema,
  movedAt: f.timestamp().schema,
});
type MoveInput = z.infer<typeof moveInput>;

function moved(state: PlanState, input: MoveInput) {
  const shift = (categoryId: string | null, sign: bigint) => {
    if (categoryId === null) return { categoryId, amount: null };
    const prior = assignedIn(state, categoryId, input.month)?.amount ?? 0;
    return { categoryId, amount: safe(BigInt(prior) + sign * BigInt(input.amount)) };
  };
  return [shift(input.fromCategoryId, -1n), shift(input.toCategoryId, 1n)];
}

/** Moves money between two categories, or to or from Ready to Assign (US1-AS7, YR-14). */
export const moveMoney = defineAction<PlanState, MoveInput>({
  name: "moveMoney",
  input: moveInput,
  preconditions: (state, input) => {
    const bad = checkAmount(state, input.amount);
    if (bad) return bad;
    if (input.amount <= 0) return invalid("a move needs a positive amount");
    if (input.fromCategoryId === input.toCategoryId) {
      return invalid("a move needs two different sides (an empty side is Ready to Assign)");
    }
    for (const side of [input.fromCategoryId, input.toCategoryId]) {
      const refused = side === null ? null : checkAssignable(state, side);
      if (refused) return refused;
    }
    return moved(state, input).some((s) => s.categoryId !== null && s.amount === null)
      ? {
          code: "amount.unsafe",
          message: "the move would take an assigned amount out of the safe range",
        }
      : null;
  },
  apply: (state, input) => {
    const changes = moved(state, input).flatMap(({ categoryId, amount }) =>
      categoryId === null || amount === null
        ? []
        : [setAssignment(state, categoryId, input.month, amount)],
    );
    return [
      ...changes.filter((c) => c !== null),
      movementRow(state, {
        id: input.movementId,
        month: input.month,
        fromCategoryId: input.fromCategoryId,
        toCategoryId: input.toCategoryId,
        amount: input.amount,
        movedAt: input.movedAt,
        source: "manual_movement",
        performedBy: state.actor,
      }),
      ...openThrough(state, input.month),
    ];
  },
});

const historyInput = z.object({
  movementId: f.id().schema,
  month: f.month().schema,
  fromCategoryId: f.id().schema.nullable(),
  toCategoryId: f.id().schema.nullable(),
  amount: f.positiveMoney().schema,
  movedAt: f.timestamp().schema,
  source: z.enum(moneyMovementSources),
  note: z.string().min(1).nullish(),
  groupId: f.id().schema.nullish(),
  performedBy: z.string().min(1).nullish(),
});
type HistoryInput = z.infer<typeof historyInput>;

/**
 * Records one of YNAB's own movements as history only, and only for a migration, so the
 * history holds nothing that did not happen: the migration sets assignments
 * separately, so nothing is counted twice (data-model MoneyMovement). A deleted category
 * is a valid side: its history outlives it (research R10).
 */
export const recordMoneyMovement = defineAction<PlanState, HistoryInput>({
  name: "recordMoneyMovement",
  input: historyInput,
  preconditions: (state, input) => {
    if (!isMigration(state.actor)) return historyOnly;
    if (input.groupId != null) {
      const missing = checkRef(
        state.moneyMovementGroups,
        input.groupId,
        state.plan.id,
        "MoneyMovementGroup",
      );
      if (missing) return missing;
    }
    for (const side of [input.fromCategoryId, input.toCategoryId]) {
      const missing =
        side === null ? null : checkRef(state.categories, side, state.plan.id, "Category");
      if (missing) return missing;
    }
    return null;
  },
  apply: (state, input) => [
    movementRow(state, { ...input, id: input.movementId, performedBy: input.performedBy ?? null }),
  ],
});

const groupInput = z.object({
  groupId: f.id().schema,
  month: f.month().schema,
  note: z.string().min(1).nullish(),
  createdAt: f.timestamp().schema,
  performedBy: z.string().min(1).nullish(),
});
type GroupInput = z.infer<typeof groupInput>;

/** Records the group of movements one YNAB user action made (FR-017a); migration only. */
export const recordMoneyMovementGroup = defineAction<PlanState, GroupInput>({
  name: "recordMoneyMovementGroup",
  input: groupInput,
  preconditions: (state) => (isMigration(state.actor) ? null : historyOnly),
  apply: (state, input) => [
    {
      op: "insert",
      type: "MoneyMovementGroup",
      row: {
        id: input.groupId,
        planId: state.plan.id,
        month: input.month,
        note: input.note ?? null,
        createdAt: input.createdAt,
        performedBy: input.performedBy ?? null,
      },
    },
  ],
});
