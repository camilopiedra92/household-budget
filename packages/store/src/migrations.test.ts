import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { schemaOf } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";

const folder = path.join(import.meta.dirname, "..", "drizzle");
const files = readdirSync(folder)
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** Applies, in order, the committed migrations `which` selects. */
async function apply(client: PGlite, which: (file: string) => boolean): Promise<void> {
  for (const file of files.filter(which)) {
    for (const statement of readFileSync(path.join(folder, file), "utf8").split(
      "--> statement-breakpoint",
    )) {
      await client.exec(statement);
    }
  }
}

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

describe("0007: an existing plan's last month (register YR-36)", () => {
  it("is the furthest month it assigned or moved money in, or its first month", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0007");
    // Row data only: the backfill reads months, not the rows they refer to.
    await client.exec("SET session_replication_role = replica");
    const plan = (n: number) =>
      `('${uuid(n)}', 'P${String(n)}', '${uuid(9)}', 'COP', 2, '{}', 'DD/MM/YYYY', '{}', 'UTC', '2026-01')`;
    await client.exec(`
      insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month)
        values ${plan(1)}, ${plan(2)}, ${plan(3)};
      insert into assignments (plan_id, category_id, month, amount) values ('${uuid(2)}', '${uuid(8)}', '2026-05', 1000);
      insert into money_movements (id, plan_id, month, to_category_id, amount, moved_at, source)
        values ('${uuid(7)}', '${uuid(3)}', '2026-09', '${uuid(8)}', 1000, now(), 'manual_assign');
    `);
    await apply(client, (f) => f.startsWith("0007"));
    const { rows } = await client.query<{ name: string; last_month: string }>(
      "select name, last_month from plans order by name",
    );
    // P3's assignment was cleared: its row is gone, its movement remains.
    expect(rows).toEqual([
      { name: "P1", last_month: "2026-01" },
      { name: "P2", last_month: "2026-05" },
      { name: "P3", last_month: "2026-09" },
    ]);
  });
});

describe("0011: an existing payee's role (research R10)", () => {
  it("marks YNAB's own payees by name, one per plan, and leaves the rest standard", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0011");
    await client.exec("SET session_replication_role = replica");
    const payee = (n: number, plan: number, name: string, transfer = "null") =>
      `('${uuid(n)}', '${uuid(plan)}', '${name}', ${transfer}, false)`;
    await client.exec(`
      insert into payees (id, plan_id, name, transfer_account_id, hidden) values
        ${payee(11, 1, "Starting Balance")},
        ${payee(12, 1, "Starting Balance")},
        ${payee(13, 1, "Reconciliation Balance Adjustment")},
        ${payee(14, 2, "Starting Balance")},
        ${payee(15, 2, "Netflix")},
        ${payee(16, 2, "Reconciliation Balance Adjustment", `'${uuid(30)}'`)};
    `);
    await apply(client, (f) => f.startsWith("0011"));
    const { rows } = await client.query<{ id: string; kind: string }>(
      "select id, kind from payees order by id",
    );
    expect(rows.map((r) => r.kind)).toEqual([
      "startingBalance",
      "standard",
      "reconciliationAdjustment",
      "startingBalance",
      "standard",
      "standard",
    ]);
  });
});

describe("0015: an existing operation's place (research R10, T043 F2)", () => {
  it("numbers each plan's operations in the order they were written, the numbered ones after", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0015");
    await client.exec("SET session_replication_role = replica");
    const op = (n: number, plan: number, at: string, sequence: number | null) =>
      `('${uuid(n)}', '${uuid(plan)}', 'a${String(n)}', 'p', '{}', '[]', '${at}', ${sequence === null ? "null" : String(sequence)})`;
    // Written in this order; ops 13 and 11 share one instant, as one batch's did. Op 14, numbered
    // already, came last on a clock that ran behind.
    await client.exec(`
      insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence) values
        ${op(12, 1, "2026-12-01T10:00:00Z", null)},
        ${op(13, 1, "2026-12-01T11:00:00Z", null)},
        ${op(11, 1, "2026-12-01T11:00:00Z", null)},
        ${op(14, 1, "2026-11-30T10:00:00Z", 1)},
        ${op(21, 2, "2026-12-01T09:00:00Z", null)},
        ('${uuid(31)}', null, 'createPerson', 'p', '{}', '[]', '2026-12-01T08:00:00Z', null);
    `);
    await apply(client, (f) => f.startsWith("0015"));
    const { rows } = await client.query<{ action: string; sequence: number | null }>(
      "select action, sequence from operations order by plan_id nulls last, sequence",
    );
    expect(rows).toEqual([
      { action: "a12", sequence: 1 },
      { action: "a13", sequence: 2 },
      { action: "a11", sequence: 3 },
      { action: "a14", sequence: 4 },
      { action: "a21", sequence: 1 },
      { action: "createPerson", sequence: null },
    ]);
  });
});

describe("0017: a Payee recorded before its renaming and categorisation settings (branch review F7)", () => {
  it("gives each recorded prior the values 0012 and 0013 gave existing payees, and leaves other types", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0012");
    await client.exec("SET session_replication_role = replica");
    const old = { id: uuid(2), planId: uuid(1), name: "Shop", kind: "standard" };
    const changes = [
      { op: "update", type: "Payee", row: { ...old, name: "Corner" }, prior: old },
      { op: "insert", type: "Payee", row: old },
      { op: "update", type: "Account", row: { id: uuid(3) }, prior: { id: uuid(3) } },
    ];
    await client.query(
      `insert into operations (id, plan_id, action, actor, input, changes, applied_at)
       values ($1, $2, 'updatePayee', 'p', '{}', $3, '2026-12-01T10:00:00Z')`,
      [uuid(9), uuid(1), JSON.stringify(changes)],
    );
    await apply(client, (f) => f >= "0012");
    await client.exec(`
      insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence)
      values ('${uuid(10)}', '${uuid(1)}', 'later', 'p', '{}',
        '[{"op":"update","type":"Payee","row":{},"prior":{"renameOnImport":false,"categorization":"off"}}]',
        '2026-12-02T10:00:00Z', 2)`);
    await apply(client, (f) => f.startsWith("0017"));
    const { rows } = await client.query<{ changes: unknown }>(
      "select changes from operations order by sequence",
    );
    expect(rows.map((r) => r.changes)).toEqual([
      [
        {
          ...changes[0],
          prior: {
            ...old,
            renameOnImport: true,
            categorization: "history",
            defaultCategoryId: null,
          },
        },
        // An inserted row is recorded whole too, so it is filled as well (re-check R2).
        {
          ...changes[1],
          row: { ...old, renameOnImport: true, categorization: "history", defaultCategoryId: null },
        },
        changes[2],
      ],
      [
        {
          op: "update",
          type: "Payee",
          row: {},
          // Recorded keys are kept; the one 0013 added is filled.
          prior: { renameOnImport: false, categorization: "off", defaultCategoryId: null },
        },
      ],
    ]);
  });
});

describe("0017: a Payee row recorded whole before those settings, and shapes 0017 leaves alone", () => {
  it("fills an inserted Payee row too, and leaves a prior that is not an object and changes that are not a list", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0017");
    await client.exec("SET session_replication_role = replica");
    const old = { id: uuid(2), planId: uuid(1), name: "Shop", kind: "standard" };
    const changes = [
      { op: "insert", type: "Payee", row: old },
      { op: "update", type: "Payee", row: { id: uuid(2) }, prior: null },
    ];
    const insert = async (n: number, value: unknown) =>
      client.query(
        `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence)
         values ($1, $2, 'a', 'p', '{}', $3, '2026-12-01T10:00:00Z', $4)`,
        [uuid(n), uuid(1), JSON.stringify(value), n],
      );
    await insert(1, changes);
    await insert(2, { not: "a list" });
    await apply(client, (f) => f.startsWith("0017"));
    const { rows } = await client.query<{ changes: unknown }>(
      "select changes from operations order by sequence",
    );
    expect(rows.map((r) => r.changes)).toEqual([
      [
        {
          ...changes[0],
          row: { ...old, renameOnImport: true, categorization: "history", defaultCategoryId: null },
        },
        changes[1],
      ],
      { not: "a list" },
    ]);
  });

  it("fills an inserted Payee row into a whole one, as undo compares it with the live row (post-close review F1)", async () => {
    const client = new PGlite();
    await apply(client, (f) => f < "0017");
    await client.exec("SET session_replication_role = replica");
    const old = { id: uuid(2), planId: uuid(1), name: "Shop", transferAccountId: null };
    await client.query(
      `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence)
       values ($1, $2, 'a', 'p', '{}', $3, '2026-12-01T10:00:00Z', 1)`,
      [
        uuid(1),
        uuid(1),
        JSON.stringify([
          { op: "insert", type: "Payee", row: { ...old, hidden: false, kind: "standard" } },
        ]),
      ],
    );
    await apply(client, (f) => f.startsWith("0017"));
    const { rows } = await client.query<{ changes: [{ row: unknown }] }>(
      "select changes from operations",
    );
    const row = rows[0]?.changes[0].row;
    expect(row).toEqual(schemaOf("Payee").parse(row));
  });
});

describe("0018: one live category for each loan (data-model Category.linkedAccountId)", () => {
  /** A database before 0018 with a loan, closed or not, and its categories: live, or deleted. */
  async function before(...deleted: boolean[]): Promise<PGlite> {
    const client = new PGlite();
    await apply(client, (f) => f < "0018");
    await client.exec("SET session_replication_role = replica");
    await client.exec(
      `insert into accounts (id, plan_id, name, type, closed) values ('${uuid(2)}', '${uuid(1)}', 'Car', 'autoLoan', true)`,
    );
    for (const [i, gone] of deleted.entries()) {
      await client.exec(
        `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, linked_account_id, deleted)
         values ('${uuid(10 + i)}', '${uuid(1)}', '${uuid(3)}', 'C', false, 0, 'standard', '${uuid(2)}', ${String(gone)})`,
      );
    }
    return client;
  }
  const upgrade = (client: PGlite) => apply(client, (f) => f.startsWith("0018"));

  it("stops, naming the loan, when a plan has two", async () => {
    await expect(upgrade(await before(false, false))).rejects.toThrow(
      `Loan ${uuid(2)} has more than one paired category`,
    );
  });

  it("keeps a closed loan's pairing, and counts no deleted category", async () => {
    const client = await before(false, true, true);
    await upgrade(client);
    const { rows } = await client.query<{ linked: string }>(
      "select linked_account_id as linked from categories",
    );
    expect(rows.map((r) => r.linked)).toEqual([uuid(2), uuid(2), uuid(2)]);
  });
});
