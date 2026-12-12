import {
  objectTypes,
  schemaOf,
  type ObjectTypeName,
  isoDate,
  type PlanFacts,
  type PlanState,
  type RowOf,
} from "@ynab-v2/domain";
import { eq, getTableColumns, inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database, Envelope, StateLoader, Transaction } from "./apply.ts";
import { tables } from "./schema.ts";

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

/** Loads every fact of one plan, and nothing of any other plan (FR-004). */
export async function loadPlanFacts(
  db: Database | Transaction,
  planId: string,
): Promise<PlanFacts> {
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
  return {
    plan,
    accounts: parseRows("Account", await rowsOf(db, "Account", planId)),
    categoryGroups: parseRows("CategoryGroup", await rowsOf(db, "CategoryGroup", planId)),
    categories: parseRows("Category", await rowsOf(db, "Category", planId)),
    payees: parseRows("Payee", await rowsOf(db, "Payee", planId)),
    transactions,
    subtransactions,
    assignments: parseRows("Assignment", await rowsOf(db, "Assignment", planId)),
  };
}

/** Today's date in a time zone, as YYYY-MM-DD (en-CA formats dates that way). */
function todayIn(timeZone: string, now: Date): string {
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
    const facts = await loadPlanFacts(tx, planId);
    return {
      ...facts,
      moneyMovements: parseRows("MoneyMovement", await rowsOf(tx, "MoneyMovement", planId)),
      moneyMovementGroups: parseRows(
        "MoneyMovementGroup",
        await rowsOf(tx, "MoneyMovementGroup", planId),
      ),
      monthNotes: parseRows("MonthNote", await rowsOf(tx, "MonthNote", planId)),
      members: parseRows("PlanMember", await rowsOf(tx, "PlanMember", planId)),
      migrationSource:
        parseRows("MigrationSource", await rowsOf(tx, "MigrationSource", planId))[0] ?? null,
      today: isoDate(todayIn(facts.plan.timeZone, clock())),
      actor: envelope.actor,
    };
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
    return planStateLoader(clock)(tx, { operationId: planId, planId, actor, input: null });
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
  const [source] = parseRows("MigrationSource", await rowsOf(db, "MigrationSource", planId));
  return source?.serverKnowledge ?? null;
}
