import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { runAction } from "./define.ts";
import { recordTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const loan = uuid(2);
const food = uuid(3);
const state = () =>
  stateOf(
    planFacts().account(checking, "checking").account(loan, "autoLoan").categoryNamed(food).build(),
    "2026-12-12",
  );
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

  it("accepts a debt type on a loan account and refuses it elsewhere (FR-017)", () => {
    expect(
      runAction(
        recordTransaction,
        state(),
        tx({ accountId: loan, categoryId: null, debtTransactionType: "interest" }),
      ).ok,
    ).toBe(true);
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
