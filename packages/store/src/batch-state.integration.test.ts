import {
  assign,
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  deleteTransaction,
  moveMoney,
  planBulkEdit,
  recordMoneyMovement,
  recordTransaction,
  setMonthNote,
  updatePlanSettings,
  updateTransaction,
  type Action,
  type BulkStep,
  type PlanState,
} from "@ynab-v2/domain";
import { describe, expect, it, vi } from "vitest";
import { applyBatch, batchItem, type BatchItem, type Envelope } from "./apply.ts";
import { planStateLoader, readPlanState } from "./load.ts";
import { freshDatabase } from "./testing.ts";

/** Synthetic ids only (constitution VII). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const person = uuid(1);
const plan = uuid(2);
const checking = uuid(10);
const savings = uuid(11);
const food = uuid(21);
const fun = uuid(22);
const movedAt = "2026-12-12T15:00:00Z";
const load = planStateLoader(() => new Date("2026-12-12T15:00:00.000Z"));
const migration = `migration:ynab:${person}`;

let op = 5000;
const envelope = (input: unknown, actor = person): Envelope => ({
  operationId: uuid(++op),
  planId: plan,
  actor,
  input,
});
const step = <I>(action: Action<PlanState, I>, input: unknown, actor = person): BatchItem =>
  batchItem(action, load, envelope(input, actor));
const createPlanItem = batchItem(createPlan, () => Promise.resolve(null), {
  ...envelope({
    planId: plan,
    ownerId: person,
    name: "Home",
    currency: "COP",
    timeZone: "America/Bogota",
    firstMonth: "2026-12",
    dateFormat: "DD/MM/YYYY",
    internalGroupId: uuid(30),
    readyToAssignCategoryId: uuid(31),
    uncategorizedCategoryId: uuid(32),
  }),
});
const setupItems = [
  createPlanItem,
  step(createAccount, {
    accountId: checking,
    name: "Checking",
    type: "checking",
    transferPayeeId: uuid(12),
  }),
  step(createAccount, {
    accountId: savings,
    name: "Savings",
    type: "savings",
    transferPayeeId: uuid(13),
  }),
  step(createCategoryGroup, { groupId: uuid(20), name: "Needs" }),
  step(createCategory, { categoryId: food, groupId: uuid(20), name: "Food" }),
  step(createCategory, { categoryId: fun, groupId: uuid(20), name: "Fun" }),
];
const tx = (n: number, extra: Record<string, unknown> = {}) => ({
  transactionId: uuid(n),
  accountId: checking,
  date: "2026-12-10",
  amount: -10_000,
  cleared: "uncleared",
  approved: true,
  ...extra,
});

/** Rows in a stable order, keys sorted: the database returns rows in no promised order. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, canonical(v)]),
  );
}

describe("a batch's plan state (SC-006)", () => {
  it("gives each Action the state a fresh read of the database would", async () => {
    const database = await freshDatabase();
    await database.client.query("insert into persons (id, display_name) values ($1, 'Ana')", [
      person,
    ]);
    const probe: BatchItem = async (t) => {
      // Who asks and when are not stored: compare the rest.
      const state = Object.fromEntries(
        Object.entries(await load(t, envelope(null))).filter(
          ([k]) => k !== "today" && k !== "actor",
        ),
      );
      expect(canonical(state)).toEqual(canonical(await readPlanState(t, plan)));
      return { ok: true, operationId: uuid(9999), changes: [] };
    };
    const steps = [
      step(recordTransaction, tx(100, { categoryId: food, memo: "a" })),
      step(
        recordTransaction,
        tx(101, { transferAccountId: savings, transferTransactionId: uuid(102) }),
      ),
      step(
        recordTransaction,
        tx(103, {
          amount: -30_000,
          subtransactions: [
            { subtransactionId: uuid(104), amount: -20_000, categoryId: fun },
            { subtransactionId: uuid(105), amount: -10_000, categoryId: food },
          ],
        }),
      ),
      step(updateTransaction, { transactionId: uuid(102), amount: 70_000 }),
      step(updateTransaction, { transactionId: uuid(103), subtransactions: [], categoryId: food }),
      step(deleteTransaction, { transactionId: uuid(101) }),
      step(assign, {
        categoryId: food,
        month: "2027-02",
        amount: 100_000,
        movementId: uuid(110),
        movedAt,
      }),
      step(assign, {
        categoryId: food,
        month: "2027-02",
        amount: 0,
        movementId: uuid(111),
        movedAt,
      }),
      step(moveMoney, {
        month: "2026-12",
        fromCategoryId: null,
        toCategoryId: fun,
        amount: 5_000,
        movementId: uuid(112),
        movedAt,
      }),
      step(
        recordMoneyMovement,
        {
          movementId: uuid(114),
          month: "2026-12",
          fromCategoryId: null,
          toCategoryId: fun,
          amount: 1_000,
          movedAt,
          source: "migration",
        },
        migration,
      ),
      step(setMonthNote, { month: "2026-12", note: "Trip" }),
      step(updatePlanSettings, { flagNames: { red: "Urgent" } }),
    ];
    const result = await applyBatch(database.db, [
      ...setupItems,
      probe,
      ...steps.flatMap((s) => [s, probe]),
    ]);
    expect(result.ok).toBe(true);
  });

  it("reads the plan from the database once per batch, not once per Action", async () => {
    const database = await freshDatabase();
    await database.client.query("insert into persons (id, display_name) values ($1, 'Ana')", [
      person,
    ]);
    const assigns = Array.from({ length: 10 }, (_, n) =>
      step(assign, {
        categoryId: food,
        month: "2026-12",
        amount: (n + 1) * 1_000,
        movementId: uuid(200 + n),
        movedAt,
      }),
    );
    // drizzle runs a batch's queries on PGlite's transaction object: record what it is sent.
    const sent: string[] = [];
    const begin = database.client.transaction.bind(database.client);
    vi.spyOn(database.client, "transaction").mockImplementation((work) =>
      begin((t) => {
        const query = t.query.bind(t);
        t.query = ((
          sql: string,
          ...rest: Parameters<typeof query> extends [unknown, ...infer R] ? R : never
        ) => {
          sent.push(sql);
          return query(sql, ...rest);
        }) as typeof t.query;
        return work(t);
      }),
    );
    const result = await applyBatch(database.db, [...setupItems, ...assigns]);
    expect(result.ok).toBe(true);
    expect(sent.filter((sql) => sql.includes('from "transactions"'))).toHaveLength(1);
  });
});

describe("a bulk edit (US5, research R9)", () => {
  it("applies as one batch whose Operations share one group id", async () => {
    const database = await freshDatabase();
    await database.client.query("insert into persons (id, display_name) values ($1, 'Ana')", [
      person,
    ]);
    const recorded = [300, 301, 302].map((n) =>
      step(recordTransaction, tx(n, { approved: false })),
    );
    expect((await applyBatch(database.db, [...setupItems, ...recorded])).ok).toBe(true);
    const groupId = uuid(399);
    const asBatch = (steps: readonly BulkStep[]) =>
      steps.map((s) =>
        s((action, input) => batchItem(action, load, { ...envelope(input), groupId })),
      );
    const ids = [uuid(300), uuid(301), uuid(302)];
    const state = await database.db.transaction((t) => load(t, envelope(null)));
    const flagged = planBulkEdit(state, ids, { kind: "flag", flagColor: "red" });
    if ("code" in flagged) throw new Error(flagged.message);
    expect((await applyBatch(database.db, asBatch(flagged))).ok).toBe(true);
    const rows = await database.client.query<{ group_id: string | null }>(
      "select group_id from operations where action = 'updateTransaction'",
    );
    expect(rows.rows.map((r) => r.group_id)).toEqual([groupId, groupId, groupId]);
  });
});
