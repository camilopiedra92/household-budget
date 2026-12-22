import { ontology, type FieldSpec } from "@ynab-v2/domain";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "./db.ts";
import { columnName, tableName } from "./schema.ts";
import { freshDatabase } from "./testing.ts";

const sqlTypeOf: Record<FieldSpec<unknown>["column"], string> = {
  uuid: "uuid",
  text: "text",
  boolean: "boolean",
  integer: "integer",
  money: "bigint",
  date: "date",
  month: "text",
  timestamp: "timestamp with time zone",
  enum: "text",
  json: "jsonb",
};

interface ColumnRow {
  table_name: string;
  column_name: string;
  data_type: string;
  is_nullable: "YES" | "NO";
}

// Booted and migrated once, at import, outside every test's timeout (as testing.ts does): a boot
// inside a test took over 6 s under the pre-commit hook's parallel load, past the 5 s budget.
const migrated = await openDatabase();
afterAll(() => migrated.client.close());

describe("tables derived from the ontology (constitution II and III)", () => {
  it("gives every ontology field exactly one column of its mapped type, and nothing else", async () => {
    const { rows } = await migrated.client.query<ColumnRow>(
      "select table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public'",
    );
    const expected = ontology.flatMap((type) =>
      Object.entries(type.fields).map(([name, spec]): ColumnRow => ({
        table_name: tableName(type.name),
        column_name: columnName(name),
        data_type: sqlTypeOf[spec.column],
        is_nullable: spec.optional ? "YES" : "NO",
      })),
    );
    const sort = (list: ColumnRow[]) =>
      [...list].sort((a, b) =>
        `${a.table_name}.${a.column_name}`.localeCompare(`${b.table_name}.${b.column_name}`),
      );
    expect(sort(rows)).toEqual(sort(expected));
  });

  it("re-running the migrations on a migrated database is a no-op", async () => {
    await expect(migrated.migrateAgain()).resolves.toBeUndefined();
  });

  it("enforces the declared keys, uniques and value checks", async () => {
    const { client } = await freshDatabase();
    const plan = "0195c5a0-0000-7000-8000-000000000001";
    const person = "0195c5a0-0000-7000-8000-000000000002";
    const group = "0195c5a0-0000-7000-8000-000000000003";
    await client.exec(`
      insert into persons (id, display_name) values ('${person}', 'Ana');
      insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
        values ('${plan}', 'Home', '${person}', 'COP', 2, '{}', 'DD/MM/YYYY', '{}', 'America/Bogota', '2026-01', '2026-01');
      insert into category_groups (id, plan_id, name, hidden, sort_order, kind, deleted) values ('${group}', '${plan}', 'Internal', false, 0, 'internal', false);
      insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted)
        values ('0195c5a0-0000-7000-8000-000000000004', '${plan}', '${group}', 'Inflow: Ready to Assign', false, 0, 'readyToAssignInflow', false);
    `);
    // A second Ready to Assign inflow category in the same plan.
    await expect(
      client.query(
        `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted)
         values ('0195c5a0-0000-7000-8000-000000000005', '${plan}', '${group}', 'Again', false, 1, 'readyToAssignInflow', false)`,
      ),
    ).rejects.toThrow(/unique/i);
    // A second Credit Card Interest category in the same plan (one per plan, L-110).
    await client.query(
      `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted)
       values ('0195c5a0-0000-7000-8000-000000000007', '${plan}', '${group}', 'Credit Card Interest', false, 2, 'creditCardInterest', false)`,
    );
    await expect(
      client.query(
        `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted)
         values ('0195c5a0-0000-7000-8000-000000000008', '${plan}', '${group}', 'Interest 2', false, 3, 'creditCardInterest', false)`,
      ),
    ).rejects.toThrow(/unique/i);
    // A value outside an enumeration.
    await expect(
      client.query(
        `insert into category_groups (id, plan_id, name, hidden, sort_order, kind, deleted)
         values ('0195c5a0-0000-7000-8000-000000000006', '${plan}', 'X', false, 1, 'hidden', false)`,
      ),
    ).rejects.toThrow(/check/i);
    // A malformed month.
    await expect(
      client.query(
        `insert into month_notes (plan_id, month, note) values ('${plan}', '2026-13', 'x')`,
      ),
    ).rejects.toThrow(/check/i);
    // A reference to something that does not exist.
    await expect(
      client.query(
        `insert into month_notes (plan_id, month, note) values ('0195c5a0-0000-7000-8000-0000000000ff', '2026-12', 'x')`,
      ),
    ).rejects.toThrow(/foreign key/i);
  });
  it("refuses a second transaction with an account's import id, and a second identical renaming rule", async () => {
    const { client } = await freshDatabase();
    const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const [plan, person, account, payee] = [id(1), id(2), id(3), id(4)];
    await client.exec(`
      insert into persons (id, display_name) values ('${person}', 'Ana');
      insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
        values ('${plan}', 'Home', '${person}', 'COP', 2, '{}', 'DD/MM/YYYY', '{}', 'America/Bogota', '2026-01', '2026-01');
      insert into accounts (id, plan_id, name, type, closed) values ('${account}', '${plan}', 'Checking', 'checking', false);
      insert into payees (id, plan_id, name, hidden, kind, rename_on_import, categorization) values ('${payee}', '${plan}', 'Amazon', false, 'standard', true, 'history');
      insert into transactions (id, plan_id, account_id, date, amount, cleared, approved, import_id)
        values ('${id(5)}', '${plan}', '${account}', '2026-01-02', -1000, 'cleared', false, 'YNAB:-1000:2026-01-02:1');
      insert into transactions (id, plan_id, account_id, date, amount, cleared, approved)
        values ('${id(6)}', '${plan}', '${account}', '2026-01-02', -1000, 'cleared', true);
      insert into transactions (id, plan_id, account_id, date, amount, cleared, approved)
        values ('${id(7)}', '${plan}', '${account}', '2026-01-02', -1000, 'cleared', true);
      insert into payee_rename_rules (id, plan_id, payee_id, operator, operand, operand_key)
        values ('${id(8)}', '${plan}', '${payee}', 'contains', 'AMZN', 'amzn');
    `);
    await expect(
      client.query(
        `insert into transactions (id, plan_id, account_id, date, amount, cleared, approved, import_id)
         values ('${id(9)}', '${plan}', '${account}', '2026-01-02', -1000, 'cleared', false, 'YNAB:-1000:2026-01-02:1')`,
      ),
    ).rejects.toThrow(/unique/i);
    await expect(
      client.query(
        `insert into payee_rename_rules (id, plan_id, payee_id, operator, operand, operand_key)
         values ('${id(10)}', '${plan}', '${payee}', 'contains', 'amzn', 'amzn')`,
      ),
    ).rejects.toThrow(/unique/i);
  });

  it("refuses a second live category on a loan, whether paying it or a card's (data-model Category.linkedAccountId)", async () => {
    const { client } = await freshDatabase();
    const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
    const [plan, person, loan, card, group] = [id(1), id(2), id(3), id(4), id(5)];
    const category = (n: number, account: string, kind: string, deleted = false) =>
      client.query(
        `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, linked_account_id, deleted)
         values ('${id(n)}', '${plan}', '${group}', 'C${String(n)}', false, ${String(n)}, '${kind}', '${account}', ${String(deleted)})`,
      );
    await client.exec(`
      insert into persons (id, display_name) values ('${person}', 'Ana');
      insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
        values ('${plan}', 'Home', '${person}', 'COP', 2, '{}', 'DD/MM/YYYY', '{}', 'America/Bogota', '2026-01', '2026-01');
      insert into accounts (id, plan_id, name, type, closed) values
        ('${loan}', '${plan}', 'Car', 'autoLoan', false), ('${card}', '${plan}', 'Visa', 'creditCard', false);
      insert into category_groups (id, plan_id, name, hidden, sort_order, kind, deleted) values ('${group}', '${plan}', 'Bills', false, 0, 'standard', false);
    `);
    await category(10, loan, "standard", true);
    await category(11, loan, "standard");
    await category(12, loan, "standard", true);
    await expect(category(13, loan, "standard")).rejects.toThrow(/unique/i);
    await category(14, card, "creditCardPayment");
    await expect(category(15, card, "creditCardPayment")).rejects.toThrow(/unique/i);
  });
});
