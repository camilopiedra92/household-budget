import {
  addMember,
  accountSections,
  applyAutoAssign,
  assign,
  createSavedView,
  moveAccount,
  moveView,
  viewOrder,
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  createScheduledTransaction,
  deleteScheduledTransaction,
  enterScheduledOccurrence,
  importTransactions,
  matchTransactions,
  rejectTransactions,
  unmatchTransaction,
  deleteCategory,
  deleteCategoryGroup,
  deleteTransaction,
  moveMoney,
  objectTypes,
  recordMoneyMovement,
  recordMoneyMovementGroup,
  recordTransaction,
  removeTarget,
  setMonthNote,
  setTarget,
  updatePlanSettings,
  updateScheduledTransaction,
  updateTransaction,
  upsertPayee,
  type Action,
  type ObjectTypeName,
  undoAutoAssign,
  type PlanState,
} from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applyAction, applyBatch, batchItem, type Envelope } from "./apply.ts";
import { freshDatabase } from "./testing.ts";
import { planStateLoader, findPlanState } from "./load.ts";
import { tableName } from "./schema.ts";

/** Synthetic ids only (constitution VII). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const person = uuid(1);
const plan = uuid(2);
const otherPlan = uuid(3);
const checking = uuid(10);
const savings = uuid(11);
const group = uuid(20);
const food = uuid(21);
const fun = uuid(22);
const otherFood = uuid(23);
const movedAt = "2026-12-12T15:00:00.000Z";
// 10:00 in Bogotá: today is 2026-12-12 in the plan's time zone.
const load = planStateLoader(() => new Date(movedAt));

let opCounter = 1000;
const nextOp = () => uuid(++opCounter);

async function setup() {
  const database = await freshDatabase();
  await database.client.query("insert into persons (id, display_name) values ($1, 'Ana')", [
    person,
  ]);
  const run = async <I>(
    action: Action<PlanState, I>,
    input: unknown,
    planId = plan,
    actor = person,
    operationId = nextOp(),
  ) => {
    const envelope: Envelope = { operationId, planId, actor, input };
    return applyAction(database.db, action, load, envelope);
  };
  const ok = async <I>(
    action: Action<PlanState, I>,
    input: unknown,
    planId = plan,
    actor = person,
  ) => {
    const result = await run(action, input, planId, actor);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.code} ${result.error.message}`);
    return result;
  };
  for (const [id, n] of [
    [plan, 30],
    [otherPlan, 40],
  ] as const) {
    const created = await applyAction(database.db, createPlan, () => Promise.resolve(null), {
      operationId: nextOp(),
      planId: id,
      actor: person,
      input: {
        planId: id,
        ownerId: person,
        name: "Home",
        currency: "COP",
        timeZone: "America/Bogota",
        firstMonth: "2026-12",
        dateFormat: "DD/MM/YYYY",
        internalGroupId: uuid(n),
        readyToAssignCategoryId: uuid(n + 1),
        uncategorizedCategoryId: uuid(n + 2),
      },
    });
    if (!created.ok) throw new Error(created.error.message);
  }
  await ok(createAccount, {
    accountId: checking,
    name: "Checking",
    type: "checking",
    transferPayeeId: uuid(12),
  });
  await ok(createAccount, {
    accountId: savings,
    name: "Savings",
    type: "savings",
    transferPayeeId: uuid(13),
  });
  await ok(createCategoryGroup, { groupId: group, name: "Needs" });
  await ok(createCategory, { categoryId: food, groupId: group, name: "Food" });
  await ok(createCategory, { categoryId: fun, groupId: group, name: "Fun" });
  await ok(createCategoryGroup, { groupId: uuid(24), name: "Needs" }, otherPlan);
  await ok(createCategory, { categoryId: otherFood, groupId: uuid(24), name: "Food" }, otherPlan);

  const counts = async () => {
    const out: Record<string, number> = {};
    for (const type of [...Object.keys(objectTypes), "Operation"] as ObjectTypeName[]) {
      const table = tableName(type);
      out[table] = Number(
        (await database.client.query<{ n: number }>(`select count(*)::int as n from ${table}`))
          .rows[0]?.n,
      );
    }
    return out;
  };
  return { ...database, run, ok, counts };
}

const tx = (n: number, extra: Record<string, unknown> = {}) => ({
  transactionId: uuid(n),
  accountId: checking,
  date: "2026-12-10",
  amount: -10_000,
  cleared: "uncleared",
  approved: true,
  ...extra,
});

describe("every Action through the store (T035)", () => {
  it("applies each Action's changes to the database, in an order its keys accept", async () => {
    const { ok, client } = await setup();
    await ok(recordTransaction, tx(100, { categoryId: food }));
    await ok(
      recordTransaction,
      tx(101, { transferAccountId: savings, transferTransactionId: uuid(102) }),
    );
    await ok(
      recordTransaction,
      tx(103, {
        amount: -30_000,
        subtransactions: [
          { subtransactionId: uuid(104), amount: -20_000, categoryId: fun },
          {
            subtransactionId: uuid(105),
            amount: -10_000,
            transferAccountId: savings,
            transferTransactionId: uuid(106),
          },
        ],
      }),
    );
    await ok(updateTransaction, { transactionId: uuid(102), amount: 70_000 });
    await ok(updateTransaction, {
      transactionId: uuid(103),
      subtransactions: [],
      categoryId: food,
    });
    await ok(deleteTransaction, { transactionId: uuid(101) });
    await ok(
      recordTransaction,
      tx(107, {
        amount: -3_000,
        subtransactions: [
          { subtransactionId: uuid(108), amount: -1_000, categoryId: fun },
          {
            subtransactionId: uuid(109),
            amount: -2_000,
            transferAccountId: savings,
            transferTransactionId: uuid(115),
          },
        ],
      }),
    );
    await ok(deleteTransaction, { transactionId: uuid(107) });
    await ok(assign, {
      categoryId: food,
      month: "2026-12",
      amount: 100_000,
      movementId: uuid(110),
      movedAt,
    });
    await ok(assign, {
      categoryId: food,
      month: "2026-12",
      amount: 80_000,
      movementId: uuid(111),
      movedAt,
    });
    await ok(moveMoney, {
      month: "2026-12",
      fromCategoryId: food,
      toCategoryId: fun,
      amount: 80_000,
      movementId: uuid(112),
      movedAt,
    });
    await ok(
      recordMoneyMovementGroup,
      { groupId: uuid(113), month: "2026-12", createdAt: movedAt },
      plan,
      `migration:ynab:${person}`,
    );
    await ok(
      recordMoneyMovement,
      {
        movementId: uuid(114),
        month: "2026-12",
        fromCategoryId: null,
        toCategoryId: fun,
        amount: 1_000,
        movedAt,
        source: "migration",
        groupId: uuid(113),
      },
      plan,
      `migration:ynab:${person}`,
    );
    await ok(setMonthNote, { month: "2026-12", note: "Trip" });
    await ok(setMonthNote, { month: "2026-12", note: "" });
    await ok(updatePlanSettings, { flagNames: { red: "Urgent" } });

    const rows = async (sql: string) => (await client.query<Record<string, unknown>>(sql)).rows;
    expect(await rows("select id from transactions order by id")).toEqual([
      { id: uuid(100) },
      { id: uuid(103) },
    ]);
    expect(await rows("select count(*)::int as n from subtransactions")).toEqual([{ n: 0 }]);
    expect(await rows(`select category_id, amount from assignments order by category_id`)).toEqual([
      { category_id: fun, amount: 80_000 },
    ]);
    expect(
      await rows("select source, amount from money_movements order by moved_at, amount"),
    ).toHaveLength(4);
    expect(await rows("select count(*)::int as n from month_notes")).toEqual([{ n: 0 }]);
    expect(await rows("select flag_names from plans where id = '" + plan + "'")).toEqual([
      { flag_names: { red: "Urgent" } },
    ]);
  });

  it("keeps both of two members' edits of an order in the log, the later winning (feature 004, EC)", async () => {
    const { ok, client, db } = await setup();
    const views = [uuid(200), uuid(201)] as const;
    for (const [n, viewId] of views.entries())
      await ok(createSavedView, { viewId, name: `View ${String(n)}`, categoryIds: [food] });
    const other = uuid(4);
    await client.query("insert into persons (id, display_name) values ($1, 'Luis')", [other]);
    await ok(addMember, { personId: other });
    // Each made offline, from the order both saw.
    await ok(moveAccount, { accountId: savings, afterAccountId: null });
    await ok(moveAccount, { accountId: checking, afterAccountId: null }, plan, other);
    await ok(moveView, { view: views[1], after: null });
    await ok(moveView, { view: "snoozed", after: null }, plan, other);
    const state = await findPlanState(db, plan, person, () => new Date(movedAt));
    if (state === null) throw new Error("the plan is stored");
    expect(accountSections(state).open.cash).toEqual([checking, savings]);
    expect(viewOrder(state).slice(0, 3)).toEqual(["overspent", "snoozed", views[1]]);
    const { rows } = await client.query(
      "select actor, action, input from operations where action like 'move%' order by sequence",
    );
    expect(rows).toEqual([
      { actor: person, action: "moveAccount", input: { accountId: savings, afterAccountId: null } },
      { actor: other, action: "moveAccount", input: { accountId: checking, afterAccountId: null } },
      { actor: person, action: "moveView", input: { view: views[1], after: null } },
      { actor: other, action: "moveView", input: { view: "snoozed", after: null } },
    ]);
  });

  it("leaves every table untouched and writes no Operation when an Action is refused (SC-008)", async () => {
    const { run, counts } = await setup();
    const before = await counts();
    const refusals: [Action<PlanState, never>, unknown, string, string?][] = [
      [
        recordTransaction as never,
        tx(200, { categoryId: food, amount: -10_005 }),
        "amount.precision",
      ],
      [
        recordTransaction as never,
        tx(201, { categoryId: food, date: "2026-12-13" }),
        "date.future",
      ],
      [
        recordTransaction as never,
        tx(202, { categoryId: food, transferAccountId: savings, transferTransactionId: uuid(203) }),
        "transfer.category",
      ],
      [
        recordTransaction as never,
        tx(204, {
          subtransactions: [
            { subtransactionId: uuid(205), amount: -1_000, categoryId: food },
            { subtransactionId: uuid(206), amount: -2_000, categoryId: fun },
          ],
        }),
        "split.sum",
      ],
      [
        assign as never,
        { categoryId: uuid(31), month: "2026-12", amount: 1_000, movementId: uuid(207), movedAt },
        "category.system",
      ],
      [
        recordMoneyMovement as never,
        {
          movementId: uuid(208),
          month: "2026-12",
          fromCategoryId: null,
          toCategoryId: food,
          amount: 1_000,
          movedAt,
          source: "manual_assign",
        },
        "actor.migrationOnly",
      ],
      [updatePlanSettings as never, { currency: "USD" }, "input.invalid"],
    ];
    for (const [action, input, code] of refusals) {
      expect(await run(action, input), code).toMatchObject({ ok: false, error: { code } });
    }
    expect(await counts()).toEqual(before);
  });

  it("answers a reference to another plan's entity exactly as a missing one (FR-004, US4-AS3)", async () => {
    const { run, counts } = await setup();
    const before = await counts();
    const foreign = await run(recordTransaction, tx(300, { categoryId: otherFood }));
    const missing = await run(recordTransaction, tx(301, { categoryId: uuid(999) }));
    expect(foreign).toMatchObject({
      ok: false,
      error: { code: "ref.missing", message: `no Category ${otherFood}` },
    });
    expect(missing).toMatchObject({
      ok: false,
      error: { code: "ref.missing", message: `no Category ${uuid(999)}` },
    });
    expect(await counts()).toEqual(before);
  });

  it("refuses a new row whose id is taken, in this plan or another, the same way (review F1)", async () => {
    const { run, counts } = await setup();
    await run(recordTransaction, tx(500, { categoryId: food }));
    const before = await counts();
    const again = await run(recordTransaction, tx(500, { categoryId: food }));
    const foreign = await run(createCategory, {
      categoryId: otherFood,
      groupId: group,
      name: "Other",
    });
    expect(again).toMatchObject({ ok: false, error: { code: "id.taken", message: "id taken" } });
    expect(foreign).toEqual({ ...again, operationId: foreign.operationId });
    expect(await counts()).toEqual(before);
    await run(upsertPayee, { payeeId: uuid(502), name: "Theirs" }, otherPlan);
    const beforePayee = await counts();
    expect(await run(upsertPayee, { payeeId: uuid(502), name: "x" })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
    expect(await counts()).toEqual(beforePayee);
  });

  it("refuses an operation id reused for another plan, Action, input or actor, revealing nothing (review F2)", async () => {
    const { run, counts } = await setup();
    const id = uuid(600);
    await run(upsertPayee, { payeeId: uuid(601), name: "Other plan payee" }, otherPlan, person, id);
    const before = await counts();
    for (const [action, input, planId, actor] of [
      [setMonthNote, { month: "2026-12", note: "x" }, plan, person],
      [upsertPayee, { payeeId: uuid(601), name: "Other plan payee" }, plan, person],
      [upsertPayee, { payeeId: uuid(601), name: "Renamed" }, otherPlan, person],
      [upsertPayee, { payeeId: uuid(601), name: "Other plan payee" }, otherPlan, uuid(2)],
    ] as const) {
      const result = await run(action as Action<PlanState, unknown>, input, planId, actor, id);
      expect(result).toEqual({
        ok: false,
        operationId: id,
        error: {
          code: "operation.reused",
          message: "this operation id was used for another request",
        },
      });
    }
    expect(await counts()).toEqual(before);
  });

  it("deletes a group whose only category was deleted (review F4)", async () => {
    const { ok, client } = await setup();
    await ok(createCategoryGroup, { groupId: uuid(700), name: "Trips" });
    await ok(createCategory, { categoryId: uuid(701), groupId: uuid(700), name: "Rome" });
    await ok(deleteCategory, { categoryId: uuid(701), movementIds: [], movedAt });
    await ok(deleteCategoryGroup, { groupId: uuid(700) });
    const rows = await client.query("select deleted, hidden from category_groups where id = $1", [
      uuid(700),
    ]);
    expect(rows.rows).toEqual([{ deleted: true, hidden: true }]);
  });

  it("applies a repeated operation id once (US4-AS5)", async () => {
    const { run, client } = await setup();
    const id = uuid(400);
    const first = await run(recordTransaction, tx(401, { categoryId: food }), plan, person, id);
    const again = await run(recordTransaction, tx(401, { categoryId: food }), plan, person, id);
    expect(first.ok && again.ok).toBe(true);
    expect(again).toEqual(first);
    expect((await client.query("select id from transactions")).rows).toHaveLength(1);
  });

  it("stores a target once under a repeated operation id, and removes it (T008)", async () => {
    const { run, client } = await setup();
    const id = uuid(800);
    const input = {
      categoryId: food,
      kind: "neededForSpending",
      amount: 600_000,
      cadence: 1,
      cadenceFrequency: 1,
      day: null,
      wholeAmount: false,
      month: "2026-12",
    };
    const first = await run(setTarget, input, plan, person, id);
    const again = await run(setTarget, input, plan, person, id);
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    const rows = await client.query("select category_id, created_on::text from targets");
    expect(rows.rows).toEqual([{ category_id: food, created_on: "2026-12-01" }]);
    expect(await run(removeTarget, { categoryId: food })).toMatchObject({ ok: true });
    expect((await client.query("select * from targets")).rows).toHaveLength(0);
  });

  it("stores a split schedule once under a repeated operation id, edits it and deletes it (T017)", async () => {
    const { run, ok, client } = await setup();
    const id = uuid(900);
    const input = {
      scheduledTransactionId: uuid(901),
      accountId: checking,
      frequency: "twiceAMonth",
      date: "2027-01-05",
      amount: -30_000,
      subtransactions: [
        { subtransactionId: uuid(902), amount: -20_000, categoryId: food },
        { subtransactionId: uuid(903), amount: -10_000, transferAccountId: savings },
      ],
    };
    const first = await run(createScheduledTransaction, input, plan, person, id);
    const again = await run(createScheduledTransaction, input, plan, person, id);
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    const schedules =
      "select date_first::text, date_next::text, frequency from scheduled_transactions";
    expect((await client.query(schedules)).rows).toEqual([
      { date_first: "2027-01-05", date_next: "2027-01-05", frequency: "twiceAMonth" },
    ]);
    const parts = "select id, payee_id from scheduled_subtransactions order by id";
    expect((await client.query(parts)).rows).toEqual([
      { id: uuid(902), payee_id: null },
      { id: uuid(903), payee_id: uuid(13) },
    ]);
    await ok(updateScheduledTransaction, { scheduledTransactionId: uuid(901), date: "2027-01-20" });
    expect((await client.query(schedules)).rows).toEqual([
      { date_first: "2027-01-20", date_next: "2027-01-20", frequency: "twiceAMonth" },
    ]);
    await ok(deleteScheduledTransaction, { scheduledTransactionId: uuid(901) });
    expect((await client.query("select * from scheduled_transactions")).rows).toHaveLength(0);
    expect((await client.query("select * from scheduled_subtransactions")).rows).toHaveLength(0);
  });

  it("enters a due occurrence once under a repeated operation id, and refuses it again (T020)", async () => {
    const { run, ok, client } = await setup();
    await ok(createScheduledTransaction, {
      scheduledTransactionId: uuid(910),
      accountId: checking,
      frequency: "monthly",
      date: "2026-12-10",
      amount: -80_000,
      categoryId: food,
    });
    const input = {
      scheduledTransactionId: uuid(910),
      occurrenceDate: "2026-12-10",
      transactionId: uuid(911),
      now: false,
    };
    const id = uuid(912);
    const first = await run(enterScheduledOccurrence, input, plan, person, id);
    const again = await run(enterScheduledOccurrence, input, plan, person, id);
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    const entered = "select date::text, approved, cleared from transactions";
    expect((await client.query(entered)).rows).toEqual([
      { date: "2026-12-10", approved: false, cleared: "uncleared" },
    ]);
    const next = "select date_next::text from scheduled_transactions";
    expect((await client.query(next)).rows).toEqual([{ date_next: "2027-01-10" }]);
    expect(
      await run(enterScheduledOccurrence, { ...input, transactionId: uuid(913) }),
    ).toMatchObject({ ok: false, error: { code: "schedule.stale" } });
  });

  it("applies an auto-assign once under a repeated operation id, and undoes it (T028)", async () => {
    const { run, ok, client } = await setup();
    await ok(recordTransaction, tx(950, { amount: 1_000_000, categoryId: uuid(31) }));
    await ok(setTarget, {
      categoryId: food,
      kind: "neededForSpending",
      amount: 600_000,
      cadence: 1,
      cadenceFrequency: 1,
      day: null,
      wholeAmount: false,
      month: "2026-12",
    });
    const input = {
      month: "2026-12",
      option: "underfunded",
      scope: { kind: "month" },
      groupId: uuid(951),
      movementIds: [uuid(952)],
      createdAt: movedAt,
    };
    const id = uuid(953);
    const first = await run(applyAutoAssign, input, plan, person, id);
    const again = await run(applyAutoAssign, input, plan, person, id);
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    const assigned = "select category_id, amount::int from assignments";
    expect((await client.query(assigned)).rows).toEqual([{ category_id: food, amount: 600_000 }]);
    const groups = "select count(*)::int as n from money_movement_groups";
    expect((await client.query(groups)).rows).toEqual([{ n: 1 }]);
    await ok(undoAutoAssign, {
      groupId: uuid(951),
      newGroupId: uuid(954),
      movementIds: [uuid(955)],
      createdAt: movedAt,
    });
    expect((await client.query(assigned)).rows).toEqual([]);
  });
});

describe("imports through the store (T015)", () => {
  const file = (first: number) => ({
    accountId: checking,
    includeBeforeReconciled: false,
    rows: [
      {
        transactionId: uuid(first),
        payeeId: uuid(first + 50),
        date: "2026-12-10",
        amount: -50_000,
        payeeText: "MARKET",
      },
      {
        transactionId: uuid(first + 1),
        payeeId: uuid(first + 51),
        date: "2026-12-11",
        amount: -7_000,
        payeeText: "KIOSK",
      },
    ],
  });
  /** The columns these tests read, as the database names them. */
  interface Row {
    id: string;
    transaction_id: string;
    amount: number;
    import_id: string | null;
    transfer_account_id: string | null;
  }
  const rows = async (client: Awaited<ReturnType<typeof setup>>["client"], table: string) =>
    (await client.query<Row>(`select * from ${table} order by 1`)).rows;

  it("round-trips an import, its match, unmatch, hand match, rejection and re-import", async () => {
    const { ok, client } = await setup();
    await ok(recordTransaction, tx(300, { date: "2026-12-03", amount: -50_000, categoryId: food }));
    await ok(importTransactions, file(400));
    const transactions = tableName("Transaction");
    const partners = tableName("MatchedPartner");
    const blocked = tableName("BlockedImportId");
    expect((await rows(client, partners)).map((r) => [r.id, r.transaction_id])).toEqual([
      [uuid(400), uuid(300)],
    ]);
    expect((await rows(client, transactions)).map((r) => [r.id, r.amount, r.import_id])).toEqual([
      [uuid(300), -50_000, "YNAB:-50000:2026-12-10:1"],
      [uuid(401), -7_000, "YNAB:-7000:2026-12-11:1"],
    ]);

    await ok(unmatchTransaction, { transactionId: uuid(300) });
    await ok(matchTransactions, {
      importedTransactionId: uuid(400),
      enteredTransactionId: uuid(300),
    });
    await ok(unmatchTransaction, { transactionId: uuid(300) });
    expect(await rows(client, partners)).toEqual([]);
    expect((await rows(client, transactions)).map((r) => [r.id, r.import_id])).toEqual([
      [uuid(300), null],
      [uuid(400), "YNAB:-50000:2026-12-10:1"],
      [uuid(401), "YNAB:-7000:2026-12-11:1"],
    ]);

    await ok(rejectTransactions, { transactionIds: [uuid(400)], blockedAt: movedAt });
    expect((await rows(client, blocked)).map((r) => r.import_id)).toEqual([
      "YNAB:-50000:2026-12-10:1",
    ]);
    await ok(importTransactions, file(500));
    expect((await rows(client, transactions)).map((r) => r.id)).toEqual([uuid(300), uuid(401)]);
  });

  it("applies a batch whose second item reuses the first's id all or nothing", async () => {
    const { db, client } = await setup();
    const envelope = (input: unknown): Envelope => ({
      operationId: nextOp(),
      planId: plan,
      actor: person,
      input,
    });
    const result = await applyBatch(db, [
      batchItem(importTransactions, load, envelope(file(600))),
      batchItem(recordTransaction, load, envelope(tx(600))),
    ]);
    expect(result).toMatchObject({ ok: false, index: 1 });
    expect(await rows(client, tableName("Transaction"))).toEqual([]);
    expect(
      await rows(client, tableName("Payee")).then((r) =>
        r.filter((p) => p.transfer_account_id === null),
      ),
    ).toEqual([]);
  });
});
