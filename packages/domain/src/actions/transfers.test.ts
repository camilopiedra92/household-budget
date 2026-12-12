import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { runAction, type ActionResult } from "./define.ts";
import { recordTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const savings = uuid(2);
const brokerage = uuid(3);
const mortgage = uuid(4);
const food = uuid(5);
const housing = uuid(6);
const tx = uuid(10);
const pair = uuid(11);

function state() {
  const facts = planFacts()
    .account(checking, "checking")
    .account(savings, "savings")
    .account(brokerage, "otherAsset")
    .account(mortgage, "mortgage")
    .categoryNamed(food)
    .categoryNamed(housing)
    .build();
  const payee = (n: number, account: string) => ({
    id: uuid(n),
    planId: "plan",
    name: `Transfer : ${account}`,
    transferAccountId: account,
    hidden: false,
  });
  return stateOf(
    {
      ...facts,
      payees: [payee(21, checking), payee(22, savings), payee(23, brokerage), payee(24, mortgage)],
      // housing is paired to the mortgage (Loan Accounts article; data-model Category.linkedAccountId).
      categories: facts.categories.map((c) =>
        c.id === housing ? { ...c, linkedAccountId: mortgage } : c,
      ),
    },
    "2026-12-12",
  );
}

const transfer = (overrides: Record<string, unknown> = {}) => ({
  transactionId: tx,
  accountId: checking,
  date: "2026-12-10",
  amount: -50_000,
  transferAccountId: savings,
  transferTransactionId: pair,
  memo: "Move",
  cleared: "cleared",
  approved: true,
  ...overrides,
});

describe("transfers (FR-015)", () => {
  it("creates a linked pair, each side paid to the other account's transfer payee", () => {
    const result = runAction(recordTransaction, state(), transfer());
    expect(result).toMatchObject({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "Transaction",
          row: {
            id: tx,
            accountId: checking,
            amount: -50_000,
            payeeId: uuid(22),
            transferAccountId: savings,
            transferTransactionId: pair,
            categoryId: null,
            cleared: "cleared",
          },
        },
        {
          op: "insert",
          type: "Transaction",
          row: {
            id: pair,
            accountId: savings,
            amount: 50_000,
            payeeId: uuid(21),
            transferAccountId: checking,
            transferTransactionId: tx,
            categoryId: null,
            date: "2026-12-10",
            memo: "Move",
            cleared: "uncleared",
          },
        },
      ],
    });
  });

  it("gives the pair the same flag, since the two sides share it (YR-32)", () => {
    const result = runAction(recordTransaction, state(), transfer({ flagColor: "purple" }));
    expect(result).toMatchObject({
      ok: true,
      changes: [
        { row: { id: tx, flagColor: "purple" } },
        {
          row: {
            id: pair,
            flagColor: "purple",
            memo: "Move",
            cleared: "uncleared",
            approved: true,
          },
        },
      ],
    });
  });

  it("refuses a category on a transfer between budget accounts (US4-AS4)", () => {
    expect(runAction(recordTransaction, state(), transfer({ categoryId: food }))).toMatchObject({
      ok: false,
      error: { code: "transfer.category" },
    });
  });

  it("refuses a transfer from a budget account to a tracking account without a category (US1-AS12)", () => {
    expect(
      runAction(recordTransaction, state(), transfer({ transferAccountId: brokerage })),
    ).toMatchObject({ ok: false, error: { code: "transfer.category" } });
  });

  it("puts the category on the budget side, whichever side the entry starts from", () => {
    const out = runAction(
      recordTransaction,
      state(),
      transfer({ transferAccountId: brokerage, categoryId: food }),
    );
    expect(out).toMatchObject({
      ok: true,
      changes: [
        { row: { accountId: checking, categoryId: food } },
        { row: { accountId: brokerage, categoryId: null } },
      ],
    });
    const back = runAction(
      recordTransaction,
      state(),
      transfer({ accountId: brokerage, transferAccountId: checking, categoryId: food }),
    );
    expect(back).toMatchObject({
      ok: true,
      changes: [
        { row: { accountId: brokerage, categoryId: null } },
        { row: { accountId: checking, categoryId: food } },
      ],
    });
  });

  it("refuses a transfer to its own account, a payee set by hand, or a missing pair id", () => {
    expect(
      runAction(recordTransaction, state(), transfer({ transferAccountId: checking })),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(runAction(recordTransaction, state(), transfer({ payeeId: uuid(23) }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(
      runAction(recordTransaction, state(), transfer({ transferTransactionId: undefined })),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("refuses an unknown destination account (ref.missing)", () => {
    expect(
      runAction(recordTransaction, state(), transfer({ transferAccountId: uuid(99) })),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });
});

describe("a loan's paired category (Loan Accounts article)", () => {
  it("is accepted on a payment to its loan", () => {
    expect(
      runAction(
        recordTransaction,
        state(),
        transfer({ transferAccountId: mortgage, categoryId: housing }),
      ).ok,
    ).toBe(true);
  });

  it("is refused anywhere else (loan.pairedCategory)", () => {
    const plain = {
      transactionId: tx,
      accountId: checking,
      date: "2026-12-10",
      amount: -1_000,
      categoryId: housing,
      cleared: "uncleared",
      approved: true,
    };
    expect(runAction(recordTransaction, state(), plain)).toMatchObject({
      ok: false,
      error: { code: "loan.pairedCategory" },
    });
    expect(
      runAction(
        recordTransaction,
        state(),
        transfer({ transferAccountId: brokerage, categoryId: housing }),
      ),
    ).toMatchObject({ ok: false, error: { code: "loan.pairedCategory" } });
  });
});

// A transfer that pays into a loan is a payment: YNAB gives the loan side "payment", on a whole
// transfer and on a split part's pair (lab L-54; both real plans: 6 of 6 transfers into a loan).
// Cards never carry one (211 transfers in the real plans); a loan's outflow is not observed.
describe("a transfer into a loan is a payment (YR-38, lab L-54)", () => {
  const debtOf = (result: ActionResult, id: string): unknown => {
    if (!result.ok) return "refused";
    for (const c of result.changes)
      if (c.op !== "delete" && c.row["id"] === id) return c.row["debtTransactionType"];
    return "absent";
  };

  it("gives the loan side of a whole transfer the type payment", () => {
    const result = runAction(
      recordTransaction,
      state(),
      transfer({ transferAccountId: mortgage, categoryId: housing }),
    );
    expect([debtOf(result, tx), debtOf(result, pair)]).toEqual([null, "payment"]);
  });

  it("gives it to the loan side when the entry starts there", () => {
    const result = runAction(
      recordTransaction,
      state(),
      transfer({
        accountId: mortgage,
        amount: 50_000,
        transferAccountId: checking,
        categoryId: housing,
      }),
    );
    expect([debtOf(result, tx), debtOf(result, pair)]).toEqual(["payment", null]);
  });

  it("gives it to the pair of a split part into a loan", () => {
    const result = runAction(recordTransaction, state(), {
      transactionId: tx,
      accountId: checking,
      date: "2026-12-10",
      amount: -50_000,
      cleared: "uncleared",
      approved: true,
      subtransactions: [
        { subtransactionId: uuid(31), amount: -30_000, categoryId: food },
        {
          subtransactionId: uuid(32),
          amount: -20_000,
          categoryId: housing,
          transferAccountId: mortgage,
          transferTransactionId: uuid(41),
        },
      ],
    });
    expect(debtOf(result, uuid(41))).toBe("payment");
  });

  it("keeps a type given on the entry, none included", () => {
    const result = runAction(
      recordTransaction,
      state(),
      transfer({
        accountId: mortgage,
        amount: 50_000,
        transferAccountId: checking,
        categoryId: housing,
        debtTransactionType: null,
      }),
    );
    expect(debtOf(result, tx)).toBeNull();
  });

  it("gives none to a loan's outflow or to a transfer between other accounts", () => {
    const out = runAction(
      recordTransaction,
      state(),
      transfer({
        accountId: mortgage,
        amount: -50_000,
        transferAccountId: checking,
        categoryId: housing,
      }),
    );
    const between = runAction(recordTransaction, state(), transfer());
    expect([debtOf(out, tx), debtOf(out, pair), debtOf(between, pair)]).toEqual([null, null, null]);
  });
});
