import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import { applyChanges } from "./apply-changes.ts";
import { recordTransaction, updateTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const loan = uuid(2);
const food = uuid(3);
const card = uuid(4);
const state = (actor = "person-1") =>
  stateOf(
    planFacts().account(checking, "checking").account(loan, "autoLoan").categoryNamed(food).build(),
    "2026-12-12",
    actor,
  );
// The builder names payment categories `pay-<card>`; the input schema wants a UUID.
const payment = uuid(5);
const withCard = () => {
  const facts = planFacts()
    .account(checking, "checking")
    .account(card, "creditCard")
    .categoryNamed(food)
    .build();
  const categories = facts.categories.map((c) =>
    c.kind === "creditCardPayment" ? { ...c, id: payment } : c,
  );
  return stateOf({ ...facts, categories }, "2026-12-12");
};
const tx = (overrides: Record<string, unknown> = {}) => ({
  transactionId: uuid(10),
  accountId: checking,
  date: "2026-12-12",
  amount: -10_500,
  categoryId: food,
  cleared: "uncleared",
  approved: true,
  ...overrides,
});

describe("recordTransaction (FR-014, FR-017, US4)", () => {
  // YNAB never files a transaction to a card's payment category: its web app turns that choice
  // into a transfer to the card, its API files it as Uncategorized (YR-35, lab L-72, 2026-12-12).
  it("refuses a card's payment category, whole or in a split part (category.system, L-72)", () => {
    expect(runAction(recordTransaction, withCard(), tx({ categoryId: payment }))).toMatchObject({
      ok: false,
      error: { code: "category.system" },
    });
    const split = tx({
      categoryId: undefined,
      subtransactions: [
        { subtransactionId: uuid(20), amount: -500, categoryId: food },
        { subtransactionId: uuid(21), amount: -10_000, categoryId: payment },
      ],
    });
    expect(runAction(recordTransaction, withCard(), split)).toMatchObject({
      ok: false,
      error: { code: "category.system" },
    });
  });

  it("keeps payee, memo, cleared, approved and flag colour (FR-017)", () => {
    const result = runAction(
      recordTransaction,
      state(),
      tx({ memo: "Lunch", cleared: "cleared", approved: false, flagColor: "purple" }),
    );
    expect(result).toMatchObject({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "Transaction",
          row: {
            memo: "Lunch",
            cleared: "cleared",
            approved: false,
            flagColor: "purple",
            amount: -10_500,
          },
        },
      ],
    });
  });

  it("refuses an amount that does not fit the plan's step (US4-AS1, amount.precision)", () => {
    expect(runAction(recordTransaction, state(), tx({ amount: -10_505 }))).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
    // The 0-decimal half: 10.50 does not fit a plan with whole units (US4-AS1).
    const whole = state();
    const wholeUnits = { ...whole, plan: { ...whole.plan, currencyDecimals: 0 } };
    expect(runAction(recordTransaction, wholeUnits, tx({ amount: -10_500 }))).toMatchObject({
      ok: false,
      error: { code: "amount.precision" },
    });
    expect(runAction(recordTransaction, wholeUnits, tx({ amount: -10_000 })).ok).toBe(true);
  });

  it("refuses an amount outside the safe range (amount.unsafe)", () => {
    expect(runAction(recordTransaction, state(), tx({ amount: 2 ** 53 }))).toMatchObject({
      ok: false,
      error: { code: "amount.unsafe" },
    });
  });

  it("refuses a date after the plan's today: that is a scheduled transaction (US1-AS5, FR-014)", () => {
    expect(runAction(recordTransaction, state(), tx({ date: "2026-12-13" }))).toMatchObject({
      ok: false,
      error: { code: "date.future" },
    });
  });

  // YNAB holds transactions dated after the plan's today: an account created through its API in
  // the evening west of UTC gets a starting balance dated by the server's UTC date (Lab L-100,
  // 2026-12-14). The migration carries YNAB's facts as they are (constitution VI).
  it("records a transaction YNAB dated after today when the migration carries it (Lab L-100)", () => {
    expect(
      runAction(recordTransaction, state(migrationActor("person-1")), tx({ date: "2026-12-13" })),
    ).toMatchObject({ ok: true });
  });

  it("refuses an unknown account or category (ref.missing)", () => {
    expect(runAction(recordTransaction, state(), tx({ accountId: uuid(99) }))).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    expect(runAction(recordTransaction, state(), tx({ categoryId: uuid(98) }))).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  // Only the migration gives a type (YR-38): YNAB's stored one.
  it("accepts a debt type on a loan account and refuses it elsewhere (FR-017)", () => {
    const migration = state(migrationActor("person-1"));
    expect(
      runAction(
        recordTransaction,
        migration,
        tx({ accountId: loan, categoryId: null, debtTransactionType: "interest" }),
      ).ok,
    ).toBe(true);
    expect(
      runAction(recordTransaction, migration, tx({ debtTransactionType: "interest" })),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    // Review of a474f35 (F2): a type on a non-loan account is invalid input from anyone.
    expect(
      runAction(recordTransaction, state(), tx({ debtTransactionType: "interest" })),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("refuses a category on a tracking or loan account's own transaction", () => {
    expect(runAction(recordTransaction, state(), tx({ accountId: loan }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("updateTransaction", () => {
  it("refuses an edit into a card's payment category, whole or in a split part (category.system, L-72)", () => {
    const recorded = runAction(recordTransaction, withCard(), tx());
    if (!recorded.ok) throw new Error(recorded.error.message);
    const state = applyChanges(withCard(), recorded.changes);
    const transactionId = uuid(10);
    expect(
      runAction(updateTransaction, state, { transactionId, categoryId: payment }),
    ).toMatchObject({
      ok: false,
      error: { code: "category.system" },
    });
    const split = {
      transactionId,
      categoryId: null,
      subtransactions: [
        { subtransactionId: uuid(20), amount: -500, categoryId: food },
        { subtransactionId: uuid(21), amount: -10_000, categoryId: payment },
      ],
    };
    expect(runAction(updateTransaction, state, split)).toMatchObject({
      ok: false,
      error: { code: "category.system" },
    });
  });
});
