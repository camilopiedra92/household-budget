import {
  applyAutoAssign,
  assign,
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  planReset,
  updateAccount,
  reconcileAccount,
  recordTransaction,
  redoOperation,
  setTarget,
  undoOperation,
  updateTransaction,
  type Action,
  type PlanState,
} from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applyAction, type Envelope } from "./apply.ts";
import { planStateLoader, readPlanState, undoStateLoader } from "./load.ts";
import { freshDatabase } from "./testing.ts";

/** Synthetic ids only (constitution VII). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const person = uuid(1);
const plan = uuid(2);
const checking = uuid(10);
const food = uuid(21);
const at = "2026-12-12T15:00:00.000Z";
const clock = () => new Date(at);
let opCounter = 5000;
const nextOp = () => uuid(++opCounter);

async function setup() {
  const database = await freshDatabase();
  await database.client.query("insert into persons (id, display_name) values ($1, 'Ana')", [
    person,
  ]);
  const send = async <S, I>(
    action: Action<S, I>,
    load: (c: () => Date) => Parameters<typeof applyAction<S, I>>[2],
    input: unknown,
    extra: Partial<Envelope> = {},
  ) => {
    const envelope: Envelope = {
      operationId: nextOp(),
      planId: plan,
      actor: person,
      input,
      ...extra,
    };
    const result = await applyAction(database.db, action, load(clock), envelope);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.code} ${result.error.message}`);
    return envelope.operationId;
  };
  const ok = <I>(action: Action<PlanState, I>, input: unknown, extra: Partial<Envelope> = {}) =>
    send(action, planStateLoader, input, extra);
  const undo = (target: string) => send(undoOperation, undoStateLoader, { target });
  const redo = (target: string) => send(redoOperation, undoStateLoader, { target });
  await applyAction(database.db, createPlan, () => Promise.resolve(null), {
    operationId: nextOp(),
    planId: plan,
    actor: person,
    input: {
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
    },
  });
  await ok(createAccount, {
    accountId: checking,
    name: "Checking",
    type: "checking",
    transferPayeeId: uuid(12),
  });
  await ok(createCategoryGroup, { groupId: uuid(20), name: "Needs" });
  await ok(createCategory, { categoryId: food, groupId: uuid(20), name: "Food" });
  const facts = () => readPlanState(database.db, plan);
  return { ...database, ok, undo, redo, facts };
}

const entry = (n: number) => ({
  transactionId: uuid(n),
  accountId: checking,
  date: "2026-12-10",
  amount: -10_000,
  categoryId: food,
  cleared: "uncleared",
  approved: true,
});

describe("undo and redo through the store (T041, research R10)", () => {
  it("undoes and redoes a step, its recorded priors read back as rows (US6-AS1, US6-AS4)", async () => {
    const { ok, undo, redo, facts } = await setup();
    const before = await facts();
    const assigned = await ok(assign, {
      categoryId: food,
      month: "2026-12",
      amount: 50_000,
      movementId: uuid(40),
      movedAt: at,
    });
    const after = await facts();
    const undone = await undo(assigned);
    expect(await facts()).toEqual(before);
    await redo(undone);
    expect(await facts()).toEqual(after);
  });

  it("undoes and redoes an auto-assign and a Plan Reset, their groups and movements with them (feature 005, US1-AS1 to AS3)", async () => {
    const { ok, undo, redo, facts, client } = await setup();
    await ok(recordTransaction, { ...entry(90), amount: 100_000, categoryId: uuid(31) });
    await ok(setTarget, {
      categoryId: food,
      kind: "neededForSpending",
      amount: 60_000,
      cadence: 1,
      cadenceFrequency: 1,
      day: null,
      wholeAmount: false,
      month: "2026-12",
    });
    const recorded = async () =>
      (
        await client.query(
          "select id from money_movement_groups union all select id from money_movements order by id",
        )
      ).rows;
    const steps = [
      () =>
        ok(applyAutoAssign, {
          month: "2026-12",
          option: "underfunded",
          scope: { kind: "month" },
          groupId: uuid(70),
          movementIds: [uuid(71)],
          createdAt: at,
        }),
      () => ok(planReset, { groupId: uuid(72), movementIds: [uuid(73)], createdAt: at }),
    ];
    for (const step of steps) {
      const before = [await facts(), await recorded()];
      const id = await step();
      const after = [await facts(), await recorded()];
      expect(after[1]).toHaveLength((before[1] as unknown[]).length + 2);
      const undone = await undo(id);
      expect([await facts(), await recorded()]).toEqual(before);
      await redo(undone);
      expect([await facts(), await recorded()]).toEqual(after);
    }
  });

  it("undoes a bulk step's operations last first, as one step (US6-AS2)", async () => {
    const { ok, undo, facts, client } = await setup();
    const before = await facts();
    const group = uuid(50);
    await ok(recordTransaction, entry(100), { groupId: group });
    await ok(updateTransaction, { transactionId: uuid(100), memo: "edited" }, { groupId: group });
    await undo(group);
    expect(await facts()).toEqual(before);
    const recorded = await client.query<{ undoes: string | null; sequence: number }>(
      "select undoes, sequence from operations where plan_id = $1 order by sequence",
      [plan],
    );
    expect(recorded.rows.at(-1)?.undoes).toBe(group);
    expect(recorded.rows.map((r) => r.sequence)).toEqual(recorded.rows.map((_, i) => i + 1));
  });

  it("compares a recorded prior as its type, a timestamp in ISO form (T041)", async () => {
    const { ok, undo, facts, db } = await setup();
    await ok(reconcileAccount, {
      accountId: checking,
      adjustmentTransactionId: uuid(60),
      adjustmentPayeeId: uuid(61),
      reconciledAt: at,
      bankBalance: 0,
    });
    const before = await facts();
    // The rename's prior holds lastReconciledAt as Postgres wrote it.
    const renamed = await ok(updateAccount, { accountId: checking, name: "Everyday" });
    // Postgres hands it back as 2026-12-12 15:00:00+00; undo compares it as the ontology does.
    const loaded = await db.transaction((tx) =>
      undoStateLoader(clock)(tx, {
        operationId: nextOp(),
        planId: plan,
        actor: person,
        input: { target: renamed },
      }),
    );
    expect(loaded.history[0]?.changes[0]?.prior).toMatchObject({ lastReconciledAt: at });
    await undo(renamed);
    expect(await facts()).toEqual(before);
  });

  it("undoes a step again once its undo was redone (undo.done follows the chain)", async () => {
    const { ok, undo, redo, facts } = await setup();
    const entered = await ok(recordTransaction, entry(102));
    const after = await facts();
    const undone = await undo(entered);
    await redo(undone);
    expect(await facts()).toEqual(after);
    await undo(entered);
    await expect(undo(entered)).rejects.toThrow("undo.done");
  });

  it("undoes a step whose timestamp came in another valid form (T043 F1)", async () => {
    for (const movedAt of ["2026-12-12T15:00:00Z", "2026-12-12T10:00:00.000-05:00"]) {
      const { ok, undo, facts } = await setup();
      const before = await facts();
      const assigned = await ok(assign, {
        categoryId: food,
        month: "2026-12",
        amount: 50_000,
        movementId: uuid(40),
        movedAt,
      });
      await undo(assigned);
      expect(await facts()).toEqual(before);
    }
  });

  it("refuses, as missing, an operation of no plan (T043 re-check)", async () => {
    const { client, undo } = await setup();
    // A person's own operation: no plan, so no place in one.
    await client.query(
      `insert into operations (id, plan_id, action, actor, input, changes, applied_at)
         values ($1, null, 'createPerson', $2, '{}', '[]', now())`,
      [uuid(77), person],
    );
    await expect(undo(uuid(77))).rejects.toThrow("undoOperation: ref.missing");
  });

  it("refuses an undo once another step changed what it did (US6-AS3)", async () => {
    const { ok, undo } = await setup();
    const entered = await ok(recordTransaction, entry(101));
    await ok(updateTransaction, { transactionId: uuid(101), memo: "since" });
    await expect(undo(entered)).rejects.toThrow("undo.changed");
  });
});
