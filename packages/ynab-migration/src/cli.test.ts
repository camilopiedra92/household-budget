import { freshDatabase } from "@ynab-v2/store/testing";
import { RateLimited } from "@ynab-v2/ynab-api";
import { describe, expect, it } from "vitest";
import type { MoneyMovement, PlanDetail } from "ynab";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate, reconcileCommand, snapshot, type MigrateIo } from "./cli.ts";
import { id, richPlan, tx } from "./ynab-fixtures.ts";
import type { YnabReader } from "./ynab-client.ts";

/** Synthetic data only (constitution VII). */
const owner = id(1);
const planId = id(2);
const now = new Date("2026-12-12T15:00:00.000Z");
let next = 9000;

/** A YNAB that serves the rich synthetic plan, then whatever delta a test sets. */
function fakeYnab() {
  const { p, movements } = richPlan();
  const state = {
    full: p,
    delta: { id: planId } as unknown as PlanDetail,
    knowledge: 7,
    movements: movements as unknown as MoneyMovement[],
    asked: [] as (number | undefined)[],
    failure: null as Error | null,
  };
  const reader: YnabReader = {
    plan: (_planId, knowledge) => {
      state.asked.push(knowledge);
      if (state.failure !== null) return Promise.reject(state.failure);
      return Promise.resolve({
        plan: knowledge === undefined ? state.full : state.delta,
        serverKnowledge: state.knowledge,
      });
    },
    moneyMovements: () => Promise.resolve(state.movements),
    moneyMovementGroups: () => Promise.resolve([]),
    userId: () => Promise.resolve(owner),
    months: () =>
      Promise.resolve({
        months: [{ month: "2026-11-01", to_be_budgeted: 5_000, deleted: false }],
        serverKnowledge: state.knowledge,
      } as unknown as Awaited<ReturnType<YnabReader["months"]>>),
    currencyFormat: () => Promise.resolve(state.full.currency_format ?? null),
  };
  return { state, reader };
}

async function setup() {
  const database = await freshDatabase();
  const ynab = fakeYnab();
  const io: MigrateIo = {
    reader: ynab.reader,
    db: database.db,
    clock: () => now,
    newId: () => id(++next),
  };
  const run = (extra: { ownerName?: string } = { ownerName: "Ana" }) =>
    migrate({ ynabPlanId: planId, timeZone: "America/Bogota", ...extra }, io);
  const query = async <R>(sql: string) => (await database.client.query<R>(sql)).rows;
  return { ynab, run, query, db: database.db };
}

describe("pnpm migrate (T043, contracts/migration-cli.md)", () => {
  it("applies a first run with no refusal, keeping YNAB's movements and writing no others (US2-AS1)", async () => {
    const { run, query } = await setup();
    const result = await run();
    expect(result.code).toBe(0);
    const summary = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(summary).toMatchObject({ planId, deleted: 0, serverKnowledge: 7 });
    expect(summary["created"]).toBeGreaterThan(0);
    expect(typeof summary["durationMs"]).toBe("number");
    expect(await query("select id, source from money_movements")).toEqual([
      { id: id(91), source: "migration" },
    ]);
    expect(await query("select id, display_name from persons")).toEqual([
      { id: owner, display_name: "Ana" },
    ]);
  });

  it("sends the stored knowledge and changes nothing on a re-run of an unchanged plan (SC-004)", async () => {
    const { ynab, run } = await setup();
    await run();
    const again = await run({});
    expect(again.code).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ created: 0, updated: 0, deleted: 0 });
    expect(ynab.state.asked).toEqual([undefined, 7]);
  });

  it("leaves the plan and its server knowledge as they were when an Action is refused (US2-AS5)", async () => {
    const { ynab, run, query } = await setup();
    await run();
    ynab.state.knowledge = 8;
    ynab.state.delta = {
      id: planId,
      transactions: [
        tx(60, 30, -1_000, { category_id: id(23) }),
        tx(61, 30, -1_000, { category_id: id(99) }),
      ],
    } as unknown as PlanDetail;
    const result = await run({});
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("ref.missing");
    expect(
      await query("select id from transactions where id in ($1)".replace("$1", `'${id(60)}'`)),
    ).toEqual([]);
    expect(await query("select server_knowledge from migration_sources")).toEqual([
      { server_knowledge: 7 },
    ]);
  });

  it("asks for the owner's name on a first run whose owner does not exist yet, writing nothing", async () => {
    const { run, query } = await setup();
    const result = await run({});
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--owner-name");
    expect(await query("select id from plans")).toEqual([]);
  });

  it("exits 2 with the retry time when YNAB limits the rate", async () => {
    const { ynab, run } = await setup();
    ynab.state.failure = new RateLimited(1200);
    const result = await run();
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("1200");
  });
});

describe("pnpm ynab-snapshot (T044, contracts/migration-cli.md)", () => {
  it("writes YNAB's months, server knowledge and currency format into the export folder", async () => {
    const { reader } = fakeYnab();
    const outDir = await mkdtemp(path.join(tmpdir(), "ynab-snapshot-"));
    const result = await snapshot({ ynabPlanId: planId, outDir }, { reader });
    expect(result.code).toBe(0);
    const read = async (name: string) =>
      JSON.parse(await readFile(path.join(outDir, name), "utf8")) as unknown;
    expect(await read("months.json")).toEqual([
      { month: "2026-11-01", to_be_budgeted: 5_000, deleted: false },
    ]);
    expect(await read("server-knowledge.json")).toBe(7);
    expect(await read("currency-format.json")).toMatchObject({
      iso_code: "COP",
      decimal_separator: ",",
      group_separator: ".",
    });
  });
});

describe("pnpm reconcile (T045, contracts/migration-cli.md)", () => {
  /** An export folder as YNAB and ynab-snapshot leave it, with one Plan.csv row and no Register row. */
  async function exportFolder(knowledge: number) {
    const dir = await mkdtemp(path.join(tmpdir(), "ynab-export-"));
    const stem = "Casa as of 2026-11-20 10-00";
    const quoted = (cells: string[]) => cells.map((c) => `"${c}"`).join(",");
    await writeFile(
      path.join(dir, `${stem} - Plan.csv`),
      `\uFEFF${quoted(["Month", "Category Group/Category", "Category Group", "Category", "Assigned", "Activity", "Available"])}\r\n${quoted(["Nov 2026", "Credit Card Payments: Nowhere", "Credit Card Payments", "Nowhere"])},$0.00,$0.00,$0.00\r\n`,
    );
    await writeFile(
      path.join(dir, `${stem} - Register.csv`),
      `\uFEFF${quoted(["Account", "Flag", "Date", "Payee", "Category Group/Category", "Category Group", "Category", "Memo", "Outflow", "Inflow", "Cleared"])}\r\n`,
    );
    await writeFile(path.join(dir, "server-knowledge.json"), JSON.stringify(knowledge));
    await writeFile(path.join(dir, "months.json"), "[]");
    await writeFile(
      path.join(dir, "currency-format.json"),
      JSON.stringify({
        decimal_separator: ".",
        group_separator: ",",
        currency_symbol: "$",
        symbol_first: true,
        decimal_digits: 2,
      }),
    );
    return dir;
  }

  it("refuses to judge when YNAB changed since the export (exit 3)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    ynab.state.knowledge = 8;
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.code).toBe(3);
    expect(result.stderr).toMatch(/changed since the export/);
    // A full read: its server knowledge tells whether YNAB moved since the export (R16).
    expect(ynab.state.asked.at(-1)).toBeUndefined();
  });

  it("refuses to judge a database migrated at another server knowledge than the export", async () => {
    const { ynab, run, db } = await setup();
    await run();
    ynab.state.knowledge = 8;
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(8) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(
      /migrated at server knowledge 7, the export at 8: run pnpm migrate/,
    );
  });

  it("also prints every fact YNAB holds otherwise, read at the export's knowledge (FR-025, R16)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    ynab.state.full = {
      ...ynab.state.full,
      transactions: (ynab.state.full.transactions ?? []).map((t) =>
        t.id === id(53) ? { ...t, flag_color: "blue" } : t,
      ),
    };
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.stdout.split("\n")).toContain(
      `2026-11, transaction ${id(53)}, flagColor, blue, none`,
    );
    expect(ynab.state.asked.at(-1)).toBeUndefined();
  });

  it("also prints YNAB's published figures that differ from the engine's (T041, FR-024)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    ynab.state.full = {
      ...ynab.state.full,
      months: (ynab.state.full.months ?? []).map((m) => ({ ...m, age_of_money: 12 })),
    };
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.stdout.split("\n")).toContain("2026-11, Age of Money, ageOfMoney, 12, none");
  });

  it("prints one line per difference and their total, and exits 1 (US2-AS6)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.code).toBe(1);
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining([
        "2026-11, Credit Card Payments: Nowhere, category, row, no category",
      ]),
    );
    expect(result.stdout).toMatch(/^\d+ differences$/m);
  });
});
