import {
  addMember,
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  deletePlan,
  freshStart,
  freshStartCarries,
  isoDate,
  monthFigures,
  recordTransaction,
  removeMember,
  restorePlan,
  undoOperation,
  type Action,
  type PlanState,
} from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applyAction, applyBatch, batchItem } from "./apply.ts";
import { freshDatabase } from "./testing.ts";
import {
  findPlanState,
  loadPlanFacts,
  migratedKnowledge,
  PlanDeleted,
  planStateLoader,
  readPlanState,
  undoStateLoader,
} from "./load.ts";

/** Synthetic ids only (constitution VII). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ana = uuid(1);
const ben = uuid(2);
const now = "2026-12-12T15:00:00.000Z";
const load = planStateLoader(() => new Date(now));
let op = 5000;

/** One person, Ana, owns two plans in two currencies (US3); Ben exists but owns none. */
async function setup() {
  const database = await freshDatabase();
  for (const [id, name] of [
    [ana, "Ana"],
    [ben, "Ben"],
  ] as const) {
    await database.client.query("insert into persons (id, display_name) values ($1, $2)", [
      id,
      name,
    ]);
  }
  const run = <I>(action: Action<PlanState, I>, planId: string, input: unknown, actor = ana) =>
    applyAction(database.db, action, load, {
      operationId: uuid(++op),
      planId,
      actor,
      input,
    });
  const ok = async <I>(action: Action<PlanState, I>, planId: string, input: unknown) => {
    const result = await run(action, planId, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.code}`);
  };
  /** A plan with one checking account and one category, all ids from its base number. */
  const plan = async (base: number, currency: string) => {
    const planId = uuid(base);
    const created = await applyAction(database.db, createPlan, () => Promise.resolve(null), {
      operationId: uuid(++op),
      planId,
      actor: ana,
      input: {
        planId,
        ownerId: ana,
        name: currency,
        currency,
        timeZone: "America/Bogota",
        firstMonth: "2026-12",
        dateFormat: "DD/MM/YYYY",
        internalGroupId: uuid(base + 1),
        readyToAssignCategoryId: uuid(base + 2),
        uncategorizedCategoryId: uuid(base + 3),
      },
    });
    if (!created.ok) throw new Error(created.error.code);
    await ok(createAccount, planId, {
      accountId: uuid(base + 4),
      name: "Checking",
      type: "checking",
      transferPayeeId: uuid(base + 5),
    });
    await ok(createCategoryGroup, planId, { groupId: uuid(base + 6), name: "Needs" });
    await ok(createCategory, planId, {
      categoryId: uuid(base + 7),
      groupId: uuid(base + 6),
      name: "Food",
    });
    return { planId, account: uuid(base + 4), food: uuid(base + 7) };
  };
  const spend = (p: { planId: string; account: string; food: string }, n: number, amount: number) =>
    run(recordTransaction, p.planId, {
      transactionId: uuid(n),
      accountId: p.account,
      date: "2026-12-10",
      amount,
      categoryId: p.food,
      cleared: "uncleared",
      approved: true,
    });
  return { database, run, ok, plan, spend };
}

describe("plans are isolated, and membership is the owner's (US3, T038)", () => {
  it("keeps a COP plan's and an EUR plan's facts and figures apart (US3-AS1)", async () => {
    const { database, plan, spend } = await setup();
    const cop = await plan(100, "COP");
    const eur = await plan(200, "EUR");
    expect((await spend(cop, 300, -50_000)).ok).toBe(true);
    expect((await spend(eur, 301, -7_000)).ok).toBe(true);
    const figuresOf = async (p: { planId: string; food: string }) => {
      const facts = await loadPlanFacts(database.db, p.planId);
      const december = monthFigures(facts, isoDate("2026-12-12")).months.find(
        (m) => m.month === "2026-12",
      );
      return {
        transactions: facts.transactions.map((t) => t.id),
        food: december?.categories.get(p.food)?.activity,
      };
    };
    expect(await figuresOf(cop)).toEqual({ transactions: [uuid(300)], food: -50_000 });
    expect(await figuresOf(eur)).toEqual({ transactions: [uuid(301)], food: -7_000 });
    // A fact of one plan cannot reference another plan's category.
    expect(await spend({ ...cop, food: eur.food }, 302, -1_000)).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("records a member in the plan the owner chose, and only there (US3-AS2)", async () => {
    const { database, run, plan } = await setup();
    const home = await plan(100, "COP");
    const trip = await plan(200, "EUR");
    expect((await run(addMember, home.planId, { personId: ben })).ok).toBe(true);
    const members = async (planId: string) =>
      (
        await database.db.transaction((tx) =>
          load(tx, { operationId: uuid(1), planId, actor: ana, input: null }),
        )
      ).members;
    expect(await members(home.planId)).toEqual([{ planId: home.planId, personId: ben }]);
    expect(await members(trip.planId)).toEqual([]);
  });

  it("refuses membership changes from a member who is not the owner (US3-AS3)", async () => {
    const { run, plan } = await setup();
    const home = await plan(100, "COP");
    expect((await run(addMember, home.planId, { personId: ben })).ok).toBe(true);
    expect(await run(removeMember, home.planId, { personId: ben }, ben)).toMatchObject({
      ok: false,
      error: { code: "membership.notOwner" },
    });
  });

  it("lets the owner remove a member and add them again, leaving one membership", async () => {
    const { database, run, plan } = await setup();
    const home = await plan(100, "COP");
    for (const action of [addMember, removeMember, addMember]) {
      expect((await run(action, home.planId, { personId: ben })).ok).toBe(true);
    }
    const { rows } = await database.client.query("select person_id from plan_members");
    expect(rows).toEqual([{ person_id: ben }]);
  });

  it("refuses a person who does not exist, without saying more", async () => {
    const { run, plan } = await setup();
    const home = await plan(100, "COP");
    expect(await run(addMember, home.planId, { personId: uuid(999) })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("holds every amount to its own plan's precision (US3-AS4)", async () => {
    const { plan, spend } = await setup();
    // JPY has no minor unit, so 10.50 does not fit; in EUR it does.
    const yen = await plan(100, "JPY");
    const eur = await plan(200, "EUR");
    expect(await spend(yen, 300, -10_500)).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
    expect((await spend(yen, 301, -11_000)).ok).toBe(true);
    expect((await spend(eur, 302, -10_500)).ok).toBe(true);
  });
});

describe("a Fresh Start through the store (T044, US7)", () => {
  it("writes the new plan, archives the old one, and a later write in the batch sees the old plan only", async () => {
    const { database, plan } = await setup();
    const home = await plan(100, "COP");
    const state = await database.db.transaction((tx) =>
      load(tx, { operationId: uuid(1), planId: home.planId, actor: ana, input: null }),
    );
    const carries = freshStartCarries(state);
    let n = 900;
    const ids = Object.fromEntries(carries.rows.map((id) => [id, uuid(n++)]));
    const input = {
      newPlanId: uuid(899),
      name: "Home again",
      ids,
      startingBalanceIds: Object.fromEntries(carries.openAccounts.map((id) => [id, uuid(n++)])),
      startingBalancePayeeId: uuid(n++),
    };
    const envelope = (operationId: string, payload: unknown) => ({
      operationId,
      planId: home.planId,
      actor: ana,
      input: payload,
    });
    let seen: PlanState | undefined;
    const result = await applyBatch(database.db, [
      batchItem(freshStart, load, envelope(uuid(++op), input)),
      // The old plan stays fully usable (US7-AS2), in the same batch too.
      batchItem(
        recordTransaction,
        load,
        envelope(uuid(++op), {
          transactionId: uuid(898),
          accountId: home.account,
          date: "2026-12-10",
          amount: -1_000,
          categoryId: home.food,
          cleared: "uncleared",
          approved: true,
        }),
      ),
      // What the next Action in the batch is handed: the old plan, as stored.
      async (tx) => {
        seen = await load(tx, envelope(uuid(++op), null));
        return { ok: true, operationId: uuid(op), changes: [] };
      },
    ]);
    expect(result).toMatchObject({ ok: true });
    expect(seen).toEqual(
      await database.db.transaction((tx) => load(tx, envelope(uuid(++op), null))),
    );
    const archived = await readPlanState(database.db, home.planId);
    expect(archived.plan.name).toBe("COP (Archived on 2026-12-12)");
    expect(archived.accounts).toHaveLength(1);
    expect(archived.transactions.map((t) => t.id)).toEqual([uuid(898)]);
    const fresh = await readPlanState(database.db, uuid(899));
    expect(fresh.plan).toMatchObject({ name: "Home again", ownerId: ana, currency: "COP" });
    expect(fresh.accounts.map((a) => a.id)).toEqual([ids[home.account]]);
    expect(fresh.transactions).toEqual([
      expect.objectContaining({ accountId: ids[home.account], amount: 0, cleared: "cleared" }),
    ]);
  });
});

describe("a deleted plan through the store (feature 004, US4, FR-011, research R8)", () => {
  const at = now;
  async function deleted() {
    const s = await setup();
    const home = await s.plan(100, "COP");
    const entry = {
      operationId: uuid(++op),
      planId: home.planId,
      actor: ana,
      input: {
        transactionId: uuid(300),
        accountId: home.account,
        date: "2026-12-10",
        amount: -50_000,
        categoryId: home.food,
        cleared: "uncleared",
        approved: true,
      },
    };
    const first = await applyAction(s.database.db, recordTransaction, load, entry);
    const before = await readPlanState(s.database.db, home.planId);
    await s.ok(deletePlan, home.planId, { at });
    return { ...s, home, entry, first, before };
  }

  it("is refused by every reader, and reads as before once restored (US4-AS2, AS3)", async () => {
    const { database, home, before, ok } = await deleted();
    const { planId } = home;
    await expect(loadPlanFacts(database.db, planId)).rejects.toThrow(PlanDeleted);
    await expect(readPlanState(database.db, planId)).rejects.toThrow(PlanDeleted);
    await expect(findPlanState(database.db, planId, ana, () => new Date(now))).rejects.toThrow(
      PlanDeleted,
    );
    await expect(migratedKnowledge(database.db, planId)).rejects.toThrow(PlanDeleted);
    await ok(restorePlan, planId, {});
    expect(await migratedKnowledge(database.db, planId)).toBeNull();
    expect(await readPlanState(database.db, planId)).toEqual(before);
  });

  it("refuses a change made offline since, and answers a replay of an earlier one as at first", async () => {
    const { database, home, entry, first, spend } = await deleted();
    expect(await spend(home, 301, -1_000)).toMatchObject({
      ok: false,
      error: { code: "plan.deleted" },
    });
    expect(first.ok).toBe(true);
    expect(await applyAction(database.db, recordTransaction, load, entry)).toEqual(first);
  });

  it("refuses an undo before reading its input, whatever that holds (T018)", async () => {
    const { database, home } = await deleted();
    const undoLoader = undoStateLoader(() => new Date(now));
    for (const input of [null, { target: "nope", at }, { target: uuid(1), at }]) {
      const result = await applyAction(database.db, undoOperation, undoLoader, {
        operationId: uuid(++op),
        planId: home.planId,
        actor: ana,
        input,
      });
      expect(result).toMatchObject({ ok: false, error: { code: "plan.deleted" } });
    }
  });

  it("refuses the steps a batch takes after deleting it, applying none", async () => {
    const { database, plan } = await setup();
    const { planId } = await plan(100, "COP");
    const send = (input: unknown) => ({ operationId: uuid(++op), planId, actor: ana, input });
    const result = await applyBatch(database.db, [
      batchItem(deletePlan, load, send({ at })),
      batchItem(addMember, load, send({ personId: ben })),
    ]);
    expect(result).toMatchObject({ ok: false, index: 1, error: { code: "plan.deleted" } });
    expect((await readPlanState(database.db, planId)).planDeletion).toBeNull();
  });
});
