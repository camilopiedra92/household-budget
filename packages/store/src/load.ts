import {
  applyChanges,
  f,
  objectTypes,
  type FactChange,
  type PlanContents,
  schemaOf,
  type ObjectTypeName,
  isoDate,
  type PlanFacts,
  type PlanState,
  type RecordedChange,
  type RecordedOperation,
  type RowOf,
  type UndoState,
} from "@ynab-v2/domain";
import { asc, eq, getTableColumns, inArray, or } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database, Envelope, StateLoader, Transaction } from "./apply.ts";
import { operations, tables } from "./schema.ts";

function column(table: PgTable, name: string): AnyPgColumn {
  const found = getTableColumns(table)[name];
  if (found === undefined) throw new Error(`no column ${name}`);
  return found;
}

/** Postgres returns `2026-12-12 11:06:32+00`; the ontology stores ISO 8601. */
function normaliseTimestamps(
  type: ObjectTypeName,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...row };
  for (const [field, spec] of Object.entries(objectTypes[type].fields)) {
    const value = out[field];
    if (spec.column === "timestamp" && typeof value === "string") {
      out[field] = new Date(value).toISOString();
    }
  }
  return out;
}

/** Every stored row passes back through its ontology schema, so a bad row fails loudly. */
function parseRows<N extends ObjectTypeName>(
  type: N,
  rows: readonly Record<string, unknown>[],
): RowOf<N>[] {
  const schema = schemaOf(type);
  return rows.map((row) => schema.parse(normaliseTimestamps(type, row)) as RowOf<N>);
}

async function rowsOf(db: Database | Transaction, type: ObjectTypeName, planId: string) {
  const table = tables[type];
  return (await db
    .select()
    .from(table)
    .where(eq(column(table, "planId"), planId))) as Record<string, unknown>[];
}

/** Reading a plan its owner deleted, which only restorePlan may touch (feature 004, FR-011; R8). */
export class PlanDeleted extends Error {
  override readonly name = "PlanDeleted";
  constructor(planId: string) {
    super(`plan ${planId} was deleted by its owner, who can restore it`);
  }
}

async function deletionOf(db: Database | Transaction, planId: string) {
  return parseRows("PlanDeletion", await rowsOf(db, "PlanDeletion", planId))[0] ?? null;
}

/**
 * Loads every fact of one plan, and nothing of any other plan (FR-004). It throws `PlanDeleted` for
 * a plan its owner deleted, as every reader here does but the Action loaders (R8).
 */
export async function loadPlanFacts(
  db: Database | Transaction,
  planId: string,
): Promise<PlanFacts> {
  if ((await deletionOf(db, planId)) !== null) throw new PlanDeleted(planId);
  return readFacts(db, planId);
}

async function readFacts(db: Database | Transaction, planId: string): Promise<PlanFacts> {
  const [plan] = parseRows(
    "Plan",
    (await db
      .select()
      .from(tables.Plan)
      .where(eq(column(tables.Plan, "id"), planId))) as Record<string, unknown>[],
  );
  if (plan === undefined) throw new Error(`no plan ${planId}`);
  const transactions = parseRows("Transaction", await rowsOf(db, "Transaction", planId));
  const transactionIds = transactions.map((t) => t.id);
  const subtransactions =
    transactionIds.length === 0
      ? []
      : parseRows(
          "Subtransaction",
          (await db
            .select()
            .from(tables.Subtransaction)
            .where(
              inArray(column(tables.Subtransaction, "transactionId"), transactionIds),
            )) as Record<string, unknown>[],
        );
  const scheduledTransactions = parseRows(
    "ScheduledTransaction",
    await rowsOf(db, "ScheduledTransaction", planId),
  );
  const scheduleIds = scheduledTransactions.map((s) => s.id);
  const scheduledSubtransactions =
    scheduleIds.length === 0
      ? []
      : parseRows(
          "ScheduledSubtransaction",
          (await db
            .select()
            .from(tables.ScheduledSubtransaction)
            .where(
              inArray(
                column(tables.ScheduledSubtransaction, "scheduledTransactionId"),
                scheduleIds,
              ),
            )) as Record<string, unknown>[],
        );
  return {
    plan,
    accounts: parseRows("Account", await rowsOf(db, "Account", planId)),
    accountPlaces: parseRows("AccountPlace", await rowsOf(db, "AccountPlace", planId)),
    categoryGroups: parseRows("CategoryGroup", await rowsOf(db, "CategoryGroup", planId)),
    categories: parseRows("Category", await rowsOf(db, "Category", planId)),
    payees: parseRows("Payee", await rowsOf(db, "Payee", planId)),
    transactions,
    subtransactions,
    assignments: parseRows("Assignment", await rowsOf(db, "Assignment", planId)),
    targets: parseRows("Target", await rowsOf(db, "Target", planId)),
    targetSnoozes: parseRows("TargetSnooze", await rowsOf(db, "TargetSnooze", planId)),
    expectedIncomes: parseRows("ExpectedIncome", await rowsOf(db, "ExpectedIncome", planId)),
    scheduledTransactions,
    scheduledSubtransactions,
  };
}

/** Today's date in a time zone, as YYYY-MM-DD (en-CA formats dates that way). */
export function todayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * The loader for every PlanState Action: the plan's facts and history, today in the plan's
 * time zone (FR-014), and the actor the server authenticated. The clock is a parameter so
 * tests fix it; the domain itself reads none (constitution IV).
 */
export function planStateLoader(clock: () => Date): StateLoader<PlanState> {
  return async (tx: Transaction, envelope: Envelope): Promise<PlanState> => {
    const { planId } = envelope;
    // Wiring, not input: an Action on a plan is always sent with that plan's id.
    if (planId === null) throw new Error("a plan Action was sent without a plan");
    const plans = held.get(tx) ?? new Map<string, PlanContents>();
    held.set(tx, plans);
    const stored = plans.get(planId) ?? (await readContents(tx, planId));
    plans.set(planId, stored);
    return {
      ...stored,
      today: isoDate(todayIn(stored.plan.timeZone, clock())),
      actor: envelope.actor,
    };
  };
}

/**
 * What undo and redo run on: the plan, and the operations its target names, an operation or a
 * group, with every operation that reversed one of them, and so on, in the order applied (R10).
 * Each recorded prior passes back through its type's schema, as every stored row does.
 */
export function undoStateLoader(clock: () => Date): StateLoader<UndoState> {
  const planState = planStateLoader(clock);
  return async (tx: Transaction, envelope: Envelope): Promise<UndoState> => {
    const state = await planState(tx, envelope);
    // Read before runAction refuses a deleted plan or a bad input: a target that is no id, or
    // none, names no operation.
    const named = f.id().schema.safeParse((envelope.input as { target?: unknown } | null)?.target);
    if (!named.success) return { ...state, history: [] };
    const target = named.data;
    const found = new Map<string, StoredOperation>();
    const read = async (where: ReturnType<typeof or>) => {
      const rows = (await tx
        .select()
        .from(operations)
        .where(where)
        .orderBy(asc(column(operations, "sequence")))) as Record<string, unknown>[];
      // Another plan's operation, or a person's own with no plan, is not this plan's to undo.
      const fresh = rows
        .filter((row) => row["planId"] === state.plan.id && !found.has(String(row["id"])))
        .map(asOperation);
      for (const op of fresh) found.set(op.id, op);
      return fresh.map((o) => o.id);
    };
    let frontier = [
      target,
      ...(await read(
        or(eq(column(operations, "id"), target), eq(column(operations, "groupId"), target)),
      )),
    ];
    while (frontier.length > 0) {
      frontier = await read(inArray(column(operations, "undoes"), frontier));
    }
    const history = [...found.values()].sort((a, b) => a.sequence - b.sequence);
    return { ...state, history };
  };
}

type StoredOperation = RecordedOperation & { planId: string | null; sequence: number };

/** Every plan's Operation has its place, written with it or numbered by migration 0015. */
function sequenceOf(row: Record<string, unknown>): number {
  const sequence = row["sequence"];
  if (typeof sequence !== "number")
    throw new Error(`Operation ${String(row["id"])} has no sequence`);
  return sequence;
}

/** A stored Operation as undo reads it, each prior row parsed as its type. */
function asOperation(row: Record<string, unknown>): StoredOperation {
  const changes = (row["changes"] as RecordedChange[]).map((c): RecordedChange => {
    if (c.prior === undefined) return c;
    const prior = schemaOf(c.type).parse(normaliseTimestamps(c.type, c.prior));
    return { ...c, prior };
  });
  return {
    id: row["id"] as string,
    planId: row["planId"] as string | null,
    action: row["action"] as string,
    actor: row["actor"] as string,
    groupId: (row["groupId"] as string | null) ?? null,
    undoes: (row["undoes"] as string | null) ?? null,
    sequence: sequenceOf(row),
    changes,
  };
}

/**
 * The plans read in each open transaction, kept current by `keepCurrent` as each Action's
 * changes are written: a batch reads a plan once instead of once per Action, which made a
 * full migration quadratic (307 s for the archived plan, observed 2026-12-12; SC-006).
 * Keyed by the transaction object, so it ends with it, committed or rolled back.
 */
const held = new WeakMap<Transaction, Map<string, PlanContents>>();

/** Whether a change creates a plan, or a row of a plan other than this one. */
const writesElsewhere = (change: FactChange, planId: string): boolean =>
  change.op === "insert" &&
  (change.type === "Plan" || ("planId" in change.row && change.row.planId !== planId));

/**
 * Brings a plan held in `tx` up to date with the changes an Action on it just wrote, as the
 * database now stores them; `applyOne` calls this after each, so a held plan never falls behind.
 * An Action that writes another plan, as a Fresh Start does, drops the held copy instead, to be
 * read again.
 */
export function keepCurrent(
  tx: Transaction,
  planId: string | null,
  changes: readonly FactChange[],
): void {
  const plans = held.get(tx);
  const stored = planId === null ? undefined : plans?.get(planId);
  if (plans === undefined || planId === null || stored === undefined) return;
  // A Fresh Start writes another plan's rows, which this copy must not take in: the next
  // Action on this plan reads it again from the database instead.
  if (changes.some((c) => writesElsewhere(c, planId))) {
    plans.delete(planId);
    return;
  }
  plans.set(planId, applyChanges(stored, changes.map(asStored)));
}

/**
 * A change's row as a read returns it: a timestamp comes back as ISO 8601 with milliseconds.
 * Actions write whole rows, so no column is left to a default (the schema has none).
 */
function asStored(change: FactChange): FactChange {
  if (change.op === "delete") return change;
  const fields = objectTypes[change.type].fields as Record<string, { column: string }>;
  const row: Record<string, unknown> = { ...change.row };
  for (const [field, spec] of Object.entries(fields)) {
    const value = row[field];
    if (spec.column === "timestamp" && typeof value === "string")
      row[field] = new Date(value).toISOString();
  }
  // The same row with its timestamps rewritten in place: no field is added or removed.
  return { ...change, row } as FactChange;
}

/** Reads one plan's facts and history from the database. */
export async function readPlanState(
  tx: Database | Transaction,
  planId: string,
): Promise<PlanContents> {
  const contents = await readContents(tx, planId);
  if (contents.planDeletion !== null) throw new PlanDeleted(planId);
  return contents;
}

/** A plan's contents, a deleted one's too, as the Action loader's gate needs them (R8). */
async function readContents(tx: Database | Transaction, planId: string): Promise<PlanContents> {
  const facts = await readFacts(tx, planId);
  return {
    ...facts,
    moneyMovements: parseRows("MoneyMovement", await rowsOf(tx, "MoneyMovement", planId)),
    moneyMovementGroups: parseRows(
      "MoneyMovementGroup",
      await rowsOf(tx, "MoneyMovementGroup", planId),
    ),
    monthNotes: parseRows("MonthNote", await rowsOf(tx, "MonthNote", planId)),
    savedViews: parseRows("SavedView", await rowsOf(tx, "SavedView", planId)),
    savedViewCategories: parseRows(
      "SavedViewCategory",
      await rowsOf(tx, "SavedViewCategory", planId),
    ),
    savedViewPlaces: parseRows("SavedViewPlace", await rowsOf(tx, "SavedViewPlace", planId)),
    presetViewPlaces: parseRows("PresetViewPlace", await rowsOf(tx, "PresetViewPlace", planId)),
    members: parseRows("PlanMember", await rowsOf(tx, "PlanMember", planId)),
    payeeRenameRules: parseRows("PayeeRenameRule", await rowsOf(tx, "PayeeRenameRule", planId)),
    blockedImportIds: parseRows("BlockedImportId", await rowsOf(tx, "BlockedImportId", planId)),
    matchedPartners: parseRows("MatchedPartner", await rowsOf(tx, "MatchedPartner", planId)),
    migrationSource:
      parseRows("MigrationSource", await rowsOf(tx, "MigrationSource", planId))[0] ?? null,
    planDeletion: await deletionOf(tx, planId),
  };
}

/** A plan's state as its Actions see it, or null when no such plan is stored. */
export async function findPlanState(
  db: Database,
  planId: string,
  actor: string,
  clock: () => Date,
): Promise<PlanState | null> {
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ id: column(tables.Plan, "id") })
      .from(tables.Plan)
      .where(eq(column(tables.Plan, "id"), planId));
    if (found === undefined) return null;
    const state = await planStateLoader(clock)(tx, {
      operationId: planId,
      planId,
      actor,
      input: null,
    });
    if (state.planDeletion !== null) throw new PlanDeleted(planId);
    return state;
  });
}

/** Whether a person with this id exists. */
export async function personExists(db: Database, personId: string): Promise<boolean> {
  const rows = await db
    .select({ id: column(tables.Person, "id") })
    .from(tables.Person)
    .where(eq(column(tables.Person, "id"), personId));
  return rows.length > 0;
}

/** The server knowledge a migrated plan was last brought to, or null when it was never migrated. */
export async function migratedKnowledge(db: Database, planId: string): Promise<number | null> {
  if ((await deletionOf(db, planId)) !== null) throw new PlanDeleted(planId);
  const [source] = parseRows("MigrationSource", await rowsOf(db, "MigrationSource", planId));
  return source?.serverKnowledge ?? null;
}
