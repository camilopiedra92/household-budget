import {
  addMember,
  createPerson,
  deletePlan,
  transferPlanOwnership,
  type Action,
} from "@ynab-v2/domain";
import { applyAction, planStateLoader } from "@ynab-v2/store";
import { freshDatabase } from "@ynab-v2/store/testing";
import { RateLimited, YnabApiError } from "@ynab-v2/ynab-api";
import { describe, expect, it } from "vitest";
import type { MoneyMovement, PlanDetail, TransactionDetail } from "ynab";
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
    // The delta's own knowledge, where a test makes YNAB move between the two reads.
    deltaKnowledge: null as number | null,
    failure: null as Error | null,
    /** What YNAB's list since server knowledge 0 adds: matched partners, deleted rows. */
    history: [] as TransactionDetail[],
    historyKnowledge: null as number | null,
  };
  const reader: YnabReader = {
    plan: (_planId, knowledge) => {
      state.asked.push(knowledge);
      if (state.failure !== null) return Promise.reject(state.failure);
      return Promise.resolve({
        plan: knowledge === undefined ? state.full : state.delta,
        serverKnowledge:
          knowledge === undefined ? state.knowledge : (state.deltaKnowledge ?? state.knowledge),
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
    everyTransaction: () =>
      Promise.resolve({
        transactions: state.history,
        serverKnowledge: state.historyKnowledge ?? state.knowledge,
      }),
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

/** An export folder as YNAB and ynab-snapshot leave it, with one Plan.csv row and no Register row. */
async function exportFolder(knowledge: number) {
  const dir = await mkdtemp(path.join(tmpdir(), "ynab-export-"));
  const stem = "Home as of 2026-11-20 10-00";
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
    // A re-run reads the whole plan, for its current state, and the delta, for its deletions.
    expect(ynab.state.asked).toEqual([undefined, undefined, 7]);
  });

  it("brings in what YNAB held unchanged since the last run, such as a target set before it", async () => {
    const { ynab, run, query } = await setup();
    await run();
    // The whole plan now shows a target the delta does not carry: YNAB has not changed it
    // since the last run, which stored none (a mapper that did not carry targets yet).
    ynab.state.full = {
      ...ynab.state.full,
      categories: (ynab.state.full.categories ?? []).map((c) =>
        c.id === id(23)
          ? {
              ...c,
              goal_type: "MF",
              goal_target: 100_000,
              goal_creation_month: "2026-11-01",
              goal_cadence: 1,
              goal_cadence_frequency: 1,
            }
          : c,
      ),
    };
    const again = await run({});
    expect(again.code).toBe(0);
    expect(await query("select category_id, kind from targets")).toEqual([
      { category_id: id(23), kind: "monthlySavings" },
    ]);
  });

  it("deletes what YNAB deleted since the last run, which only the delta says", async () => {
    const { ynab, run, query } = await setup();
    await run();
    ynab.state.knowledge = 8;
    const gone = (ynab.state.full.transactions ?? []).find((t) => t.id === id(51));
    if (gone === undefined) throw new Error("no transaction to delete");
    // The delta also carries an edit, which the whole read holds too: it is mapped once.
    const edited = { ...tx(54, 30, -30_000), memo: "edited" };
    ynab.state.full = {
      ...ynab.state.full,
      transactions: (ynab.state.full.transactions ?? [])
        .filter((t) => t.id !== id(51))
        .map((t) => (t.id === id(54) ? { ...t, memo: "edited" } : t)),
    };
    ynab.state.delta = {
      id: planId,
      transactions: [{ ...gone, deleted: true }, edited],
    } as unknown as PlanDetail;
    const again = await run({});
    expect(again.code).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ created: 0, updated: 1, deleted: 1 });
    expect(await query(`select id from transactions where id = '${id(51)}'`)).toEqual([]);
  });

  it("refuses a re-run whose two reads saw different server knowledge, writing nothing", async () => {
    const { ynab, run, query } = await setup();
    await run();
    ynab.state.knowledge = 8;
    ynab.state.deltaKnowledge = 9;
    const again = await run({});
    expect(again.code).toBe(2);
    expect(again.stderr).toMatch(/changed while the plan was read.*run again/);
    expect(await query("select server_knowledge from migration_sources")).toEqual([
      { server_knowledge: 7 },
    ]);
  });

  it("carries YNAB's deleted imports, read with the plan (R13)", async () => {
    const { ynab, run, query } = await setup();
    ynab.state.history = [
      tx(61, 30, -5_000, { import_id: "YNAB:-5000:2026-11-02:1", deleted: true }),
    ] as unknown as TransactionDetail[];
    expect((await run()).code).toBe(0);
    expect(await query("select import_id from blocked_import_ids")).toEqual([
      { import_id: "YNAB:-5000:2026-11-02:1" },
    ]);
  });

  // Matches and unmatches a member makes in YNAB between two runs, through the store's unique
  // and foreign keys (re-check of the US9 review).
  const later = "YNAB:-4000:2026-11-05:1";
  const entered = tx(75, 31, -4_000);
  const theImport = tx(70, 31, -4_000, { import_id: later, approved: false });
  const withRows = (p: PlanDetail, rows: object[]) =>
    ({ ...p, transactions: [...(p.transactions ?? []), ...rows] }) as unknown as PlanDetail;

  it.each([
    ["sends the import deleted", true],
    ["leaves the import out", false],
  ])(
    "folds an import matched by file since the last run, both rows carrying its id, when the delta %s",
    async (_n, sent) => {
      const { ynab, run, query } = await setup();
      const base = ynab.state.full;
      ynab.state.full = withRows(base, [entered, theImport]);
      expect((await run()).code).toBe(0);
      ynab.state.knowledge = 8;
      const matched = { ...entered, import_id: later, matched_transaction_id: id(70) };
      const partner = { ...theImport, matched_transaction_id: id(75), deleted: sent };
      ynab.state.full = withRows(base, [matched]);
      ynab.state.delta = {
        id: planId,
        transactions: sent ? [matched, partner] : [matched],
      } as unknown as PlanDetail;
      ynab.state.history = [partner] as unknown as TransactionDetail[];
      const again = await run({});
      expect(again.stderr).toBe("");
      expect(again.code).toBe(0);
      expect(await query(`select id from transactions where id = '${id(70)}'`)).toEqual([]);
      expect(await query("select id, transaction_id from matched_partners")).toEqual([
        { id: id(70), transaction_id: id(75) },
      ]);
      expect(await query("select import_id from blocked_import_ids")).toEqual([]);
    },
  );

  it("blocks an import a member unmatched and then deleted since the last run (R3)", async () => {
    const { ynab, run, query } = await setup();
    const base = ynab.state.full;
    const matched = { ...entered, import_id: later, matched_transaction_id: id(70) };
    const partner = { ...theImport, matched_transaction_id: id(75), deleted: true };
    ynab.state.full = withRows(base, [matched]);
    ynab.state.history = [partner] as unknown as TransactionDetail[];
    expect((await run()).code).toBe(0);
    ynab.state.knowledge = 8;
    const deleted = { ...theImport, deleted: true };
    ynab.state.full = withRows(base, [entered]);
    ynab.state.delta = { id: planId, transactions: [entered, deleted] } as unknown as PlanDetail;
    ynab.state.history = [deleted] as unknown as TransactionDetail[];
    expect((await run({})).code).toBe(0);
    expect(await query("select id from matched_partners")).toEqual([]);
    expect(await query("select import_id from blocked_import_ids")).toEqual([{ import_id: later }]);
  });

  it("refuses a run whose history was read at another server knowledge, writing nothing", async () => {
    const { ynab, run, query } = await setup();
    ynab.state.historyKnowledge = 8;
    const result = await run();
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/changed while the plan was read.*run again/);
    expect(await query("select id from plans")).toEqual([]);
  });

  it("leaves the plan and its server knowledge as they were when an Action is refused (US2-AS5)", async () => {
    const { ynab, run, query } = await setup();
    await run();
    ynab.state.knowledge = 8;
    // The whole plan is the current state a re-run maps; the delta adds only its deletions.
    ynab.state.full = {
      ...ynab.state.full,
      transactions: [
        ...(ynab.state.full.transactions ?? []),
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

describe("a plan its owner deleted or handed over since (feature 004, US4, R8, R9)", () => {
  /** Sends an Action of the plan's owner, as the app would. */
  const send = async <I>(
    db: Awaited<ReturnType<typeof setup>>["db"],
    action: Action<never, I>,
    input: unknown,
  ) => {
    const envelope = { operationId: id(++next), planId, actor: owner, input };
    const result = await applyAction(
      db,
      action,
      planStateLoader(() => now) as Parameters<typeof applyAction<never, I>>[2],
      envelope,
    );
    if (!result.ok) throw new Error(result.error.message);
  };

  it("is neither migrated nor reconciled while deleted: each exits 1 and says why", async () => {
    const { ynab, run, query, db } = await setup();
    await run();
    await send(db, deletePlan, { at: now.toISOString() });
    const operations = await query("select id from operations");
    const refused = { code: 1, stdout: "", stderr: expect.stringContaining("deleted") as string };
    expect(await run({})).toEqual(refused);
    expect(await query("select id from operations")).toEqual(operations);
    // Whether the export, the last run and YNAB agree or not: the deletion is said first (T018).
    for (const [exported, current] of [
      [7, 7],
      [8, 8],
      [6, 7],
    ] as const) {
      ynab.state.knowledge = current;
      const exportDir = await exportFolder(exported);
      expect(
        await reconcileCommand(
          { ynabPlanId: planId, exportDir },
          { reader: ynab.reader, db, clock: () => now },
        ),
      ).toEqual(refused);
    }
  });

  it("keeps its new owner through a later run", async () => {
    const { run, query, db } = await setup();
    await run();
    const ben = id(3);
    await applyAction(db, createPerson, () => Promise.resolve(null), {
      operationId: id(++next),
      planId: null,
      actor: ben,
      input: { personId: ben, displayName: "Ben" },
    });
    await send(db, addMember, { personId: ben });
    await send(db, transferPlanOwnership, { personId: ben });
    expect((await run({})).code).toBe(0);
    expect(await query("select owner_id from plans")).toEqual([{ owner_id: ben }]);
    expect(await query("select person_id from plan_members")).toEqual([{ person_id: owner }]);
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
  it("exits 2 for a plan id YNAB does not know, whatever its form", async () => {
    const { db, ynab } = await setup();
    const exportDir = await exportFolder(7);
    for (const ynabPlanId of ["typo", "0195c5a0-0000-7000-8000-0000000000ff"])
      expect(
        await reconcileCommand(
          { ynabPlanId, exportDir },
          {
            reader: {
              ...ynab.reader,
              plan: () => Promise.reject(new YnabApiError("404.2", "Resource not found")),
            },
            db,
            clock: () => now,
          },
        ),
      ).toEqual({ code: 2, stdout: "", stderr: "Resource not found" });
  });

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

  // Feature 004, R13: what no API read brings, for the owner to do.
  const byHandLine =
    "by hand at cutover (YNAB's API publishes none of it): pair each loan with its category after the last run, enter the expected income, order and star the accounts, save the views again";
  const rulesLine =
    "rules: 0 implied (YNAB's API publishes no CONTAINS rule, hand-made IS rule or \"don't rename\" setting: copy them from Manage Payees at cutover)";

  it("prints the unread partners and the implied rules beside the differences (R13)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining(["partners: 0 unread", rulesLine, byHandLine]),
    );
  });

  it("refuses to judge when YNAB's history moved since the export (exit 3)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    ynab.state.historyKnowledge = 8;
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7) },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.code).toBe(3);
    expect(result.stderr).toMatch(/changed since the export/);
  });

  it("re-sends every import id with --resend-imports, and prints what it would create (US9-AS2)", async () => {
    const { ynab, run, db } = await setup();
    await run();
    // A deleted import YNAB lists only after the migration ran: nothing blocks it here.
    ynab.state.history = [
      tx(61, 30, -5_000, { import_id: "YNAB:-5000:2026-11-02:1", deleted: true }),
    ] as unknown as TransactionDetail[];
    const result = await reconcileCommand(
      { ynabPlanId: planId, exportDir: await exportFolder(7), resendImports: true },
      { reader: ynab.reader, db, clock: () => now },
    );
    expect(result.stdout.split("\n")).toEqual(
      expect.arrayContaining([
        `2026-11, import ${id(30)} YNAB:-5000:2026-11-02:1, resent, duplicate, created`,
        "imports resent: 1",
      ]),
    );
    expect(result.code).toBe(1);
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
