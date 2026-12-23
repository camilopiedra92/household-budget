import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { redoOperation, schemaOf, undoOperation } from "@ynab-v2/domain";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, describe, expect, it, onTestFinished } from "vitest";
import { applyAction } from "./apply.ts";
import { loadPlanFacts, undoStateLoader } from "./load.ts";

const folder = path.join(import.meta.dirname, "..", "drizzle");
const files = readdirSync(folder)
  .filter((f) => f.endsWith(".sql"))
  .sort();

// Booted once, at import, outside every test's timeout (as testing.ts does): a boot takes ~400 ms and
// a clone ~70 (measured 2026-12-22), and a boot in each test left the first ones past their 5 s
// budget on a loaded machine.
const empty = await PGlite.create();
afterAll(() => empty.close());

/** A database with no tables, for one test. */
async function emptyDatabase(): Promise<PGlite> {
  const client = await empty.clone();
  // PGlite types clone() as its interface; it returns PGlite.create(), the class drizzle takes.
  if (!(client instanceof PGlite)) throw new Error("PGlite.clone() returned no PGlite");
  onTestFinished(() => client.close());
  return client;
}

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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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
    const client = await emptyDatabase();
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

describe("0019: one expected income for each plan (feature 004, US2-AS3, research R12)", () => {
  const person = uuid(9);
  const at = "2026-12-20T10:00:00.000Z";
  const row = (plan: number, month: string, amount: number) => ({
    planId: uuid(plan),
    month,
    amount,
  });
  type Change = Record<string, unknown>;
  const set = (plan: number, month: string, amount: number): Change => ({
    op: "insert",
    type: "ExpectedIncome",
    row: row(plan, month, amount),
  });
  const change = (plan: number, month: string, from: number, to: number): Change => ({
    op: "update",
    type: "ExpectedIncome",
    row: row(plan, month, to),
    prior: row(plan, month, from),
  });
  const clear = (plan: number, month: string, amount: number): Change => ({
    op: "delete",
    type: "ExpectedIncome",
    key: { planId: uuid(plan), month },
    prior: row(plan, month, amount),
  });

  /** A database upgraded from 0018 with each plan's stored figures and its recorded steps. */
  async function upgraded(plans: Record<number, { rows: [string, number][]; steps: Change[] }>) {
    const client = await emptyDatabase();
    await apply(client, (f) => f < "0019");
    await client.exec("SET session_replication_role = replica");
    for (const [n, { rows, steps }] of Object.entries(plans)) {
      await client.query(
        `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
         values ($1, 'Home', $2, 'COP', 2, $3, 'DD/MM/YYYY', '{}', 'UTC', '2026-01', '2026-12')`,
        [
          uuid(Number(n)),
          person,
          JSON.stringify({
            isoCode: "COP",
            decimalSeparator: ",",
            groupSeparator: ".",
            currencySymbol: "$",
            symbolFirst: true,
            displaySymbol: true,
          }),
        ],
      );
      for (const [month, amount] of rows)
        await client.query(`insert into expected_incomes values ($1, $2, $3)`, [
          uuid(Number(n)),
          month,
          amount,
        ]);
      for (const [i, step] of steps.entries())
        await client.query(
          `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence)
           values ($1, $2, 'setExpectedIncome', $3, '{}', $4, $5, $6)`,
          [uuid(Number(n) * 100 + i), uuid(Number(n)), person, JSON.stringify([step]), at, i + 1],
        );
    }
    await apply(client, (f) => f >= "0019");
    await client.exec("SET session_replication_role = origin");
    const db = drizzle({ client });
    let next = 9000;
    const undo = async (plan: number, step: number) => {
      const result = await applyAction(
        db,
        undoOperation,
        undoStateLoader(() => new Date(at)),
        {
          operationId: uuid(++next),
          planId: uuid(plan),
          actor: person,
          input: { target: uuid(plan * 100 + step) },
        },
      );
      return result.ok ? "applied" : result.error.code;
    };
    const incomeOf = async (plan: number) =>
      (await loadPlanFacts(db, uuid(plan))).expectedIncomes.map((e) => Number(e.amount));
    return { client, undo, incomeOf };
  }

  it("keeps the latest month's figure, a future one included, and leaves other plans theirs", async () => {
    const { incomeOf } = await upgraded({
      1: {
        rows: [
          ["2026-12", 5_000],
          ["2027-03", 7_000],
          ["2025-01", 9_000],
        ],
        steps: [],
      },
      2: { rows: [["2026-11", 4_000]], steps: [] },
      3: { rows: [], steps: [] },
    });
    expect([await incomeOf(1), await incomeOf(2), await incomeOf(3)]).toEqual([
      [7_000],
      [4_000],
      [],
    ]);
  });

  it("undoes the kept month's steps, and refuses another month's", async () => {
    const { undo, incomeOf } = await upgraded({
      1: {
        rows: [
          ["2026-11", 7_000],
          ["2026-12", 6_000],
        ],
        steps: [
          set(1, "2026-11", 7_000),
          set(1, "2026-12", 5_000),
          change(1, "2026-12", 5_000, 6_000),
        ],
      },
    });
    expect(await undo(1, 0)).toBe("undo.changed");
    expect(await undo(1, 2)).toBe("applied");
    expect(await incomeOf(1)).toEqual([5_000]);
    expect(await undo(1, 1)).toBe("applied");
    expect(await incomeOf(1)).toEqual([]);
  });

  it("undoes the clearing of another month only while the plan has no figure", async () => {
    const { undo, incomeOf } = await upgraded({
      1: { rows: [["2026-12", 5_000]], steps: [clear(1, "2026-11", 4_000)] },
      2: { rows: [], steps: [clear(2, "2026-11", 4_000)] },
    });
    expect(await undo(1, 0)).toBe("undo.changed");
    expect(await incomeOf(1)).toEqual([5_000]);
    expect(await undo(2, 0)).toBe("applied");
    expect(await incomeOf(2)).toEqual([4_000]);
  });

  it("undoes every step of a plan with no figure, back to its last month's first (T012)", async () => {
    const { undo, incomeOf } = await upgraded({
      1: {
        rows: [],
        steps: [
          set(1, "2026-11", 1_000),
          clear(1, "2026-11", 1_000),
          set(1, "2026-12", 5_000),
          clear(1, "2026-12", 5_000),
        ],
      },
    });
    expect(await undo(1, 3)).toBe("applied");
    expect(await incomeOf(1)).toEqual([5_000]);
    expect(await undo(1, 2)).toBe("applied");
    expect(await incomeOf(1)).toEqual([]);
    // A month before it is still another month's: its clearing alone comes back.
    expect(await undo(1, 1)).toBe("applied");
    expect(await incomeOf(1)).toEqual([1_000]);
    expect(await undo(1, 0)).toBe("undo.changed");
  });

  it("removes the month from the kept month's rows alone, and leaves every other change", async () => {
    const other = { op: "update", type: "MonthNote", row: { month: "2026-12" } };
    const { client } = await upgraded({
      1: {
        rows: [["2026-12", 6_000]],
        steps: [
          set(1, "2026-11", 1_000),
          change(1, "2026-12", 5_000, 6_000),
          clear(1, "2026-12", 6_000),
          other,
        ],
      },
    });
    const { rows } = await client.query<{ changes: unknown }>(
      "select changes from operations order by sequence",
    );
    const bare = (amount: number) => ({ planId: uuid(1), amount });
    expect(rows.map((r) => r.changes)).toEqual([
      [set(1, "2026-11", 1_000)],
      [{ op: "update", type: "ExpectedIncome", row: bare(6_000), prior: bare(5_000) }],
      [{ op: "delete", type: "ExpectedIncome", key: { planId: uuid(1) }, prior: bare(6_000) }],
      [other],
    ]);
  });
});

describe("0021: a place for every account (feature 004, FR-016, research R12)", () => {
  const person = uuid(9);
  const plan = uuid(1);
  const at = "2026-12-20T10:00:00.000Z";
  const account = (n: number, name: string, type = "checking", closed = false) => ({
    id: uuid(n),
    planId: plan,
    name,
    type,
    closed,
    note: null,
    lastReconciledAt: null,
    loanDetails: null,
    importSettings: null,
  });
  type Account = ReturnType<typeof account>;
  const inserted = (row: Account) => ({ op: "insert", type: "Account", row });
  const deleted = (prior: Account) => ({
    op: "delete",
    type: "Account",
    key: { id: prior.id },
    prior,
  });

  async function upgraded(
    accounts: Account[],
    steps: { action: string; changes: unknown; undoes?: number }[],
  ) {
    const client = await emptyDatabase();
    await apply(client, (f) => f < "0021");
    await client.exec("SET session_replication_role = replica");
    await client.query(
      `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
       values ($1, 'Home', $2, 'COP', 2, $3, 'DD/MM/YYYY', '{}', 'UTC', '2026-01', '2026-12')`,
      [
        plan,
        person,
        JSON.stringify({
          isoCode: "COP",
          decimalSeparator: ",",
          groupSeparator: ".",
          currencySymbol: "$",
          symbolFirst: true,
          displaySymbol: true,
        }),
      ],
    );
    for (const a of accounts)
      await client.query(
        `insert into accounts (id, plan_id, name, type, closed) values ($1, $2, $3, $4, $5)`,
        [a.id, a.planId, a.name, a.type, a.closed],
      );
    for (const [i, { action, changes, undoes }] of steps.entries())
      await client.query(
        `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence, undoes)
         values ($1, $2, $3, $4, '{}', $5, $6, $7, $8)`,
        [
          uuid(100 + i),
          plan,
          action,
          person,
          JSON.stringify(changes),
          at,
          i + 1,
          undoes === undefined ? null : uuid(100 + undoes),
        ],
      );
    await apply(client, (f) => f >= "0021");
    await client.exec("SET session_replication_role = origin");
    const db = drizzle({ client });
    let next = 9000;
    const run = async (action: typeof undoOperation, target: number) => {
      const operationId = uuid(++next);
      const result = await applyAction(
        db,
        action,
        undoStateLoader(() => new Date(at)),
        {
          operationId,
          planId: plan,
          actor: person,
          input: { target: uuid(target) },
        },
      );
      return result.ok ? next : result.error.code;
    };
    const facts = () => loadPlanFacts(db, plan);
    return { client, run, facts };
  }

  it("orders each section by name, then id, with no star", async () => {
    const { facts } = await upgraded(
      [
        account(10, "beta"),
        account(11, "Alpha", "savings"),
        account(12, "Zed", "creditCard"),
        account(13, "Amex", "lineOfCredit"),
        account(14, "House", "mortgage"),
        account(15, "Car", "otherAsset"),
        account(17, "Old", "cash", true),
        account(16, "Old", "cash", true),
      ],
      [],
    );
    const places = Object.fromEntries(
      (await facts()).accountPlaces.map((p) => [p.accountId, [p.sortOrder, p.starOrder]]),
    );
    expect(places).toEqual({
      [uuid(11)]: [0, null],
      [uuid(10)]: [1, null],
      [uuid(16)]: [2, null],
      [uuid(17)]: [3, null],
      [uuid(13)]: [0, null],
      [uuid(12)]: [1, null],
      [uuid(14)]: [0, null],
      [uuid(15)]: [0, null],
    });
  });

  it("undoes and redoes an account's creation from before, with its place", async () => {
    const live = account(10, "beta");
    const { run, facts } = await upgraded(
      [account(11, "Alpha"), live],
      [{ action: "createAccount", changes: [inserted(live)] }],
    );
    const before = await facts();
    const undone = await run(undoOperation, 100);
    expect((await facts()).accountPlaces.map((p) => p.accountId)).toEqual([uuid(11)]);
    await run(redoOperation, Number(undone));
    expect(await facts()).toEqual(before);
  });

  it("undoes a deletion from before, then the creation before it, and redoes both (R12)", async () => {
    const gone = account(10, "beta");
    const { run, facts } = await upgraded(
      [],
      [
        { action: "createAccount", changes: [inserted(gone)] },
        { action: "deleteAccount", changes: [deleted(gone)] },
      ],
    );
    const back = await run(undoOperation, 101);
    expect((await facts()).accountPlaces).toEqual([
      { accountId: gone.id, planId: plan, sortOrder: 0, starOrder: null },
    ]);
    const none = await run(undoOperation, 100);
    expect([(await facts()).accounts, (await facts()).accountPlaces]).toEqual([[], []]);
    await run(redoOperation, Number(none));
    expect(await run(redoOperation, Number(back))).toEqual(expect.any(Number));
    expect([(await facts()).accounts, (await facts()).accountPlaces]).toEqual([[], []]);
  });

  it("undoes the creation of an account whose deletion, undone before, was redone and undone again (T022)", async () => {
    const live = account(10, "beta");
    const { run, facts } = await upgraded(
      [account(11, "Alpha"), live],
      [
        { action: "createAccount", changes: [inserted(live)] },
        { action: "deleteAccount", changes: [deleted(live)] },
        { action: "undoOperation", changes: [inserted(live)], undoes: 1 },
      ],
    );
    const before = await facts();
    const redone = await run(redoOperation, 102);
    expect(redone).toEqual(expect.any(Number));
    // An undone step taken back by a redo is undone again by its own id.
    expect(await run(undoOperation, 101)).toEqual(expect.any(Number));
    expect(await facts()).toEqual(before);
    expect(await run(undoOperation, 100)).toEqual(expect.any(Number));
    expect((await facts()).accountPlaces.map((p) => p.accountId)).toEqual([uuid(11)]);
  });

  it("redoes a deletion undone before, and leaves every other change as it was", async () => {
    const live = account(10, "beta");
    const renamed = { op: "update", type: "Account", row: live, prior: live };
    const other = { op: "delete", type: "MonthNote", key: { month: "2026-12" } };
    const { client, run, facts } = await upgraded(
      [account(11, "Alpha"), live],
      [
        { action: "updateAccount", changes: [renamed, other] },
        { action: "deleteAccount", changes: [deleted(live)] },
        { action: "undoOperation", changes: [inserted(live)], undoes: 1 },
        { action: "createPerson", changes: {} },
      ],
    );
    const { rows } = await client.query<{ changes: unknown }>(
      "select changes from operations order by sequence",
    );
    expect([rows[0]?.changes, rows[3]?.changes]).toEqual([[renamed, other], {}]);
    expect(await run(redoOperation, 102)).toEqual(expect.any(Number));
    expect((await facts()).accountPlaces.map((p) => p.accountId)).toEqual([uuid(11)]);
  });
});

it("0022: gives every plan the four movable presets' places (feature 004, R7)", async () => {
  const client = await emptyDatabase();
  await apply(client, (f) => f < "0022");
  await client.exec("SET session_replication_role = replica");
  for (const n of [1, 2])
    await client.query(
      `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
       values ($1, 'Home', $2, 'USD', 2, '{}', 'DD/MM/YYYY', '{}', 'UTC', '2026-01', '2026-12')`,
      [uuid(n), uuid(9)],
    );
  await apply(client, (f) => f >= "0022");
  const { rows } = await client.query(
    "select plan_id, preset, sort_order from preset_view_places order by plan_id, sort_order",
  );
  expect(rows).toEqual(
    [1, 2].flatMap((n) =>
      ["underfunded", "overfunded", "moneyAvailable", "snoozed"].map((preset, sort_order) => ({
        plan_id: uuid(n),
        preset,
        sort_order,
      })),
    ),
  );
});

describe("0023: movements without the amount they left (feature 005, research R3)", () => {
  const [person, plan, group, food] = [uuid(9), uuid(1), uuid(2), uuid(3)];
  const at = "2026-12-20T10:00:00.000Z";
  const month = "2026-12";
  /** A movement into Food, or out of it, as an operation recorded it before. */
  const moved = (n: number, amount: number, left: number | null, inGroup: string | null) => ({
    op: "insert",
    type: "MoneyMovement",
    row: {
      id: uuid(n),
      planId: plan,
      month,
      fromCategoryId: amount < 0 ? food : null,
      toCategoryId: amount < 0 ? null : food,
      amount: Math.abs(amount),
      movedAt: at,
      note: null,
      groupId: inGroup,
      performedBy: person,
      source: inGroup === null ? "manual_assign" : "auto_assign_underfunded",
      assignedAfter: left,
    },
  });
  const grouped = (n: number) => ({
    op: "insert",
    type: "MoneyMovementGroup",
    row: { id: uuid(n), planId: plan, month, note: null, createdAt: at, performedBy: person },
  });
  const cell = { planId: plan, categoryId: food, month };
  const assigned = (amount: number, prior: number | null) => ({
    op: prior === null ? "insert" : "update",
    type: "Assignment",
    row: { ...cell, amount },
    ...(prior === null ? {} : { prior: { ...cell, amount: prior } }),
  });
  /** Food assigned 20 by hand, then 80 more by an auto-assign. */
  const steps = [
    { action: "assign", changes: [assigned(20_000, null), moved(40, 20_000, null, null)] },
    {
      action: "applyAutoAssign",
      changes: [grouped(50), assigned(100_000, 20_000), moved(51, 80_000, 100_000, uuid(50))],
    },
  ];
  /** That auto-assign undone the way it was before: by a group of opposite movements. */
  const oldUndo = {
    action: "undoOperation",
    undoes: 1,
    changes: [grouped(60), assigned(20_000, 100_000), moved(61, -80_000, 20_000, uuid(60))],
  };

  async function upgraded(
    recorded: readonly { action: string; changes: unknown; undoes?: number }[],
    left: number,
  ) {
    const client = await emptyDatabase();
    await apply(client, (f) => f < "0023");
    await client.exec("SET session_replication_role = replica");
    await client.query(
      `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
       values ($1, 'Home', $2, 'COP', 2, $3, 'DD/MM/YYYY', '{}', 'UTC', '2026-01', '2026-12')`,
      [
        plan,
        person,
        JSON.stringify({
          isoCode: "COP",
          decimalSeparator: ",",
          groupSeparator: ".",
          currencySymbol: "$",
          symbolFirst: true,
          displaySymbol: true,
        }),
      ],
    );
    await client.exec(`
      insert into category_groups (id, plan_id, name, hidden, sort_order, kind, deleted)
        values ('${group}', '${plan}', 'Needs', false, 0, 'standard', false);
      insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted)
        values ('${food}', '${plan}', '${group}', 'Food', false, 0, 'standard', false);
      insert into assignments (plan_id, category_id, month, amount)
        values ('${plan}', '${food}', '${month}', ${String(left)});
    `);
    for (const [i, { action, changes, undoes }] of recorded.entries()) {
      await client.query(
        `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence, undoes)
         values ($1, $2, $3, $4, '{}', $5, $6, $7, $8)`,
        [
          uuid(100 + i),
          plan,
          action,
          person,
          JSON.stringify(changes),
          at,
          i + 1,
          undoes === undefined ? null : uuid(100 + undoes),
        ],
      );
      if (!Array.isArray(changes)) continue;
      for (const c of changes as (ReturnType<typeof moved> | ReturnType<typeof grouped>)[]) {
        if (c.op !== "insert") continue;
        if (c.type === "MoneyMovementGroup")
          await client.query(
            `insert into money_movement_groups (id, plan_id, month, created_at, performed_by) values ($1, $2, $3, $4, $5)`,
            [c.row.id, plan, month, at, person],
          );
        if (c.type === "MoneyMovement") {
          const m = (c as ReturnType<typeof moved>).row;
          await client.query(
            `insert into money_movements (id, plan_id, month, from_category_id, to_category_id, amount, moved_at, group_id, performed_by, source, assigned_after)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              m.id,
              plan,
              month,
              m.fromCategoryId,
              m.toCategoryId,
              m.amount,
              at,
              m.groupId,
              person,
              m.source,
              m.assignedAfter,
            ],
          );
        }
      }
    }
    await apply(client, (f) => f >= "0023");
    await client.exec("SET session_replication_role = origin");
    const db = drizzle({ client });
    let next = 9000;
    const run = async (action: typeof undoOperation, target: number) => {
      const result = await applyAction(
        db,
        action,
        undoStateLoader(() => new Date(at)),
        {
          operationId: uuid(++next),
          planId: plan,
          actor: person,
          input: { target: uuid(target) },
        },
      );
      return result.ok ? next : result.error.code;
    };
    const held = async () => {
      const facts = await loadPlanFacts(db, plan);
      const { rows } = await client.query<{ id: string }>(
        "select id from money_movements order by id",
      );
      return { assigned: facts.assignments.map((a) => a.amount), moves: rows.map((r) => r.id) };
    };
    return { client, run, held };
  }

  it("keeps every movement, and each step recorded before is undone and redone (US1-AS6)", async () => {
    const { run, held } = await upgraded(steps, 100_000);
    const before = { assigned: [100_000], moves: [uuid(40), uuid(51)] };
    expect(await held()).toEqual(before);
    const auto = await run(undoOperation, 101);
    expect(await held()).toEqual({ assigned: [20_000], moves: [uuid(40)] });
    const manual = await run(undoOperation, 100);
    expect(await held()).toEqual({ assigned: [], moves: [] });
    await run(redoOperation, Number(manual));
    await run(redoOperation, Number(auto));
    expect(await held()).toEqual(before);
  });

  it("redoes an auto-assign undone before, its reversing movements gone (US1-AS7)", async () => {
    const { run, held } = await upgraded([...steps, oldUndo], 20_000);
    expect((await held()).moves).toEqual([uuid(40), uuid(51), uuid(61)]);
    expect(await run(redoOperation, 102)).toEqual(expect.any(Number));
    expect(await held()).toEqual({ assigned: [100_000], moves: [uuid(40), uuid(51)] });
  });

  it("takes only that key from the log, in rows and priors, and leaves the rest as it was", async () => {
    const { row, ...rest } = moved(70, 5_000, 25_000, null);
    const { assignedAfter, ...bare } = row;
    const other = { op: "delete", type: "MonthNote", key: { month }, prior: { assignedAfter } };
    const { client } = await upgraded(
      [
        {
          action: "x",
          changes: [
            { ...rest, op: "update", row: { id: row.id, note: "n" }, prior: row },
            { op: "delete", type: "MoneyMovement", key: { id: row.id }, prior: row },
            other,
          ],
        },
        { action: "createPerson", changes: {} },
        { action: "x", changes: [] },
      ],
      1_000,
    );
    const { rows } = await client.query<{ changes: unknown }>(
      "select changes from operations order by sequence",
    );
    expect(rows.map((r) => r.changes)).toEqual([
      [
        { ...rest, op: "update", row: { id: row.id, note: "n" }, prior: bare },
        { op: "delete", type: "MoneyMovement", key: { id: row.id }, prior: bare },
        other,
      ],
      {},
      [],
    ]);
  });
});

it("0024: a month an undo closed is open again (feature 005, US1-AS8, research R6)", async () => {
  const client = await emptyDatabase();
  await apply(client, (f) => f < "0024");
  await client.exec("SET session_replication_role = replica");
  const change = (row: string | undefined, prior: string | undefined) => ({
    op: "update",
    type: "Plan",
    row: row === undefined ? { dateFormat: "DD/MM/YYYY" } : { lastMonth: row },
    prior: { lastMonth: prior },
  });
  const plans: Record<number, { last: string; steps: unknown[] }> = {
    // March opened, then closed by an undo recorded before undo left months open.
    1: {
      last: "2026-12",
      steps: [[change("2027-03", "2026-12")], [change("2026-12", "2027-03")]],
    },
    // Closed the same way, then a nearer month opened.
    2: {
      last: "2027-02",
      steps: [[change("2026-12", "2027-03")], [change("2027-02", "2026-12")]],
    },
    // Never closed; other changes, and an operation with none.
    3: {
      last: "2027-01",
      steps: [
        [change("2027-01", "2026-12"), change(undefined, "2027-01")],
        [{ op: "insert", type: "MonthNote", row: { lastMonth: "2030-01" } }],
        {},
        [],
      ],
    },
    // Further than its log says, as a migration carries it.
    4: { last: "2027-06", steps: [[change("2027-03", "2026-12")]] },
    // A Fresh Start, logged under the plan it archives, inserts the new plan with its own month.
    5: {
      last: "2027-01",
      steps: [[{ op: "insert", type: "Plan", row: { lastMonth: "2027-04" } }]],
    },
  };
  for (const [n, { last, steps }] of Object.entries(plans)) {
    await client.query(
      `insert into plans (id, name, owner_id, currency, currency_decimals, currency_format, date_format, flag_names, time_zone, first_month, last_month)
       values ($1, $2, $3, 'COP', 2, '{}', 'DD/MM/YYYY', '{}', 'UTC', '2026-01', $4)`,
      [uuid(Number(n)), `P${n}`, uuid(9), last],
    );
    for (const [i, step] of steps.entries())
      await client.query(
        `insert into operations (id, plan_id, action, actor, input, changes, applied_at, sequence)
         values ($1, $2, 'x', $3, '{}', $4, now(), $5)`,
        [uuid(Number(n) * 100 + i), uuid(Number(n)), uuid(9), JSON.stringify(step), i + 1],
      );
  }
  await apply(client, (f) => f >= "0024");
  const { rows } = await client.query<{ last_month: string }>(
    "select last_month from plans order by name",
  );
  expect(rows.map((r) => r.last_month)).toEqual([
    "2027-03",
    "2027-03",
    "2027-01",
    "2027-06",
    "2027-01",
  ]);
});
