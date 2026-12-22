import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { objectTypes, type ObjectTypeName, type PlanState } from "../ontology/objects.ts";
import { isMigration } from "./actor.ts";
import { applyChanges, rowAt, rowIndex, rowsOf } from "./apply-changes.ts";
import { autoAssignGroupOf, undoAutoAssign } from "./auto-assign.ts";
import { defineAction, runAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";

/** A fact change as the store applied it, with the prior row of anything updated or deleted. */
export type RecordedChange = FactChange & { readonly prior?: Readonly<Record<string, unknown>> };

/**
 * An Operation as the store recorded it (data-model Operation). The store hands each prior row
 * back through its type's schema, as it reads any row, so a prior is a row of its type.
 */
export interface RecordedOperation {
  readonly id: string;
  readonly action: string;
  readonly actor: string;
  readonly groupId: string | null;
  readonly undoes: string | null;
  readonly changes: readonly RecordedChange[];
}

/**
 * What undo and redo see: the plan, and, in the order applied, the operations the store found
 * for the target: those it names (an operation or a group), those that reversed them, and those
 * that reversed these.
 */
export interface UndoState extends PlanState {
  readonly history: readonly RecordedOperation[];
}

const undoInput = z.object({
  /** The operation, or the group of a bulk step, to reverse. */
  target: f.id().schema,
  /** Ids for what a reversal records anew: an auto-assign's undo, its group then its movements. */
  newIds: z.array(f.id().schema).default([]),
  at: f.timestamp().schema,
});
type UndoInput = z.infer<typeof undoInput>;

/**
 * Steps no undo reverses (FR-018, contracts/actions.md): who may see the plan, deleting, restoring
 * or handing it over (feature 004, FR-013), a Fresh Start, and anything a migration wrote, which re-running the migration settles.
 */
const notUndoable = new Set([
  "createPerson",
  "createPlan",
  "addMember",
  "removeMember",
  "deletePlan",
  "restorePlan",
  "transferPlanOwnership",
  "freshStart",
]);
const reversals = new Set(["undoOperation", "redoOperation"]);

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });
const changed: ActionError = {
  code: "undo.changed",
  message: "a later step changed what this one did",
};

/** Whether a later operation reversed this one and was not itself reversed. */
function reversed(history: readonly RecordedOperation[], id: string): boolean {
  return history.some((o) => o.undoes === id && !reversed(history, o.id));
}

type Row = Readonly<Record<string, unknown>>;
const keyOf = (type: ObjectTypeName, row: Row): Row =>
  Object.fromEntries(objectTypes[type].key.map((field) => [field, row[field]]));
const changeKey = (c: FactChange): Row => (c.op === "delete" ? c.key : c.row);

/** JSON with sorted keys, so two rows compare equal whatever the order of their fields. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** Each row the operations touched, as they left it (null: deleted), keyed by type and key. */
function leftBehind(ops: readonly RecordedOperation[]) {
  const rows = new Map<string, { type: ObjectTypeName; key: Row; row: Row | null }>();
  for (const op of ops) {
    for (const c of op.changes) {
      const key = keyOf(c.type, changeKey(c));
      const id = `${c.type}:${canonical(key)}`;
      const before = rows.get(id)?.row ?? c.prior ?? null;
      const row = c.op === "delete" ? null : c.op === "insert" ? c.row : { ...before, ...c.row };
      rows.set(id, { type: c.type, key, row });
    }
  }
  return rows;
}

/** The change that takes back one recorded change. */
function inverseOf(c: RecordedChange): FactChange {
  const key = keyOf(c.type, changeKey(c));
  if (c.op === "insert") return { op: "delete", type: c.type, key };
  if (c.prior === undefined) throw new Error(`a recorded ${c.op} keeps its prior row`);
  const prior = c.prior;
  if (c.op === "update") {
    const fields = Object.keys(c.row).map((field): [string, unknown] => [field, prior[field]]);
    return { op: "update", type: c.type, row: { ...Object.fromEntries(fields), ...key } };
  }
  // A row put back whole, as the store read it back through its type's schema (RecordedOperation).
  return { op: "insert", type: c.type, row: prior } as FactChange;
}

/**
 * Whether every ref of a written row still finds its row, and no ref written points at a deleted
 * one: `before` and `after` are the plan either side of the inverse.
 */
function refsHold(before: PlanState, after: PlanState, inverse: readonly FactChange[]): boolean {
  const types = Object.keys(objectTypes) as ObjectTypeName[];
  const atBefore = rowIndex(before);
  const atAfter = rowIndex(after);
  // The ids each type's rows point at through refs to `target`, gathered once per target.
  const pointedAt = new Map<string, Set<unknown>>();
  const pointedAtOf = (target: string): Set<unknown> => {
    let ids = pointedAt.get(target);
    if (ids === undefined) {
      ids = new Set();
      for (const type of types) {
        const fields = Object.entries(objectTypes[type].fields)
          .filter(([, spec]) => (spec as { ref?: string }).ref === target)
          .map(([field]) => field);
        if (fields.length === 0) continue;
        for (const r of rowsOf(after, type)) for (const field of fields) ids.add(r[field]);
      }
      pointedAt.set(target, ids);
    }
    return ids;
  };
  for (const c of inverse) {
    if (c.op === "delete") {
      if (!("id" in c.key)) continue;
      if (pointedAtOf(c.type).has(c.key["id"])) return false;
      continue;
    }
    const row = atAfter(c.type, c.row);
    if (row === undefined) continue;
    for (const [field, spec] of Object.entries(objectTypes[c.type].fields)) {
      const target = (spec as { ref?: string }).ref;
      const value = row[field];
      if (target === undefined || target === "Person" || value === null || value === undefined) {
        continue;
      }
      const referenced = atAfter(target as ObjectTypeName, { id: value });
      if (referenced === undefined) return false;
      // A deleted group or category stays as a tombstone, which no row may point to anew, as the
      // write path refuses (transactions.ts, categories.ts): a row put back, a ref changed back,
      // or a deleted category brought back. A row that only keeps its ref may, as deleteCategory
      // leaves schedules and targets; so may the movement history, which deleteCategory writes
      // for the category it deletes.
      const prior = atBefore(c.type, c.row);
      const revived = prior?.["deleted"] === true && row["deleted"] !== true;
      const anew = prior?.[field] !== value || revived;
      if (anew && c.type !== "MoneyMovement" && referenced["deleted"] === true) return false;
    }
  }
  return true;
}

/** Whether each written row keeps its type's unique rules. */
function uniqueHolds(after: PlanState, inverse: readonly FactChange[]): boolean {
  for (const c of inverse) {
    if (c.op === "delete") continue;
    const row = rowAt(after, c.type, c.row);
    if (row === undefined) continue;
    const applies = (r: Row, when: Readonly<Partial<Record<string, readonly unknown[]>>> = {}) =>
      Object.entries(when).every(([field, values]) => values?.includes(r[field]) ?? true);
    for (const rule of objectTypes[c.type].unique as readonly {
      fields: readonly string[];
      when?: Readonly<Partial<Record<string, readonly unknown[]>>>;
    }[]) {
      if (!applies(row, rule.when) || rule.fields.some((field) => row[field] == null)) continue;
      const same = rowsOf(after, c.type).filter(
        (r) => applies(r, rule.when) && rule.fields.every((field) => r[field] === row[field]),
      );
      if (same.length > 1) return false;
    }
  }
  return true;
}

/** Whether no closed account is starred (feature 004, FR-015): closing took the star with it. */
function starsHold(after: PlanState): boolean {
  const closed = new Set(after.accounts.filter((a) => a.closed).map((a) => a.id));
  return after.accountPlaces.every((p) => p.starOrder === null || !closed.has(p.accountId));
}

/** Whether no view holds a deleted category (feature 004, US6-AS7): deleting took it from them. */
function viewsHold(after: PlanState): boolean {
  const deleted = new Set(after.categories.filter((c) => c.deleted).map((c) => c.id));
  return after.savedViewCategories.every((c) => !deleted.has(c.categoryId));
}

type Reversal = { readonly changes: readonly FactChange[] } | ActionError;

/**
 * Takes back the given operations (research R10). An auto-assign goes back through
 * undoAutoAssign, which records its own movements (YR-60); anything else through the inverse of
 * each change, last first, once every row they touched is still as they left it and the result
 * keeps every reference and unique rule, stars no closed account and leaves no deleted category in a
 * view (US6-AS3, constitution V).
 */
function reverse(state: UndoState, ops: readonly RecordedOperation[], input: UndoInput): Reversal {
  const group =
    ops.length === 1 && ops[0] !== undefined ? autoAssignGroupOf(state, ops[0].changes) : null;
  if (group !== null) {
    const [newGroupId, ...movementIds] = input.newIds;
    if (newGroupId === undefined)
      return invalid("an auto-assign's undo needs ids for its movements");
    const result = runAction(undoAutoAssign, state, {
      groupId: group,
      newGroupId,
      movementIds,
      createdAt: input.at,
    });
    if (!result.ok) return result.error.code === "autoAssign.changed" ? changed : result.error;
    return { changes: result.changes };
  }
  const atNow = rowIndex(state);
  for (const { type, key, row } of leftBehind(ops).values()) {
    const now = atNow(type, key);
    if (row === null ? now !== undefined : now === undefined || canonical(now) !== canonical(row)) {
      return changed;
    }
  }
  const inverse = [...ops].reverse().flatMap((op) => [...op.changes].reverse().map(inverseOf));
  const after = applyChanges(state, inverse);
  return refsHold(state, after, inverse) &&
    uniqueHolds(after, inverse) &&
    starsHold(after) &&
    viewsHold(after)
    ? { changes: inverse }
    : changed;
}

/**
 * A member undoes and redoes the steps they took, not another member's (US6: "the last steps they
 * took"; clarification 2026-12-20; [UNDO]).
 */
const notOwn: ActionError = { code: "undo.notOwn", message: "another member took this step" };

function planUndo(state: UndoState, input: UndoInput): Reversal {
  const ops = state.history.filter((o) => o.id === input.target || o.groupId === input.target);
  if (ops.length === 0) return { code: "ref.missing", message: `no Operation ${input.target}` };
  const named = ops.find((o) => o.id === input.target);
  if (named?.groupId != null) return invalid(`undo its group, ${named.groupId}`);
  if (ops.some((o) => reversals.has(o.action))) return invalid("an undo is taken back by redo");
  if (ops.some((o) => notUndoable.has(o.action) || isMigration(o.actor))) {
    return { code: "undo.unsupported", message: "this step is not undone" };
  }
  if (ops.some((o) => o.actor !== state.actor)) return notOwn;
  if (reversed(state.history, input.target))
    return { code: "undo.done", message: "undone already" };
  return reverse(state, ops, input);
}

function planRedo(state: UndoState, input: UndoInput): Reversal {
  const undo = state.history.find((o) => o.id === input.target);
  if (undo === undefined) return { code: "ref.missing", message: `no Operation ${input.target}` };
  if (undo.action !== "undoOperation") return invalid("only an undo is redone");
  if (undo.actor !== state.actor) return notOwn;
  if (reversed(state.history, undo.id)) return { code: "undo.done", message: "redone already" };
  return reverse(state, [undo], input);
}

const asAction = (plan: (state: UndoState, input: UndoInput) => Reversal) => ({
  preconditions: (state: UndoState, input: UndoInput) => {
    const planned = plan(state, input);
    return "code" in planned ? planned : null;
  },
  apply: (state: UndoState, input: UndoInput) => {
    const planned = plan(state, input);
    if ("code" in planned) throw new Error(planned.message);
    return planned.changes;
  },
  undoes: (input: UndoInput) => input.target,
});

/**
 * Undoes a step a member took, an operation or a bulk step's group, as one step (US6, FR-018,
 * research R10; YNAB's undo, https://support.ynab.com/en_us/how-to-fix-mistakes-with-undo-and-redo-HJzO5CfA9;
 * register YR-85; a manual assignment's movement deleted, not offset, YR-72): recorded as an Operation
 * that names what it undoes.
 */
export const undoOperation = defineAction<UndoState, UndoInput>({
  name: "undoOperation",
  input: undoInput,
  ...asAction(planUndo),
});

/** Redoes an undone step: the undo taken back under the same checks (US6-AS1, R10). */
export const redoOperation = defineAction<UndoState, UndoInput>({
  name: "redoOperation",
  input: undoInput,
  ...asAction(planRedo),
});
