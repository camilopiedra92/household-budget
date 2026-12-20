import { describe, expect, it } from "vitest";
import { planFacts, type FactsBuilder } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type ActionResult } from "./define.ts";
import { reconcileAccount, updateLoanBalance } from "./reconciliation.ts";
import { updateTransaction } from "./transactions.ts";
import { migrationActor } from "./actor.ts";

/** Reconciliation (FR-021, FR-022; research R10; docs/ynab-reference.md YR-46). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const today = "2026-12-20";
const reconciledAt = "2026-12-20T15:00:00.000Z";
const adjustmentTransactionId = uuid(50);
const adjustmentPayeeId = uuid(51);
const checking = uuid(1);

const stateFrom = (b: FactsBuilder): PlanState => stateOf(b.build(), today);
const reconcile = (state: PlanState, accountId: string, bankBalance: number) =>
  runAction(reconcileAccount, state, {
    accountId,
    bankBalance,
    adjustmentTransactionId,
    adjustmentPayeeId,
    reconciledAt,
  });
const applied = (state: PlanState, result: ActionResult): PlanState => {
  if (!result.ok) throw new Error(`refused: ${result.error.code}`);
  return applyChanges(state, result.changes);
};
const readyToAssign = (state: PlanState, month = "2026-12") => {
  const found = monthFigures(state, state.today).months.find((m) => m.month === month);
  if (found === undefined) throw new Error(`no month ${month}`);
  return found.readyToAssign;
};
const clearedOf = (state: PlanState, id: string) =>
  state.transactions.find((t) => t.id === id)?.cleared;

describe("reconciling an account (FR-021, research R10)", () => {
  it("makes cleared transactions reconciled and leaves uncleared ones, when the balances match (US5-AS1)", () => {
    const before = stateFrom(
      planFacts("2026-12")
        .account(checking, "checking")
        .account("savings", "savings")
        .transaction(checking, "2026-12-01", 100_000, "rta", { id: "in" })
        .transaction(checking, "2026-12-02", -3_000, "rta", { id: "out", cleared: "uncleared" })
        .transaction("savings", "2026-12-01", 50_000, "rta", { id: "elsewhere" }),
    );
    const after = applied(before, reconcile(before, checking, 100_000));
    expect(["in", "out", "elsewhere"].map((id) => clearedOf(after, id))).toEqual([
      "reconciled",
      "uncleared",
      "cleared",
    ]);
    expect(after.transactions).toHaveLength(3);
    expect(after.accounts[0]?.lastReconciledAt).toBe(reconciledAt);
  });

  it("records a reconciled adjustment to Ready to Assign, dated today, for a cleared balance 10 below the bank's (US5-AS2, Lab L-83)", () => {
    const before = stateFrom(
      planFacts("2026-12")
        .account(checking, "checking")
        .transaction(checking, "2026-12-01", 100_000, "rta"),
    );
    const after = applied(before, reconcile(before, checking, 110_000));
    expect(after.payees).toEqual([
      {
        id: adjustmentPayeeId,
        planId: "plan",
        name: "Reconciliation Balance Adjustment",
        transferAccountId: null,
        hidden: false,
        kind: "reconciliationAdjustment",
      },
    ]);
    expect(after.transactions.find((t) => t.id === adjustmentTransactionId)).toEqual({
      id: adjustmentTransactionId,
      planId: "plan",
      accountId: checking,
      date: today,
      amount: 10_000,
      payeeId: adjustmentPayeeId,
      categoryId: "rta",
      transferAccountId: null,
      transferTransactionId: null,
      // Kept ours: YNAB's memo names YNAB, which the product never shows (constitution VI).
      memo: null,
      cleared: "reconciled",
      approved: true,
      debtTransactionType: null,
      flagColor: null,
    });
    expect([
      readyToAssign(after) - readyToAssign(before),
      readyToAssign(after, "2027-01") - readyToAssign(before, "2027-01"),
    ]).toEqual([10_000, 10_000]);
  });

  it("gives a tracking account's adjustment no category, and reuses the plan's adjustment payee", () => {
    const tracking = uuid(2);
    const payee = uuid(60);
    const facts = planFacts("2026-12")
      .account(tracking, "otherAsset")
      .transaction(tracking, "2026-12-01", 100_000, null)
      .build();
    const before = stateOf(
      {
        ...facts,
        payees: [
          {
            id: payee,
            planId: "plan",
            name: "Reconciliation Balance Adjustment",
            transferAccountId: null,
            hidden: false,
            kind: "reconciliationAdjustment",
          },
        ],
      },
      today,
    );
    const after = applied(before, reconcile(before, tracking, 90_000));
    expect(after.payees.map((p) => p.id)).toEqual([payee]);
    expect(after.transactions.find((t) => t.id === adjustmentTransactionId)).toMatchObject({
      amount: -10_000,
      categoryId: null,
      payeeId: payee,
    });
    expect(readyToAssign(after)).toBe(readyToAssign(before));
  });

  it("categorises a card in debt's adjustment to Ready to Assign, which it leaves unchanged (US5-AS3, Lab L-82)", () => {
    const card = uuid(3);
    const before = stateFrom(
      planFacts("2026-12")
        .account(checking, "checking")
        .account(card, "creditCard")
        .categoryNamed("k")
        .transaction(checking, "2026-12-01", 1_000_000, "rta")
        .assign("k", "2026-12", 40_000)
        .transaction(card, "2026-12-02", -40_000, "k"),
    );
    const after = applied(before, reconcile(before, card, -50_000));
    expect(after.transactions.find((t) => t.id === adjustmentTransactionId)).toMatchObject({
      amount: -10_000,
      categoryId: "rta",
    });
    expect([readyToAssign(after), readyToAssign(after, "2027-01")]).toEqual([
      readyToAssign(before),
      readyToAssign(before, "2027-01"),
    ]);
    const december = (state: PlanState) =>
      monthFigures(state, state.today).months.find((m) => m.month === "2026-12")?.categories;
    expect(["k", `pay-${card}`].map((id) => december(after)?.get(id)?.available)).toEqual(
      ["k", `pay-${card}`].map((id) => december(before)?.get(id)?.available),
    );
  });

  it("raises Ready to Assign by 5 for a card 20 in credit reconciled against 25 (Lab L-97)", () => {
    const card = uuid(3);
    const before = stateFrom(
      planFacts("2026-12")
        .account(card, "creditCard")
        .transaction(card, "2026-12-14", 20_000, "rta"),
    );
    const after = applied(before, reconcile(before, card, 25_000));
    expect(after.transactions.find((t) => t.id === adjustmentTransactionId)).toMatchObject({
      amount: 5_000,
      categoryId: "rta",
    });
    expect([
      readyToAssign(after) - readyToAssign(before),
      readyToAssign(after, "2027-01") - readyToAssign(before, "2027-01"),
    ]).toEqual([5_000, 5_000]);
  });

  it("puts the difference in a lone zero starting balance dated today instead (FR-021, Lab L-82)", () => {
    const card = uuid(3);
    const starting = uuid(61);
    const startingPayee = {
      id: starting,
      planId: "plan",
      name: "Starting Balance",
      transferAccountId: null,
      hidden: false,
      kind: "startingBalance" as const,
    };
    const lone = (date: string, amount: number, extra: FactsBuilder = planFacts("2026-12")) => {
      const facts = extra
        .account(card, "creditCard")
        .transaction(card, date, amount, "rta", { id: "start", payeeId: starting })
        .build();
      return stateOf({ ...facts, payees: [startingPayee] }, today);
    };
    const after = applied(lone(today, 0), reconcile(lone(today, 0), card, -5_000));
    expect(after.transactions).toEqual([
      expect.objectContaining({ id: "start", amount: -5_000, cleared: "reconciled" }),
    ]);
    expect(after.payees).toEqual([startingPayee]);
    // One update for the entry, amount and lock together (review F7).
    const amended = reconcile(lone(today, 0), card, -5_000);
    expect(amended.ok && amended.changes.filter((c) => c.type === "Transaction")).toEqual([
      {
        op: "update",
        type: "Transaction",
        row: { id: "start", amount: -5_000, cleared: "reconciled" },
      },
    ]);
    // Not dated today, not zero, not alone, not the starting balance, a split or a transfer
    // (review F3): a new adjustment.
    const splitStart = planFacts("2026-12")
      .account(card, "creditCard")
      .transaction(card, today, 0, null, { id: "start", payeeId: starting })
      .split("start", [
        { amount: 5_000, category: "rta" },
        { amount: -5_000, category: "rta" },
      ])
      .build();
    const transferStart = planFacts("2026-12")
      .account(card, "creditCard")
      .account(checking, "checking")
      .transaction(card, today, 0, null, {
        id: "start",
        payeeId: starting,
        transferAccountId: checking,
      })
      .build();
    for (const before of [
      stateOf({ ...splitStart, payees: [startingPayee] }, today),
      stateOf(
        {
          ...transferStart,
          transactions: transferStart.transactions.filter((t) => t.accountId === card),
          payees: [startingPayee],
        },
        today,
      ),
      lone("2026-12-19", 0),
      lone(today, 1_000),
      stateOf(
        {
          ...planFacts("2026-12")
            .account(card, "creditCard")
            .transaction(card, today, 0, "rta", { payeeId: uuid(62) })
            .build(),
          payees: [{ ...startingPayee, id: uuid(62), kind: "standard" as const }],
        },
        today,
      ),
      stateOf(
        {
          ...planFacts("2026-12")
            .account(card, "creditCard")
            .transaction(card, today, 0, "rta", { id: "start", payeeId: starting })
            .transaction(card, today, 0, "rta")
            .build(),
          payees: [startingPayee],
        },
        today,
      ),
    ]) {
      const result = applied(before, reconcile(before, card, -5_000));
      expect(result.transactions.map((t) => t.id)).toContain(adjustmentTransactionId);
    }
  });

  it("adds nothing when reconciled a second time the same day (EC:reconcile twice, Lab L-83)", () => {
    const before = stateFrom(
      planFacts("2026-12")
        .account(checking, "checking")
        .transaction(checking, "2026-12-01", 100_000, "rta"),
    );
    const once = applied(before, reconcile(before, checking, 105_000));
    const again = reconcile(once, checking, 105_000);
    expect(again).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Account", row: { id: checking, lastReconciledAt: reconciledAt } },
      ],
    });
  });

  it("refuses a loan, which updates its balance instead, and an unknown account", () => {
    const loan = uuid(4);
    const before = stateFrom(planFacts("2026-12").account(loan, "mortgage"));
    expect(reconcile(before, loan, -100_000)).toMatchObject({
      ok: false,
      error: { code: "reconcile.account" },
    });
    expect(reconcile(before, uuid(5), 0)).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    const cash = stateFrom(planFacts("2026-12").account(checking, "checking"));
    expect(reconcile(cash, checking, 100_001)).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
  });
});

describe("updating a loan's balance (FR-021, research R10, register YR-49)", () => {
  const loan = uuid(4);
  const update = (state: PlanState, accountId: string, balance: number) =>
    runAction(updateLoanBalance, state, {
      accountId,
      balance,
      adjustmentTransactionId,
      adjustmentPayeeId,
      reconciledAt,
    });

  it("measures the working balance, records an uncategorised balance adjustment and reconciles every entry", () => {
    const before = stateFrom(
      planFacts("2026-12")
        .account(loan, "mortgage")
        .transaction(loan, "2026-12-01", -100_000, null, { id: "start" })
        .transaction(loan, "2026-12-05", 1_000, null, { id: "paid", cleared: "uncleared" }),
    );
    const after = applied(before, update(before, loan, -98_500));
    expect(after.transactions.find((t) => t.id === adjustmentTransactionId)).toMatchObject({
      amount: 500,
      categoryId: null,
      payeeId: adjustmentPayeeId,
      memo: null,
      cleared: "reconciled",
      debtTransactionType: "balanceAdjustment",
    });
    expect(after.transactions.map((t) => t.cleared)).toEqual([
      "reconciled",
      "reconciled",
      "reconciled",
    ]);
    expect(after.accounts[0]?.lastReconciledAt).toBe(reconciledAt);
  });

  it("refuses an account that is not a loan (YNAB's AccountToReconcileNotLoanAccount)", () => {
    const before = stateFrom(planFacts("2026-12").account(checking, "checking"));
    expect(update(before, checking, 0)).toMatchObject({
      ok: false,
      error: { code: "reconcile.account" },
    });
  });
});

describe("a reconciled transaction stays reconciled (US5-AS4, FR-022)", () => {
  const before = (actor?: string) =>
    stateOf(
      planFacts("2026-12")
        .account(checking, "checking")
        .transaction(checking, "2026-12-01", 100_000, "rta", {
          id: uuid(70),
          cleared: "reconciled",
        })
        .build(),
      today,
      actor,
    );

  it("refuses to set it back to cleared or uncleared", () => {
    for (const cleared of ["cleared", "uncleared"] as const) {
      expect(
        runAction(updateTransaction, before(), { transactionId: uuid(70), cleared }),
      ).toMatchObject({
        ok: false,
        error: { code: "transaction.reconciled" },
      });
    }
    expect(
      runAction(updateTransaction, before(), {
        transactionId: uuid(70),
        cleared: "reconciled",
        memo: "kept",
      }).ok,
    ).toBe(true);
  });

  it("lets the migration carry the state YNAB holds", () => {
    expect(
      runAction(updateTransaction, before(migrationActor("person-1")), {
        transactionId: uuid(70),
        cleared: "cleared",
      }).ok,
    ).toBe(true);
  });
});
