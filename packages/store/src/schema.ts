import { ontology, type AnyObjectType, type FieldSpec, type ObjectTypeName } from "@ynab-v2/domain";
import { getTableColumns, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
  type PgColumnBuilderBase,
  type PgTable,
} from "drizzle-orm/pg-core";

/**
 * Postgres tables derived from the ontology at module load (constitution III, research R5):
 * one column per field, a foreign key per reference, a check per enumeration and month, and
 * the ontology's key and unique rules. drizzle-kit diffs these tables into the committed
 * migrations in ../drizzle; nothing here is declared twice.
 */

const snake = (name: string): string => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const tableNames: Record<string, string> = {
  Person: "persons",
  Plan: "plans",
  PlanMember: "plan_members",
  PlanDeletion: "plan_deletions",
  Account: "accounts",
  AccountPlace: "account_places",
  CategoryGroup: "category_groups",
  Category: "categories",
  SavedView: "saved_views",
  SavedViewCategory: "saved_view_categories",
  SavedViewPlace: "saved_view_places",
  PresetViewPlace: "preset_view_places",
  Target: "targets",
  TargetSnooze: "target_snoozes",
  ExpectedIncome: "expected_incomes",
  Payee: "payees",
  PayeeRenameRule: "payee_rename_rules",
  Transaction: "transactions",
  BlockedImportId: "blocked_import_ids",
  MatchedPartner: "matched_partners",
  Subtransaction: "subtransactions",
  ScheduledTransaction: "scheduled_transactions",
  ScheduledSubtransaction: "scheduled_subtransactions",
  Assignment: "assignments",
  MoneyMovementGroup: "money_movement_groups",
  MoneyMovement: "money_movements",
  MonthNote: "month_notes",
  Operation: "operations",
  MigrationSource: "migration_sources",
};

export function tableName(objectType: string): string {
  const name = tableNames[objectType];
  if (name === undefined) throw new Error(`no table name for ${objectType}`);
  return name;
}

export const columnName = snake;

const quote = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`;
const literal = (value: string | boolean): string =>
  typeof value === "boolean" ? String(value) : `'${value.replaceAll("'", "''")}'`;
const MONTH_PATTERN = "^[0-9]{4}-(0[1-9]|1[0-2])$";

function columnFor(name: string, spec: FieldSpec<unknown>): PgColumnBuilderBase {
  const column = columnName(name);
  const builder = (() => {
    switch (spec.column) {
      case "uuid":
        return uuid(column);
      case "text":
      case "enum":
      case "month":
        return text(column);
      case "boolean":
        return boolean(column);
      case "integer":
        return integer(column);
      case "money":
        // int64 milliunits (constitution I); read back as safe-integer numbers (research R2).
        return bigint(column, { mode: "number" });
      case "date":
        return date(column, { mode: "string" });
      case "timestamp":
        return timestamp(column, { withTimezone: true, mode: "string" });
      case "json":
        return jsonb(column);
    }
  })();
  return spec.optional ? builder : builder.notNull();
}

const built: Record<string, PgTable> = {};

function build(type: AnyObjectType): PgTable {
  const name = tableName(type.name);
  const fields = type.fields;
  const columns = Object.fromEntries(
    Object.entries(fields).map(([field, spec]) => [field, columnFor(field, spec)]),
  );
  const table = pgTable(name, columns, (t) => {
    const col = (field: string): AnyPgColumn => {
      const column = (t as Record<string, AnyPgColumn | undefined>)[field];
      if (column === undefined) throw new Error(`${name} has no column ${field}`);
      return column;
    };
    const [firstKey, ...restKey] = type.key.map(col);
    if (firstKey === undefined) throw new Error(`${name} has no key`);
    const constraints = [primaryKey({ name: `${name}_pkey`, columns: [firstKey, ...restKey] })];
    const checks = Object.entries(fields).flatMap(([field, spec]) => {
      const column = quote(columnName(field));
      if (spec.column === "enum" && spec.values) {
        return [
          check(
            `${name}_${columnName(field)}_check`,
            sql.raw(`${column} in (${spec.values.map(literal).join(", ")})`),
          ),
        ];
      }
      if (spec.column === "month") {
        return [
          check(`${name}_${columnName(field)}_check`, sql.raw(`${column} ~ '${MONTH_PATTERN}'`)),
        ];
      }
      return [];
    });
    const references = Object.entries(fields).flatMap(([field, spec]) => {
      if (spec.ref === undefined) return [];
      const target = spec.ref === type.name ? null : built[spec.ref];
      if (target === undefined)
        throw new Error(`${name}.${field} refers to ${spec.ref}, declared later`);
      const targetId = target === null ? col("id") : getTableColumns(target)["id"];
      if (targetId === undefined) throw new Error(`${spec.ref} has no id column`);
      const fk = foreignKey({
        name: `${name}_${columnName(field)}_fkey`,
        columns: [col(field)],
        foreignColumns: [targetId],
      });
      return [spec.ref === "Plan" ? fk.onDelete("cascade") : fk];
    });
    const uniques = type.unique.map((rule) => {
      const [first, ...rest] = rule.fields.map(col);
      if (first === undefined) throw new Error(`${name} has an empty unique rule`);
      const index = uniqueIndex(`${name}_${rule.fields.map(columnName).join("_")}_unique`).on(
        first,
        ...rest,
      );
      const when = Object.entries(rule.when ?? {});
      if (when.length === 0) return index;
      const condition = when
        .map(([field, values]) => {
          const list = values ?? [];
          return `${quote(columnName(field))} in (${list.map(literal).join(", ")})`;
        })
        .join(" and ");
      return index.where(sql.raw(condition));
    });
    return [...constraints, ...checks, ...references, ...uniques];
  });
  built[type.name] = table;
  return table;
}

// Declaration order of the ontology puts every referenced type before its referrers.
export const tables = Object.fromEntries(
  ontology.map((type) => [type.name, build(type)]),
) as Record<ObjectTypeName, PgTable>;

export const {
  Person: persons,
  Plan: plans,
  PlanMember: planMembers,
  PlanDeletion: planDeletions,
  Account: accounts,
  AccountPlace: accountPlaces,
  CategoryGroup: categoryGroups,
  Category: categories,
  SavedView: savedViews,
  SavedViewCategory: savedViewCategories,
  SavedViewPlace: savedViewPlaces,
  PresetViewPlace: presetViewPlaces,
  Target: targets,
  TargetSnooze: targetSnoozes,
  ExpectedIncome: expectedIncomes,
  Payee: payees,
  PayeeRenameRule: payeeRenameRules,
  Transaction: transactions,
  BlockedImportId: blockedImportIds,
  MatchedPartner: matchedPartners,
  Subtransaction: subtransactions,
  ScheduledTransaction: scheduledTransactions,
  ScheduledSubtransaction: scheduledSubtransactions,
  Assignment: assignments,
  MoneyMovementGroup: moneyMovementGroups,
  MoneyMovement: moneyMovements,
  MonthNote: monthNotes,
  Operation: operations,
  MigrationSource: migrationSources,
} = tables;
