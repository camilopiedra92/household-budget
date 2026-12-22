import { describe, expect, it } from "vitest";
import { runAction } from "./define.ts";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import * as domain from "../index.ts";
import { movablePresets, type PlanState } from "../ontology/objects.ts";
import { closeAccount, createAccount, updateAccount } from "./accounts.ts";
import { setAccountStar } from "./account-order.ts";
import { createSavedView, moveView } from "./saved-views.ts";
import { applyChanges } from "./apply-changes.ts";
import {
  createCategory,
  createCategoryGroup,
  deleteCategory,
  updateCategory,
} from "./categories.ts";
import type { Action, FactChange } from "./define.ts";
import { setPayeeCategorization, setPayeeRenameRule, upsertPayee } from "./payees.ts";
import {
  addMember,
  createPlan,
  freshStart,
  freshStartCarries,
  openMonth,
  removeMember,
  setMonthNote,
} from "./plan.ts";
import { createScheduledTransaction } from "./schedules.ts";
import { setExpectedIncome } from "./targets.ts";
import { reconcileAccount } from "./reconciliation.ts";
import { recordTransaction } from "./transactions.ts";

/** A field of any inserted row, whatever its type. */
const field = (row: Readonly<Record<string, unknown>>, name: string): unknown => row[name];

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const input = (n: number, overrides: Record<string, unknown> = {}) => ({
  planId: uuid(n * 10 + 1),
  ownerId: uuid(1),
  name: "Home",
  currency: "COP",
  timeZone: "America/Bogota",
  firstMonth: "2026-12",
  dateFormat: "DD/MM/YYYY",
  internalGroupId: uuid(n * 10 + 2),
  readyToAssignCategoryId: uuid(n * 10 + 3),
  uncategorizedCategoryId: uuid(n * 10 + 4),
  ...overrides,
});

describe("createPlan (FR-001, FR-002, data-model Plan)", () => {
  it("creates the plan, its internal group and exactly one Ready to Assign and one Uncategorized category", () => {
    const result = runAction(createPlan, null, input(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const kinds = result.changes.flatMap((c) =>
      c.op === "insert" && c.type === "Category" ? [c.row.kind] : [],
    );
    expect(kinds.sort()).toEqual(["readyToAssignInflow", "uncategorized"]);
    expect(result.changes.filter((c) => c.type === "CategoryGroup")).toHaveLength(1);
    expect(result.changes.filter((c) => c.type === "Plan")).toHaveLength(1);
  });

  it("lets one person own any number of plans (FR-001)", () => {
    expect(runAction(createPlan, null, input(1)).ok).toBe(true);
    expect(runAction(createPlan, null, input(2, { currency: "EUR" })).ok).toBe(true);
  });

  it("defaults the decimal places to the currency's ISO 4217 minor unit", () => {
    const decimalsOf = (currency: string) => {
      const result = runAction(createPlan, null, input(1, { currency }));
      const plan = result.ok ? result.changes.find((c) => c.type === "Plan") : undefined;
      return plan?.op === "insert" ? field(plan.row, "currencyDecimals") : undefined;
    };
    expect(decimalsOf("USD")).toBe(2);
    expect(decimalsOf("JPY")).toBe(0);
    expect(decimalsOf("KWD")).toBe(3);
  });

  it("accepts fewer decimal places than the currency's and refuses a count outside 0–3 (FR-002)", () => {
    expect(runAction(createPlan, null, input(1, { currencyDecimals: 0 })).ok).toBe(true);
    expect(runAction(createPlan, null, input(1, { currencyDecimals: 4 }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("refuses an unknown time zone or currency", () => {
    expect(runAction(createPlan, null, input(1, { timeZone: "Mars/Olympus" }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(createPlan, null, input(1, { currency: "XYZ" }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("months open (YR-36)", () => {
  it("opens a new plan through its first month", () => {
    const result = runAction(createPlan, null, input(1));
    const plan = result.ok ? result.changes.find((c) => c.type === "Plan") : undefined;
    expect(plan?.op === "insert" && field(plan.row, "lastMonth")).toBe("2026-12");
  });

  it("carries YNAB's last month for a migration: forward only, never back (L-48)", () => {
    const state = stateOf(
      planFacts("2026-01").lastMonth("2026-05").build(),
      "2026-12-12",
      "migration:ynab:person-1",
    );
    expect(runAction(openMonth, state, { month: "2026-07" })).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Plan", row: { id: "plan", lastMonth: "2026-07" } }],
    });
    expect(runAction(openMonth, state, { month: "2026-03" })).toEqual({ ok: true, changes: [] });
  });

  it("is refused to anyone but the migration: in YNAB only an assignment opens a month (L-47)", () => {
    const state = stateOf(planFacts("2026-01").build(), "2026-12-12");
    const result = runAction(openMonth, state, { month: "2026-07" });
    expect(result.ok ? null : result.error.code).toBe("actor.migrationOnly");
  });
});

describe("membership (FR-003, US3, data-model PlanMember)", () => {
  const owner = uuid(1);
  const friend = uuid(900);
  const built = planFacts("2026-12").build();
  const facts = { ...built, plan: { ...built.plan, ownerId: owner } };
  const as = (actor: string, members: readonly string[] = []) => ({
    ...stateOf(facts, "2026-12-12", actor),
    members: members.map((personId) => ({ planId: facts.plan.id, personId })),
  });

  it("lets the owner add a member to this plan only (US3-AS2)", () => {
    expect(runAction(addMember, as(owner), { personId: friend })).toEqual({
      ok: true,
      changes: [
        { op: "insert", type: "PlanMember", row: { planId: facts.plan.id, personId: friend } },
      ],
    });
  });

  it("lets the owner remove a member", () => {
    expect(runAction(removeMember, as(owner, [friend]), { personId: friend })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "PlanMember", key: { planId: facts.plan.id, personId: friend } },
      ],
    });
  });

  it("refuses a member who is not the owner (US3-AS3)", () => {
    for (const [action, members] of [
      [addMember, [friend]],
      [removeMember, [friend]],
    ] as const) {
      expect(runAction(action, as(friend, members), { personId: uuid(901) })).toMatchObject({
        ok: false,
        error: { code: "membership.notOwner" },
      });
    }
  });

  it("refuses removing someone who is not a member, the owner included", () => {
    for (const personId of [friend, owner]) {
      expect(runAction(removeMember, as(owner), { personId })).toMatchObject({
        ok: false,
        error: { code: "ref.missing" },
      });
    }
  });

  it("refuses adding a member twice, or the owner, who is in the plan already", () => {
    expect(runAction(addMember, as(owner, [friend]), { personId: friend })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
    expect(runAction(addMember, as(owner), { personId: owner })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
  });
});

describe("freshStart (US7, R11, YR-76, L-116)", () => {
  it("is the only way to a second plan from one: no copy is offered (US7-AS3, YR-17)", () => {
    const everything: unknown[] = Object.values(domain);
    const actions = everything.filter(
      (value): value is { readonly name: string } =>
        typeof value === "object" && value !== null && "apply" in value && "name" in value,
    );
    expect(actions.map((a) => a.name)).toContain("freshStart");
    expect(actions.filter((a) => /cop(y|ies)|clone|duplicatePlan/i.test(a.name))).toEqual([]);
  });

  const checking = uuid(201);
  const card = uuid(202);
  const savings = uuid(203);
  const tracking = uuid(204);
  const food = uuid(205);
  const fun = uuid(206);
  const shop = uuid(207);
  const member = uuid(208);
  const grocer = uuid(209);

  const run = <I>(state: PlanState, action: Action<PlanState, I>, raw: unknown) => {
    const result = runAction(action, state, raw);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };

  /** A plan with history: synthetic, every kind of row a Fresh Start carries or leaves. */
  function withHistory(): PlanState {
    const facts = planFacts("2026-10")
      .account(checking, "checking")
      .categoryNamed(food)
      .categoryNamed(fun)
      .target(food, { amount: 100_000 })
      .transaction(checking, "2026-11-01", 1_000_000, "rta")
      .transaction(checking, "2026-12-05", -40_000, food)
      .assign(food, "2026-12", 60_000)
      .build();
    let state: PlanState = stateOf(facts, "2026-12-21", "owner");
    state = { ...state, plan: { ...state.plan, flagNames: { red: "Urgent" } } };
    const account = (accountId: string, name: string, type: string, extra = {}) =>
      (state = run(state, createAccount, {
        accountId,
        name,
        type,
        transferPayeeId: uuid(Number(accountId.slice(-3)) + 100),
        ...extra,
      }));
    account(card, "Card", "creditCard", {
      paymentCategoryId: uuid(210),
      paymentGroupId: uuid(211),
    });
    account(savings, "Old savings", "savings");
    account(tracking, "House", "otherAsset");
    state = run(state, createScheduledTransaction, {
      scheduledTransactionId: uuid(220),
      accountId: savings,
      frequency: "monthly",
      date: "2027-01-05",
      amount: -5_000,
    });
    state = run(state, closeAccount, {
      accountId: savings,
      adjustmentTransactionId: uuid(221),
      adjustmentPayeeId: uuid(222),
    });
    state = run(state, updateAccount, { accountId: checking, note: "Everyday" });
    const { accountPlaces } = state;
    state = {
      ...state,
      accountPlaces: accountPlaces.map((p) =>
        p.accountId === checking ? { ...p, sortOrder: 7 } : p,
      ),
    };
    state = run(state, setAccountStar, { accountId: card, starred: true });
    state = {
      ...state,
      presetViewPlaces: movablePresets.map((preset, n) => ({
        planId: state.plan.id,
        preset,
        sortOrder: 3 - n,
      })),
    };
    state = run(state, createSavedView, {
      viewId: uuid(270),
      name: "Bills",
      categoryIds: [food, uuid(210)],
    });
    state = run(state, moveView, { view: uuid(270), after: "snoozed" });
    state = run(state, setAccountStar, { accountId: checking, starred: true });
    state = run(state, reconcileAccount, {
      accountId: checking,
      adjustmentTransactionId: uuid(225),
      adjustmentPayeeId: uuid(226),
      reconciledAt: "2026-12-20T15:00:00.000Z",
      bankBalance: 952_000,
    });
    state = run(state, updateCategory, { categoryId: fun, hidden: true, note: "Treats" });
    state = run(state, upsertPayee, { payeeId: shop, name: "Corner Shop" });
    state = run(state, upsertPayee, { payeeId: grocer, name: "Grocer" });
    state = run(state, recordTransaction, {
      transactionId: uuid(224),
      accountId: checking,
      date: "2026-12-10",
      amount: -8_000,
      payeeId: grocer,
      categoryId: food,
      cleared: "cleared",
      approved: true,
    });
    state = run(state, setPayeeRenameRule, {
      id: uuid(223),
      payeeId: shop,
      operator: "contains",
      operand: "CORNER",
    });
    state = run(state, setPayeeCategorization, {
      payeeId: shop,
      categorization: "chosen",
      categoryId: food,
    });
    state = run(state, setExpectedIncome, { amount: 900_000 });
    state = run(state, setMonthNote, { month: "2026-12", note: "Trip" });
    state = run(state, addMember, { personId: member });
    state = run(state, createCategoryGroup, { groupId: uuid(231), name: "Trips" });
    state = run(state, createCategory, { categoryId: uuid(230), groupId: uuid(231), name: "Gone" });
    state = run(state, deleteCategory, {
      categoryId: uuid(230),
      movementIds: [],
      movedAt: "2026-12-21T10:00:00.000Z",
    });
    return state;
  }

  /** The input a client builds: a fresh id for each row carried, from 5,000 up. */
  function request(state: PlanState, overrides: Record<string, unknown> = {}) {
    const carries = freshStartCarries(state);
    let n = 5000;
    const next = () => uuid(n++);
    return {
      newPlanId: uuid(4999),
      name: "Home 2027",
      ids: Object.fromEntries(carries.rows.map((id) => [id, next()])),
      startingBalanceIds: Object.fromEntries(carries.openAccounts.map((id) => [id, next()])),
      startingBalancePayeeId: next(),
      ...overrides,
    };
  }

  const inserted = (changes: readonly FactChange[], type: FactChange["type"]) =>
    changes.flatMap((c) =>
      c.op === "insert" && c.type === type ? [c.row as Record<string, unknown>] : [],
    );

  function started(state = withHistory()) {
    const result = runAction(freshStart, state, request(state));
    if (!result.ok) throw new Error(result.error.message);
    return { state, changes: result.changes };
  }

  it("carries the plan's structure under new ids and the name given, and nothing else (US7-AS1)", () => {
    const { state, changes } = started();
    const [plan] = inserted(changes, "Plan");
    expect(plan).toMatchObject({
      id: uuid(4999),
      name: "Home 2027",
      ownerId: "owner",
      currency: state.plan.currency,
      flagNames: { red: "Urgent" },
      timeZone: state.plan.timeZone,
      firstMonth: "2026-12",
      lastMonth: "2026-12",
    });
    const byName = (rows: Record<string, unknown>[]) =>
      Object.fromEntries(rows.map((r) => [r["name"] as string, r]));
    const accounts = byName(inserted(changes, "Account"));
    expect(Object.keys(accounts).sort()).toEqual(state.accounts.map((a) => a.name).sort());
    expect(accounts["Old savings"]).toMatchObject({ closed: true });
    expect(Object.values(accounts).filter((a) => a["note"] === "Everyday")).toHaveLength(1);
    // Each account keeps its place and its star, and this plan's are untouched (feature 004, FR-016).
    expect(inserted(changes, "AccountPlace")).toEqual(
      state.accountPlaces.map((p) => ({
        ...p,
        accountId: freshId(state, p.accountId),
        planId: uuid(4999),
      })),
    );
    expect(state.accountPlaces.filter((p) => p.starOrder !== null)).toHaveLength(2);
    expect(changes.filter((c) => c.type === "AccountPlace" && c.op !== "insert")).toEqual([]);
    // Its views hold the new plan's categories, in the one order (FR-020).
    expect(inserted(changes, "SavedView")).toEqual([
      {
        id: freshId(state, uuid(270)),
        planId: uuid(4999),
        name: "Bills",
        nameKey: "bills",
      },
    ]);
    expect(inserted(changes, "SavedViewPlace")).toEqual([
      { viewId: freshId(state, uuid(270)), planId: uuid(4999), sortOrder: 1 },
    ]);
    expect(inserted(changes, "SavedViewCategory")).toEqual(
      [food, uuid(210)].map((id) => ({
        viewId: freshId(state, uuid(270)),
        categoryId: freshId(state, id),
        planId: uuid(4999),
      })),
    );
    expect(inserted(changes, "PresetViewPlace")).toEqual(
      state.presetViewPlaces.map((p) => ({ ...p, planId: uuid(4999) })),
    );
    expect(state.presetViewPlaces.map((p) => p.sortOrder).sort()).toEqual([0, 2, 3, 4]);
    // Nothing is reconciled in the new plan yet.
    expect(state.accounts.some((a) => a.lastReconciledAt !== null)).toBe(true);
    expect(Object.values(accounts).map((a) => a["lastReconciledAt"])).not.toContainEqual(
      expect.any(String),
    );
    const categories = byName(inserted(changes, "Category"));
    expect(Object.keys(categories)).not.toContain("Gone");
    expect(Object.values(categories)).toHaveLength(state.categories.length - 1);
    expect(Object.values(categories).find((c) => c["note"] === "Treats")).toMatchObject({
      hidden: true,
    });
    expect(inserted(changes, "CategoryGroup")).toHaveLength(state.categoryGroups.length);
    expect(inserted(changes, "Target")).toHaveLength(state.targets.length);
    expect(inserted(changes, "ScheduledTransaction")).toEqual([
      expect.objectContaining({ accountId: freshId(state, savings), amount: -5_000 }),
    ]);
    // This plan had no Starting Balance payee: the new one gets one for its openings.
    expect(state.payees.some((p) => p.kind === "startingBalance")).toBe(false);
    expect(inserted(changes, "Payee")).toHaveLength(state.payees.length + 1);
    expect(inserted(changes, "PayeeRenameRule")).toEqual([
      expect.objectContaining({ payeeId: freshId(state, shop), operand: "CORNER" }),
    ]);
    expect(inserted(changes, "ExpectedIncome")).toEqual([{ planId: uuid(4999), amount: 900_000 }]);
    expect(inserted(changes, "PlanMember")).toEqual([{ planId: uuid(4999), personId: member }]);
    for (const left of ["Assignment", "MoneyMovement", "MonthNote", "TargetSnooze"] as const) {
      expect(inserted(changes, left)).toEqual([]);
    }
    // Every row is the new plan's and every id is new.
    const old = new Set(JSON.stringify(state).match(/0195c5a0-[0-9a-f-]{27}/g));
    for (const c of changes) {
      if (c.op !== "insert") continue;
      const row = c.row as Record<string, unknown>;
      if ("planId" in row) expect(row["planId"]).toBe(uuid(4999));
      if ("id" in row) expect(old.has(row["id"] as string)).toBe(false);
    }
  });

  it("starts each open account at 0.00, cleared, today; a closed one at nothing (US7-AS1, L-116)", () => {
    const { state, changes } = started();
    const rta = inserted(changes, "Category").find((c) => c["kind"] === "readyToAssignInflow");
    const payee = inserted(changes, "Payee").find((p) => p["kind"] === "startingBalance");
    const entries = inserted(changes, "Transaction");
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        date: "2026-12-21",
        amount: 0,
        cleared: "cleared",
        approved: true,
        payeeId: payee?.["id"],
      });
    }
    const of = (account: string) => entries.find((e) => e["accountId"] === freshId(state, account));
    expect(of(checking)).toMatchObject({ categoryId: rta?.["id"] });
    expect(of(tracking)).toMatchObject({ categoryId: null });
    expect(of(savings)).toBeUndefined();
  });

  it("opens the accounts under the plan's own Starting Balance payee when it has one", () => {
    let state = withHistory();
    state = run(state, createAccount, {
      accountId: uuid(240),
      name: "Wallet",
      type: "cash",
      transferPayeeId: uuid(241),
      startingBalance: { transactionId: uuid(242), payeeId: uuid(243), amount: 20_000 },
    });
    const { changes } = started(state);
    const payees = inserted(changes, "Payee").filter((p) => p["kind"] === "startingBalance");
    expect(payees).toEqual([expect.objectContaining({ id: freshId(state, uuid(243)) })]);
    for (const entry of inserted(changes, "Transaction")) {
      expect(entry).toMatchObject({ amount: 0, payeeId: freshId(state, uuid(243)) });
    }
  });

  it("forgets a default learned from history, keeps one chosen (L-116)", () => {
    const { state, changes } = started();
    const payees = inserted(changes, "Payee");
    expect(payees.find((p) => p["id"] === freshId(state, shop))).toMatchObject({
      categorization: "chosen",
      defaultCategoryId: freshId(state, food),
    });
    expect(state.payees.find((p) => p.id === grocer)?.defaultCategoryId).toBe(food);
    expect(payees.find((p) => p["id"] === freshId(state, grocer))).toMatchObject({
      categorization: "history",
      defaultCategoryId: null,
    });
  });

  it("archives the plan under its id as '<name> (Archived on YYYY-MM-DD)' (US7-AS2, L-116)", () => {
    const { state, changes } = started();
    expect(changes.filter((c) => c.op === "update")).toEqual([
      {
        op: "update",
        type: "Plan",
        row: { id: state.plan.id, name: `${state.plan.name} (Archived on 2026-12-21)` },
      },
    ]);
  });

  it("is the owner's alone, and needs a new id for every row it carries", () => {
    const state = withHistory();
    expect(runAction(freshStart, { ...state, actor: member }, request(state))).toMatchObject({
      ok: false,
      error: { code: "plan.notOwner" },
    });
    const full = request(state);
    const [first] = Object.keys(full.ids);
    const short = Object.fromEntries(Object.entries(full.ids).filter(([k]) => k !== first));
    expect(runAction(freshStart, state, { ...full, ids: short })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(freshStart, state, { ...full, startingBalanceIds: {} })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(freshStart, state, { ...full, newPlanId: checking })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
    // A view is one of the rows it names (feature 004, FR-020).
    const noView = Object.fromEntries(Object.entries(full.ids).filter(([k]) => k !== uuid(270)));
    expect(Object.keys(noView)).toHaveLength(Object.keys(full.ids).length - 1);
    expect(runAction(freshStart, state, { ...full, ids: noView })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const repeated = { ...full.ids, [first ?? ""]: full.newPlanId };
    expect(runAction(freshStart, state, { ...full, ids: repeated })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
  });

  /** The id a carried row takes in the request above. */
  function freshId(state: PlanState, id: string): string | undefined {
    return (request(state).ids as Record<string, string>)[id];
  }
});
