import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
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
