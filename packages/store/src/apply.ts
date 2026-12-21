import {
  objectTypes,
  runAction,
  type Action,
  type ActionError,
  type FactChange,
  type ObjectTypeName,
  type RecordedChange,
} from "@ynab-v2/domain";
import { and, eq, getTableColumns, max, sql, type SQL } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { keepCurrent } from "./load.ts";
import { columnName, operations, plans, tableName, tables } from "./schema.ts";

export type Database = PgliteDatabase;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What every caller sends: contracts/actions.md, "Envelope". */
export interface Envelope {
  readonly operationId: string;
  /** The plan the Action targets; null for an Action on no plan, such as createPerson. */
  readonly planId: string | null;
  /** Set by the server from the authenticated caller, never taken from a client. */
  readonly actor: string;
  readonly input: unknown;
  /** Shared by every Action of one bulk step, so they undo as one (research R9, R10). */
  readonly groupId?: string;
}

export type ApplyResult =
  | { readonly ok: true; readonly operationId: string; readonly changes: readonly RecordedChange[] }
  | { readonly ok: false; readonly operationId: string; readonly error: ActionError };

export type BatchResult =
  | { readonly ok: true; readonly results: readonly ApplyResult[] }
  | { readonly ok: false; readonly index: number; readonly error: ActionError };

/**
 * Loads what an Action needs. It gets the whole envelope: the state carries who acts
 * (PlanState.actor), which the server sets and the client never supplies.
 */
export type StateLoader<S> = (tx: Transaction, envelope: Envelope) => Promise<S>;

class Refused extends Error {
  readonly index: number;
  readonly error: ActionError;
  constructor(index: number, error: ActionError) {
    super(error.message);
    this.index = index;
    this.error = error;
  }
}

function column(table: PgTable, name: string): AnyPgColumn {
  const found = getTableColumns(table)[name];
  if (found === undefined) throw new Error(`no column ${name}`);
  return found;
}

function keyCondition(type: ObjectTypeName, values: Readonly<Record<string, unknown>>): SQL {
  const parts = objectTypes[type].key.map((field) =>
    eq(column(tables[type], field), values[field]),
  );
  const condition = and(...parts);
  if (condition === undefined) throw new Error(`${type} has no key`);
  return condition;
}

async function applyChange(tx: Transaction, change: FactChange): Promise<RecordedChange> {
  const table = tables[change.type];
  if (change.op === "insert") {
    await tx.insert(table).values(change.row);
    return change;
  }
  const keyValues = change.op === "update" ? change.row : change.key;
  const where = keyCondition(change.type, keyValues);
  const [prior] = (await tx.select().from(table).where(where)) as Record<string, unknown>[];
  if (prior === undefined) throw new Error(`${change.op} of a missing ${change.type}`);
  if (change.op === "update") await tx.update(table).set(change.row).where(where);
  else await tx.delete(table).where(where);
  return { ...change, prior };
}

/**
 * An insert that hits a primary key: the client chose an id that exists, in this plan or in
 * another. Both get the same refusal, so it says nothing about which (register YA-15).
 */
function isTakenId(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== "object" || cause === null) return false;
  const { code, constraint } = cause as { code?: unknown; constraint?: unknown };
  return code === "23505" && typeof constraint === "string" && constraint.endsWith("_pkey");
}

/**
 * addMember naming a person who does not exist. A person is not part of a plan's state, so
 * this foreign key is the check, refused as `ref.missing` and saying no more (register
 * YA-15). Every other foreign-key failure means an Action skipped a precondition: it throws.
 */
function isUnknownPerson(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== "object" || cause === null) return false;
  const { code, constraint } = cause as { code?: unknown; constraint?: unknown };
  return (
    code === "23503" && constraint === `${tableName("PlanMember")}_${columnName("personId")}_fkey`
  );
}

/** JSON with sorted keys, so two inputs compare equal whatever order their keys came in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** The plan's next Operation number: read under the plan's lock, so no two writes share one. */
async function nextSequence(tx: Transaction, planId: string): Promise<number> {
  const [row] = await tx
    .select({ last: max(column(operations, "sequence")) })
    .from(operations)
    .where(eq(column(operations, "planId"), planId));
  return Number(row?.last ?? 0) + 1;
}

async function applyOne<S, I>(
  tx: Transaction,
  action: Action<S, I>,
  load: StateLoader<S>,
  envelope: Envelope,
  index: number,
): Promise<ApplyResult> {
  // The plan row lock makes every other write to this plan wait (FR-021a). A plan being
  // created has no row yet, and nothing else can write to it.
  if (envelope.planId !== null) {
    const planId = column(plans, "id");
    await tx.execute(
      sql`select ${planId} from ${plans} where ${planId} = ${envelope.planId} for update`,
    );
  }
  const [earlier] = (await tx
    .select({
      planId: column(operations, "planId"),
      action: column(operations, "action"),
      actor: column(operations, "actor"),
      input: column(operations, "input"),
      changes: column(operations, "changes"),
      groupId: column(operations, "groupId"),
    })
    .from(operations)
    .where(eq(column(operations, "id"), envelope.operationId))) as {
    planId: string | null;
    action: string;
    actor: string;
    input: unknown;
    changes: RecordedChange[];
    groupId: string | null;
  }[];
  if (earlier !== undefined) {
    const same =
      earlier.planId === envelope.planId &&
      earlier.action === action.name &&
      earlier.actor === envelope.actor &&
      canonical(earlier.input) === canonical(envelope.input) &&
      earlier.groupId === (envelope.groupId ?? null);
    // Another request under a used id is refused, never answered with the first one's
    // changes, which may belong to another plan (review F2, 2026-12-12).
    if (!same) {
      throw new Refused(index, {
        code: "operation.reused",
        message: "this operation id was used for another request",
      });
    }
    // Idempotent replay (FR-020): the first result, nothing applied again.
    return { ok: true, operationId: envelope.operationId, changes: earlier.changes };
  }
  const state = await load(tx, envelope);
  const result = runAction(action, state, envelope.input);
  if (!result.ok) throw new Refused(index, result.error);
  const applied: RecordedChange[] = [];
  for (const change of result.changes) {
    try {
      applied.push(await applyChange(tx, change));
    } catch (error) {
      if (change.op === "insert" && isTakenId(error)) {
        throw new Refused(index, { code: "id.taken", message: "id taken" });
      }
      if (change.op === "insert" && isUnknownPerson(error)) {
        throw new Refused(index, { code: "ref.missing", message: "reference not found" });
      }
      throw error;
    }
  }
  keepCurrent(tx, envelope.planId, result.changes);
  await tx.insert(operations).values({
    sequence: envelope.planId === null ? null : await nextSequence(tx, envelope.planId),
    undoes: result.undoes ?? null,
    id: envelope.operationId,
    planId: envelope.planId,
    action: action.name,
    actor: envelope.actor,
    input: envelope.input,
    changes: applied,
    appliedAt: new Date().toISOString(),
    groupId: envelope.groupId ?? null,
  });
  return { ok: true, operationId: envelope.operationId, changes: applied };
}

/** Applies one Action in one transaction: all of it, or nothing (FR-019 to FR-021). */
export async function applyAction<S, I>(
  db: Database,
  action: Action<S, I>,
  load: StateLoader<S>,
  envelope: Envelope,
): Promise<ApplyResult> {
  const result = await applyBatch(db, [batchItem(action, load, envelope)]);
  if (result.ok) {
    const [only] = result.results;
    if (only === undefined) throw new Error("a batch of one returned no result");
    return only;
  }
  return { ok: false, operationId: envelope.operationId, error: result.error };
}

/**
 * One Action of a batch with the loader of the state it runs on: a batch may mix Actions,
 * such as a migration's createPlan, which runs on no state, and the PlanState Actions after it.
 */
export type BatchItem = (tx: Transaction, index: number) => Promise<ApplyResult>;

export const batchItem =
  <S, I>(action: Action<S, I>, load: StateLoader<S>, envelope: Envelope): BatchItem =>
  (tx, index) =>
    applyOne(tx, action, load, envelope, index);

/**
 * Applies a batch in one transaction, each Action seeing the ones before it; one refusal
 * undoes the whole batch (FR-024).
 */
export async function applyBatch(db: Database, items: readonly BatchItem[]): Promise<BatchResult> {
  try {
    const results = await db.transaction(async (tx) => {
      const applied: ApplyResult[] = [];
      for (const [index, item] of items.entries()) applied.push(await item(tx, index));
      return applied;
    });
    return { ok: true, results };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, index: error.index, error: error.error };
    throw error;
  }
}
