import {
  objectTypes,
  schemaOf,
  type ObjectTypeName,
  type PlanFacts,
  type RowOf,
} from "@ynab-v2/domain";
import { eq, getTableColumns, inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database, Transaction } from "./apply.ts";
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
