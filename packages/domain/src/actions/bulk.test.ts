import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import type { PlanState } from "../ontology/objects.ts";
import { closeAccount, createAccount } from "./accounts.ts";
import { applyChanges } from "./apply-changes.ts";
import { moveTransactions } from "./bulk.ts";
import { runAction, type Action } from "./define.ts";
import { recordTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const food = uuid(1);
const checking = uuid(10);
const savings = uuid(11);
const cash = uuid(12);
const asset = uuid(13);
const loan = uuid(14);
const shut = uuid(15);

const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
  const result = runAction(action, state, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
  return applyChanges(state, result.changes);
};

/** A plan with checking, savings, cash, an asset, a loan and a closed account (synthetic). */
function plan(): PlanState {
  let state = stateOf(planFacts("2026-12").categoryNamed(food).build(), "2026-12-20");
  const accounts: [string, string][] = [
    [checking, "checking"],
    [savings, "savings"],
    [cash, "cash"],
    [asset, "otherAsset"],
    [loan, "mortgage"],
    [shut, "checking"],
  ];
  for (const [i, [id, type]] of accounts.entries()) {
    state = step(state, createAccount, {
      accountId: id,
      name: `Account ${String(i)}`,
      type,
      transferPayeeId: uuid(20 + i),
    });
  }
  return step(state, closeAccount, {
    accountId: shut,
    adjustmentTransactionId: uuid(29),
    adjustmentPayeeId: uuid(28),
  });
}

const entry = (fields: Record<string, unknown>) => ({
  accountId: checking,
  date: "2026-12-10",
  amount: -1_000,
  cleared: "uncleared",
  approved: true,
  ...fields,
});
const recorded = (state: PlanState, fields: Record<string, unknown>) =>
  step(state, recordTransaction, entry(fields));
const move = (state: PlanState, input: Record<string, unknown>) =>
  runAction(moveTransactions, state, input);
const moved = (state: PlanState, input: Record<string, unknown>) => {
  const result = move(state, input);
  if (!result.ok) throw new Error(result.error.message);
  return applyChanges(state, result.changes);
};
const tx = (state: PlanState, id: string) => state.transactions.find((t) => t.id === id);

describe("moveTransactions (US4-AS6, FR-015, research R8, L-114)", () => {
  it("drops the category of one moved into a tracking account, and keeps it reconciled", () => {
    const state = recorded(plan(), {
      transactionId: uuid(40),
      categoryId: food,
      cleared: "reconciled",
    });
    const after = moved(state, { transactionIds: [uuid(40)], toAccountId: asset });
    expect(tx(after, uuid(40))).toMatchObject({
      accountId: asset,
      categoryId: null,
      cleared: "reconciled",
    });
  });

  it("needs a category for each one moved into a budget account", () => {
    const state = recorded(plan(), { transactionId: uuid(41), accountId: asset });
    expect(move(state, { transactionIds: [uuid(41)], toAccountId: checking })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const after = moved(state, {
      transactionIds: [uuid(41)],
      toAccountId: checking,
      categoryIds: { [uuid(41)]: food },
    });
    expect(tx(after, uuid(41))).toMatchObject({ accountId: checking, categoryId: food });
  });

  it("keeps a budget-to-budget move's category without being given one", () => {
    const state = recorded(plan(), { transactionId: uuid(42), categoryId: food });
    const after = moved(state, { transactionIds: [uuid(42)], toAccountId: savings });
    expect(tx(after, uuid(42))).toMatchObject({ accountId: savings, categoryId: food });
  });

  it("gives a transfer side landing beside a budget side no category, dropping the staying side's", () => {
    // Checking to the asset, categorised on the checking side; the asset side moves to savings.
    const state = recorded(plan(), {
      transactionId: uuid(43),
      transferAccountId: asset,
      transferTransactionId: uuid(44),
      categoryId: food,
    });
    const after = moved(state, { transactionIds: [uuid(44)], toAccountId: savings });
    expect(tx(after, uuid(44))).toMatchObject({ accountId: savings, categoryId: null });
    expect(tx(after, uuid(43))).toMatchObject({ transferAccountId: savings, categoryId: null });
  });

  it("re-points the other side, which takes its account's new-transaction cleared state (L-114)", () => {
    // Cash to checking: the checking side moves into the asset; the cash side, cleared there.
    const state = recorded(plan(), {
      transactionId: uuid(45),
      accountId: cash,
      transferAccountId: checking,
      transferTransactionId: uuid(46),
    });
    const after = moved(state, { transactionIds: [uuid(46)], toAccountId: asset });
    const payee = after.payees.find((p) => p.transferAccountId === asset)?.id;
    expect(tx(after, uuid(45))).toMatchObject({
      transferAccountId: asset,
      payeeId: payee,
      categoryId: null,
      cleared: "cleared",
    });
    // The same move with the other side in savings leaves it uncleared.
    const elsewhere = recorded(plan(), {
      transactionId: uuid(47),
      accountId: savings,
      transferAccountId: checking,
      transferTransactionId: uuid(48),
      cleared: "cleared",
    });
    const later = moved(elsewhere, { transactionIds: [uuid(48)], toAccountId: asset });
    expect(tx(later, uuid(47))).toMatchObject({ transferAccountId: asset, cleared: "uncleared" });
  });

  it("moves a split between budget accounts with its parts' categories; a tracking account takes none", () => {
    const state = recorded(plan(), {
      transactionId: uuid(49),
      amount: -3_000,
      subtransactions: [
        { subtransactionId: uuid(50), amount: -1_000, categoryId: food },
        { subtransactionId: uuid(51), amount: -2_000, categoryId: food },
      ],
    });
    const after = moved(state, { transactionIds: [uuid(49)], toAccountId: savings });
    expect(tx(after, uuid(49))?.accountId).toBe(savings);
    expect(after.subtransactions.map((p) => p.categoryId)).toEqual([food, food]);
    // Feature 001's rule: a tracking or loan account takes no split.
    expect(move(state, { transactionIds: [uuid(49)], toAccountId: asset })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("changes nothing for one already in the target, listed twice or not", () => {
    const state = recorded(plan(), {
      transactionId: uuid(58),
      accountId: savings,
      transferAccountId: checking,
      transferTransactionId: uuid(59),
      cleared: "cleared",
    });
    expect(move(state, { transactionIds: [uuid(59), uuid(59)], toAccountId: checking })).toEqual({
      ok: true,
      changes: [],
    });
  });

  it("leaves a reconciled other side reconciled", () => {
    const state = recorded(plan(), {
      transactionId: uuid(56),
      accountId: savings,
      transferAccountId: checking,
      transferTransactionId: uuid(57),
      cleared: "reconciled",
    });
    const after = moved(state, { transactionIds: [uuid(57)], toAccountId: asset });
    expect(tx(after, uuid(56))).toMatchObject({ transferAccountId: asset, cleared: "reconciled" });
  });

  it("takes a moved transaction's spending out of the plan's figures in a tracking account (US4-AS6)", () => {
    const state = recorded(plan(), { transactionId: uuid(60), categoryId: food, amount: -7_000 });
    const activity = (at: PlanState) =>
      monthFigures(at, at.today)
        .months.find((m) => m.month === "2026-12")
        ?.categories.get(food)?.activity;
    expect(activity(state)).toBe(-7_000);
    const after = moved(state, { transactionIds: [uuid(60)], toAccountId: asset });
    expect(tx(after, uuid(60))?.accountId).toBe(asset);
    expect(activity(after)).toBe(0);
  });

  it("moves a matched transaction with its partner, whose import id the target must not hold", () => {
    const base = recorded(plan(), { transactionId: uuid(61), categoryId: food });
    const importId = "YNAB:-1000:2026-12-10:1";
    const state: PlanState = {
      ...base,
      matchedPartners: [
        {
          id: uuid(62),
          planId: base.plan.id,
          transactionId: uuid(61),
          fields: {
            date: isoDate("2026-12-10"),
            amount: money(-1_000),
            payeeId: null,
            categoryId: null,
            memo: null,
            cleared: "cleared",
            approved: false,
            flagColor: null,
            importId,
            importPayeeName: null,
            importPayeeNameOriginal: null,
          },
          enteredBefore: { amount: money(-1_000), cleared: "uncleared", approved: true },
        },
      ],
    };
    const after = moved(state, { transactionIds: [uuid(61)], toAccountId: savings });
    expect(tx(after, uuid(61))?.accountId).toBe(savings);
    expect(after.matchedPartners.map((p) => p.transactionId)).toEqual([uuid(61)]);
    const held = recorded(state, { transactionId: uuid(63), accountId: savings, categoryId: food });
    const taken: PlanState = {
      ...held,
      transactions: held.transactions.map((t) => (t.id === uuid(63) ? { ...t, importId } : t)),
    };
    expect(move(taken, { transactionIds: [uuid(61)], toAccountId: savings })).toMatchObject({
      ok: false,
      error: { code: "import.duplicate" },
    });
  });

  it("refuses a loan or closed target, a transfer onto its other side, and a present or blocked import id", () => {
    const state = recorded(plan(), { transactionId: uuid(52), categoryId: food });
    for (const toAccountId of [loan, shut]) {
      expect(move(state, { transactionIds: [uuid(52)], toAccountId })).toMatchObject({
        ok: false,
        error: { code: "move.target" },
      });
    }
    const transfer = recorded(state, {
      transactionId: uuid(53),
      transferAccountId: savings,
      transferTransactionId: uuid(54),
    });
    expect(move(transfer, { transactionIds: [uuid(53)], toAccountId: savings })).toMatchObject({
      ok: false,
      error: { code: "transfer.self" },
    });
    const imported: PlanState = {
      ...state,
      transactions: state.transactions.map((t) =>
        t.id === uuid(52) ? { ...t, importId: "YNAB:-1000:2026-12-10:1" } : t,
      ),
    };
    const present = recorded(imported, {
      transactionId: uuid(55),
      accountId: savings,
      categoryId: food,
    });
    const withId: PlanState = {
      ...present,
      transactions: present.transactions.map((t) =>
        t.id === uuid(55) ? { ...t, importId: "YNAB:-1000:2026-12-10:1" } : t,
      ),
    };
    expect(move(withId, { transactionIds: [uuid(52)], toAccountId: savings })).toMatchObject({
      ok: false,
      error: { code: "import.duplicate" },
    });
    const blocked: PlanState = {
      ...imported,
      blockedImportIds: [
        {
          planId: imported.plan.id,
          accountId: savings,
          importId: "YNAB:-1000:2026-12-10:1",
          blockedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
    };
    expect(move(blocked, { transactionIds: [uuid(52)], toAccountId: savings })).toMatchObject({
      ok: false,
      error: { code: "import.duplicate" },
    });
  });
});
