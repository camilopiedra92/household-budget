import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import type { PlanState } from "../ontology/objects.ts";
import { closeAccount, createAccount } from "./accounts.ts";
import { applyChanges } from "./apply-changes.ts";
import { duplicateTransactions, moveTransactions, planBulkEdit, type BulkStep } from "./bulk.ts";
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

/** Runs a bulk edit's steps in order, as the store's batch does: all of them, or none. */
function edited(state: PlanState, steps: readonly BulkStep[]): PlanState | string {
  let now = state;
  for (const s of steps) {
    const result = s((action, input) => runAction(action, now, input));
    if (!result.ok) return result.error.code;
    now = applyChanges(now, result.changes);
  }
  return now;
}
const ten = () => {
  let state = plan();
  for (let n = 0; n < 10; n++) {
    state = recorded(state, { transactionId: uuid(100 + n), categoryId: food, approved: false });
  }
  return state;
};
const all = Array.from({ length: 10 }, (_, n) => uuid(100 + n));
const planned = (
  state: PlanState,
  ids: readonly string[],
  edit: Parameters<typeof planBulkEdit>[2],
) => {
  const steps = planBulkEdit(state, ids, edit);
  if ("code" in steps) throw new Error(steps.message);
  return steps;
};

describe("bulk edits, one batch sharing a group id (US5, FR-017, research R9)", () => {
  it("approves ten together in one operation (US5-AS1)", () => {
    const steps = planned(ten(), all, { kind: "approve" });
    expect(steps).toHaveLength(1);
    const after = edited(ten(), steps);
    if (typeof after === "string") throw new Error(after);
    expect(after.transactions.filter((t) => all.includes(t.id)).every((t) => t.approved)).toBe(
      true,
    );
  });

  it("refuses rejecting a selection holding an approved one, changing nothing (US5-AS2)", () => {
    const state = recorded(ten(), { transactionId: uuid(120), categoryId: food });
    const steps = planned(state, [...all, uuid(120)], {
      kind: "reject",
      blockedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(edited(state, steps)).toBe("transaction.approved");
  });

  it("refuses renaming several payees, or categorising several as a card payment (US5-AS3)", () => {
    const state = ten();
    expect(planBulkEdit(state, all, { kind: "payee", payeeId: uuid(20) })).toMatchObject({
      code: "bulk.payeeRename",
    });
    const card = step(state, createAccount, {
      accountId: uuid(130),
      name: "Card",
      type: "creditCard",
      transferPayeeId: uuid(131),
      paymentCategoryId: uuid(132),
      paymentGroupId: uuid(133),
    });
    expect(planBulkEdit(card, all, { kind: "category", categoryId: uuid(132) })).toMatchObject({
      code: "bulk.cardPayment",
    });
    // One transaction alone may take either, as a single edit would, even selected twice.
    expect(
      planBulkEdit(state, [uuid(100), uuid(100)], { kind: "payee", payeeId: uuid(20) }),
    ).not.toHaveProperty("code");
    expect(
      planBulkEdit(card, [uuid(100)], { kind: "category", categoryId: uuid(132) }),
    ).not.toHaveProperty("code");
  });

  it("clears, unclears, flags, sets the memo and categorises each (FR-017)", () => {
    const check = (edit: Parameters<typeof planBulkEdit>[2], field: string, value: unknown) => {
      const after = edited(ten(), planned(ten(), all, edit));
      if (typeof after === "string") throw new Error(after);
      const picked = after.transactions.filter((t) => all.includes(t.id));
      expect(picked.map((t) => (t as Record<string, unknown>)[field])).toEqual(
        all.map(() => value),
      );
    };
    check({ kind: "cleared", cleared: "cleared" }, "cleared", "cleared");
    check({ kind: "cleared", cleared: "uncleared" }, "cleared", "uncleared");
    check({ kind: "flag", flagColor: "red" }, "flagColor", "red");
    check({ kind: "memo", memo: "Groceries" }, "memo", "Groceries");
    check({ kind: "category", categoryId: null }, "categoryId", null);
    const uncategorised = edited(
      ten(),
      planned(ten(), all, { kind: "category", categoryId: null }),
    );
    if (typeof uncategorised === "string") throw new Error(uncategorised);
    const filed = edited(
      uncategorised,
      planned(uncategorised, all, { kind: "category", categoryId: food }),
    );
    if (typeof filed === "string") throw new Error(filed);
    expect(
      filed.transactions.filter((t) => all.includes(t.id)).every((t) => t.categoryId === food),
    ).toBe(true);
  });

  it("moves a selection by US4's rules for each, one refusal refusing the whole step (US5-AS5)", () => {
    const steps = planned(ten(), all, { kind: "move", toAccountId: asset });
    expect(steps).toHaveLength(1);
    const after = edited(ten(), steps);
    if (typeof after === "string") throw new Error(after);
    const picked = after.transactions.filter((t) => all.includes(t.id));
    expect(picked.map((t) => [t.accountId, t.categoryId])).toEqual(all.map(() => [asset, null]));
    // Back into a budget account, each line takes the category given for it.
    const back = edited(
      after,
      planned(after, all, {
        kind: "move",
        toAccountId: checking,
        categoryIds: Object.fromEntries(all.map((id) => [id, food])),
      }),
    );
    if (typeof back === "string") throw new Error(back);
    expect(
      back.transactions.filter((t) => all.includes(t.id)).every((t) => t.categoryId === food),
    ).toBe(true);
    const state = recorded(ten(), {
      transactionId: uuid(123),
      transferAccountId: asset,
      transferTransactionId: uuid(124),
    });
    const refused = planned(state, [...all, uuid(123)], { kind: "move", toAccountId: asset });
    expect(edited(state, refused)).toBe("transfer.self");
  });

  it("deletes a split with its part's pair in either order, and refuses an unknown id (review F1, F2)", () => {
    const state = recorded(ten(), {
      transactionId: uuid(125),
      amount: -3_000,
      subtransactions: [
        { subtransactionId: uuid(126), amount: -1_000, categoryId: food },
        {
          subtransactionId: uuid(127),
          amount: -2_000,
          transferAccountId: savings,
          transferTransactionId: uuid(128),
        },
      ],
    });
    const blockedAt = "2026-12-20T10:00:00.000Z";
    for (const ids of [
      [uuid(125), uuid(128)],
      [uuid(128), uuid(125)],
    ]) {
      const after = edited(state, planned(state, ids, { kind: "delete", blockedAt }));
      if (typeof after === "string") throw new Error(after);
      expect(after.transactions.filter((t) => ids.includes(t.id))).toEqual([]);
    }
    expect(
      planBulkEdit(state, [uuid(100), uuid(129)], { kind: "delete", blockedAt }),
    ).toMatchObject({
      code: "ref.missing",
    });
  });

  it("deletes each, a transfer's two sides selected together deleted once (FR-017)", () => {
    const state = recorded(ten(), {
      transactionId: uuid(121),
      transferAccountId: savings,
      transferTransactionId: uuid(122),
    });
    const ids = [...all, uuid(121), uuid(122)];
    const after = edited(
      state,
      planned(state, ids, { kind: "delete", blockedAt: "2026-12-20T10:00:00.000Z" }),
    );
    if (typeof after === "string") throw new Error(after);
    expect(after.transactions.filter((t) => ids.includes(t.id))).toEqual([]);
  });
});

const duplicated = (state: PlanState, copies: readonly Record<string, unknown>[]) => {
  const result = runAction(duplicateTransactions, state, { copies });
  if (!result.ok) throw new Error(result.error.message);
  return applyChanges(state, result.changes);
};

describe("duplicating transactions (US5-AS4, FR-017, L-114, YR-71)", () => {
  it("copies date, amount, payee, category, memo and flag; approved, cleared, not imported, not matched", () => {
    const planned = plan();
    const withShop: PlanState = {
      ...planned,
      payees: [
        ...planned.payees,
        {
          id: uuid(139),
          planId: planned.plan.id,
          name: "Shop",
          transferAccountId: null,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      ],
    };
    const base = recorded(withShop, {
      transactionId: uuid(140),
      categoryId: food,
      payeeId: uuid(139),
      memo: "Weekly shop",
      flagColor: "red",
      cleared: "reconciled",
      approved: false,
    });
    const state: PlanState = {
      ...base,
      transactions: base.transactions.map((t) =>
        t.id === uuid(140)
          ? { ...t, importId: "YNAB:-1000:2026-12-10:1", importPayeeName: "SHOP" }
          : t,
      ),
      matchedPartners: [
        {
          id: uuid(141),
          planId: base.plan.id,
          transactionId: uuid(140),
          fields: {
            date: isoDate("2026-12-10"),
            amount: money(-1_000),
            payeeId: null,
            categoryId: null,
            memo: null,
            cleared: "cleared",
            approved: false,
            flagColor: null,
            importId: "YNAB:-1000:2026-12-10:2",
            importPayeeName: null,
            importPayeeNameOriginal: null,
          },
          enteredBefore: { amount: money(-1_000), cleared: "uncleared", approved: true },
        },
      ],
    };
    const after = duplicated(state, [{ transactionId: uuid(140), copyId: uuid(142) }]);
    expect(tx(after, uuid(142))).toMatchObject({
      accountId: checking,
      date: "2026-12-10",
      amount: -1_000,
      payeeId: uuid(139),
      categoryId: food,
      memo: "Weekly shop",
      flagColor: "red",
      cleared: "cleared",
      approved: true,
      importId: null,
      importPayeeName: null,
    });
    expect(after.matchedPartners.map((p) => p.transactionId)).toEqual([uuid(140)]);
    expect(tx(after, uuid(140))?.cleared).toBe("reconciled");
  });

  it("copies a split with its parts under new ids, and keeps an uncleared one uncleared", () => {
    const state = recorded(plan(), {
      transactionId: uuid(143),
      amount: -3_000,
      subtransactions: [
        { subtransactionId: uuid(144), amount: -1_000, categoryId: food },
        { subtransactionId: uuid(145), amount: -2_000, categoryId: food, memo: "b" },
      ],
    });
    const after = duplicated(state, [
      {
        transactionId: uuid(143),
        copyId: uuid(146),
        parts: [{ subtransactionId: uuid(147) }, { subtransactionId: uuid(148) }],
      },
    ]);
    expect(tx(after, uuid(146))).toMatchObject({ amount: -3_000, cleared: "uncleared" });
    expect(
      after.subtransactions
        .filter((p) => p.transactionId === uuid(146))
        .map((p) => [p.id, p.amount, p.memo]),
    ).toEqual([
      [uuid(147), -1_000, null],
      [uuid(148), -2_000, "b"],
    ]);
  });

  it("copies a transfer with both sides, the other side cleared in a cash account, else uncleared", () => {
    let state = recorded(plan(), {
      transactionId: uuid(150),
      transferAccountId: cash,
      transferTransactionId: uuid(151),
    });
    state = recorded(state, {
      transactionId: uuid(152),
      transferAccountId: savings,
      transferTransactionId: uuid(153),
    });
    const after = duplicated(state, [
      { transactionId: uuid(150), copyId: uuid(154), transferCopyId: uuid(155) },
      { transactionId: uuid(152), copyId: uuid(156), transferCopyId: uuid(157) },
    ]);
    expect(tx(after, uuid(154))).toMatchObject({
      accountId: checking,
      transferTransactionId: uuid(155),
    });
    expect(tx(after, uuid(155))).toMatchObject({
      accountId: cash,
      amount: 1_000,
      cleared: "cleared",
    });
    expect(tx(after, uuid(157))).toMatchObject({ accountId: savings, cleared: "uncleared" });
  });

  it("copies both sides of one transfer as one transfer (L-124)", () => {
    const state = recorded(plan(), {
      transactionId: uuid(160),
      transferAccountId: cash,
      transferTransactionId: uuid(161),
    });
    const after = duplicated(state, [
      { transactionId: uuid(160), copyId: uuid(162), transferCopyId: uuid(163) },
      { transactionId: uuid(161), copyId: uuid(164), transferCopyId: uuid(165) },
    ]);
    expect(after.transactions.length - state.transactions.length).toBe(2);
    expect(tx(after, uuid(162))).toMatchObject({ transferTransactionId: uuid(163) });
  });

  it("copies a split and a part's other side, selected together, each in full", () => {
    const state = recorded(plan(), {
      transactionId: uuid(170),
      amount: -3_000,
      subtransactions: [
        { subtransactionId: uuid(171), amount: -1_000, categoryId: food },
        {
          subtransactionId: uuid(172),
          amount: -2_000,
          transferAccountId: savings,
          transferTransactionId: uuid(173),
        },
      ],
    });
    const after = duplicated(state, [
      { transactionId: uuid(173), copyId: uuid(174), transferCopyId: uuid(175) },
      {
        transactionId: uuid(170),
        copyId: uuid(176),
        parts: [
          { subtransactionId: uuid(177) },
          { subtransactionId: uuid(178), transferTransactionId: uuid(179) },
        ],
      },
    ]);
    expect(after.subtransactions.filter((p) => p.transactionId === uuid(176))).toHaveLength(2);
  });

  it("makes the copy's category its payee's default, as the last entry written", () => {
    const fun = uuid(2);
    let state = stateOf(
      planFacts("2026-12").categoryNamed(food).categoryNamed(fun).build(),
      "2026-12-20",
    );
    state = step(state, createAccount, {
      accountId: checking,
      name: "Checking",
      type: "checking",
      transferPayeeId: uuid(20),
    });
    state = {
      ...state,
      payees: [
        ...state.payees,
        {
          id: uuid(139),
          planId: state.plan.id,
          name: "Shop",
          transferAccountId: null,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      ],
    };
    state = recorded(state, { transactionId: uuid(173), payeeId: uuid(139), categoryId: food });
    state = recorded(state, { transactionId: uuid(174), payeeId: uuid(139), categoryId: fun });
    expect(state.payees.find((p) => p.id === uuid(139))?.defaultCategoryId).toBe(fun);
    const after = duplicated(state, [{ transactionId: uuid(173), copyId: uuid(175) }]);
    expect(after.payees.find((p) => p.id === uuid(139))?.defaultCategoryId).toBe(food);
  });

  it("copies a split part's tracking-side pair with the part's category (review F3)", () => {
    const state = recorded(plan(), {
      transactionId: uuid(178),
      amount: -3_000,
      subtransactions: [
        { subtransactionId: uuid(179), amount: -1_000, categoryId: food },
        {
          subtransactionId: uuid(180),
          amount: -2_000,
          categoryId: food,
          transferAccountId: asset,
          transferTransactionId: uuid(181),
        },
      ],
    });
    const after = duplicated(state, [
      { transactionId: uuid(181), copyId: uuid(182), transferCopyId: uuid(183) },
    ]);
    expect(tx(after, uuid(183))).toMatchObject({
      accountId: checking,
      amount: -2_000,
      categoryId: food,
    });
  });

  it("keeps a loan entry's debt type", () => {
    const base = recorded(plan(), { transactionId: uuid(160), accountId: loan, amount: 5_000 });
    const state: PlanState = {
      ...base,
      transactions: base.transactions.map((t) =>
        t.id === uuid(160) ? { ...t, debtTransactionType: "balanceAdjustment" } : t,
      ),
    };
    const after = duplicated(state, [{ transactionId: uuid(160), copyId: uuid(161) }]);
    expect(tx(after, uuid(161))?.debtTransactionType).toBe("balanceAdjustment");
  });

  it("refuses ids that do not fit the transaction copied", () => {
    const state = recorded(plan(), {
      transactionId: uuid(162),
      transferAccountId: cash,
      transferTransactionId: uuid(163),
    });
    expect(
      runAction(duplicateTransactions, state, {
        copies: [{ transactionId: uuid(162), copyId: uuid(164) }],
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    const split = recorded(state, {
      transactionId: uuid(165),
      amount: -2_000,
      subtransactions: [
        { subtransactionId: uuid(166), amount: -1_000, categoryId: food },
        { subtransactionId: uuid(167), amount: -1_000, categoryId: food },
      ],
    });
    expect(
      runAction(duplicateTransactions, split, {
        copies: [
          { transactionId: uuid(165), copyId: uuid(168), parts: [{ subtransactionId: uuid(169) }] },
        ],
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    // A pair id for a part that is no transfer would be stored with no pair.
    expect(
      runAction(duplicateTransactions, split, {
        copies: [
          {
            transactionId: uuid(165),
            copyId: uuid(168),
            parts: [
              { subtransactionId: uuid(169), transferTransactionId: uuid(176) },
              { subtransactionId: uuid(177) },
            ],
          },
        ],
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    // An amount off the plan's step, as the migration may carry (YR-79), is refused as an entry.
    const offStep: PlanState = {
      ...state,
      transactions: state.transactions.map((t) =>
        t.id === uuid(162) ? { ...t, amount: money(-1_001) } : t,
      ),
    };
    const offStepEntry = recorded(offStep, { transactionId: uuid(171), categoryId: food });
    const carried: PlanState = {
      ...offStepEntry,
      transactions: offStepEntry.transactions.map((t) =>
        t.id === uuid(171) ? { ...t, amount: money(-1_001) } : t,
      ),
    };
    expect(
      runAction(duplicateTransactions, carried, {
        copies: [{ transactionId: uuid(171), copyId: uuid(172) }],
      }),
    ).toMatchObject({ ok: false, error: { code: "amount.precision" } });
    expect(
      runAction(duplicateTransactions, state, {
        copies: [{ transactionId: uuid(170), copyId: uuid(164) }],
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });
});
