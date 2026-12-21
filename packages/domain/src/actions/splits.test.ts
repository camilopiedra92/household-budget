import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import { recordTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const savings = uuid(2);
const brokerage = uuid(3);
const food = uuid(5);
const fun = uuid(6);
const tx = uuid(10);

function state() {
  const facts = planFacts()
    .account(checking, "checking")
    .account(savings, "savings")
    .account(brokerage, "otherAsset")
    .categoryNamed(food)
    .categoryNamed(fun)
    .build();
  const payee = (n: number, account: string) => ({
    id: uuid(n),
    planId: "plan",
    name: `Transfer : ${account}`,
    transferAccountId: account,
    hidden: false,
    kind: "standard" as const,
    renameOnImport: true,
    categorization: "history" as const,
    defaultCategoryId: null,
  });
  return stateOf(
    { ...facts, payees: [payee(21, checking), payee(22, savings), payee(23, brokerage)] },
    "2026-12-12",
  );
}

const part = (n: number, amount: number, extra: Record<string, unknown> = {}) => ({
  subtransactionId: uuid(30 + n),
  amount,
  ...extra,
});
const split = (parts: unknown[], overrides: Record<string, unknown> = {}) => ({
  transactionId: tx,
  accountId: checking,
  date: "2026-12-10",
  amount: -300_000,
  cleared: "uncleared",
  approved: true,
  subtransactions: parts,
  ...overrides,
});

describe("splits (FR-016)", () => {
  it("stores the parent without a category and one row per part", () => {
    const out = runAction(
      recordTransaction,
      state(),
      split([
        part(1, -200_000, { categoryId: food, memo: "Groceries" }),
        part(2, -100_000, { categoryId: fun }),
      ]),
    );
    expect(out).toMatchObject({
      ok: true,
      changes: [
        { op: "insert", type: "Transaction", row: { id: tx, amount: -300_000, categoryId: null } },
        {
          op: "insert",
          type: "Subtransaction",
          row: {
            id: uuid(31),
            transactionId: tx,
            amount: -200_000,
            categoryId: food,
            memo: "Groceries",
          },
        },
        {
          op: "insert",
          type: "Subtransaction",
          row: { id: uuid(32), transactionId: tx, amount: -100_000, categoryId: fun },
        },
      ],
    });
  });

  it("refuses parts that do not add up to the whole (US4-AS2, split.sum)", () => {
    expect(
      runAction(
        recordTransaction,
        state(),
        split([part(1, -200_000, { categoryId: food }), part(2, -90_000, { categoryId: fun })]),
      ),
    ).toMatchObject({ ok: false, error: { code: "split.sum" } });
  });

  it("refuses a split with a single part (split.parts)", () => {
    expect(
      runAction(recordTransaction, state(), split([part(1, -300_000, { categoryId: food })])),
    ).toMatchObject({ ok: false, error: { code: "split.parts" } });
  });

  it("accepts zero and opposite-sign parts", () => {
    const parts = [
      part(1, -350_000, { categoryId: food }),
      part(2, 50_000, { categoryId: fun }),
      part(3, 0, { categoryId: fun }),
    ];
    expect(runAction(recordTransaction, state(), split(parts)).ok).toBe(true);
  });

  it("checks each part's amount against the plan's step", () => {
    expect(
      runAction(
        recordTransaction,
        state(),
        split([part(1, -200_005, { categoryId: food }), part(2, -99_995, { categoryId: fun })]),
      ),
    ).toMatchObject({ ok: false, error: { code: "amount.precision" } });
  });

  it("lets a migration carry amounts off the plan's step, as YNAB's API keeps them (YR-74)", () => {
    const parts = [part(1, -200_005, { categoryId: food }), part(2, -99_995, { categoryId: fun })];
    const result = runAction(
      recordTransaction,
      { ...state(), actor: migrationActor("owner") },
      split(parts),
    );
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses a category or a transfer on the parent of a split", () => {
    const parts = [part(1, -200_000, { categoryId: food }), part(2, -100_000, { categoryId: fun })];
    expect(runAction(recordTransaction, state(), split(parts, { categoryId: food }))).toMatchObject(
      { ok: false, error: { code: "input.invalid" } },
    );
    expect(
      runAction(
        recordTransaction,
        state(),
        split(parts, { transferAccountId: savings, transferTransactionId: uuid(40) }),
      ),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("gives a transfer part its own whole pair in the other account, linked to the part", () => {
    const parts = [
      part(1, -200_000, { categoryId: food }),
      part(2, -100_000, { transferAccountId: savings, transferTransactionId: uuid(41) }),
    ];
    const out = runAction(recordTransaction, state(), split(parts));
    expect(out).toMatchObject({
      ok: true,
      changes: [
        { type: "Transaction", row: { id: tx } },
        {
          type: "Transaction",
          row: {
            id: uuid(41),
            accountId: savings,
            amount: 100_000,
            transferAccountId: checking,
            transferTransactionId: tx,
            payeeId: uuid(21),
            categoryId: null,
          },
        },
        { type: "Subtransaction", row: { id: uuid(31) } },
        {
          type: "Subtransaction",
          row: {
            id: uuid(32),
            transferAccountId: savings,
            transferTransactionId: uuid(41),
            payeeId: uuid(22),
            categoryId: null,
          },
        },
      ],
    });
  });

  it("checks the transfer category rule per part (transfer.category)", () => {
    const toBudget = [
      part(1, -200_000, { categoryId: food }),
      part(2, -100_000, {
        transferAccountId: savings,
        transferTransactionId: uuid(41),
        categoryId: fun,
      }),
    ];
    expect(runAction(recordTransaction, state(), split(toBudget))).toMatchObject({
      ok: false,
      error: { code: "transfer.category" },
    });
    const toTracking = [
      part(1, -200_000, { categoryId: food }),
      part(2, -100_000, { transferAccountId: brokerage, transferTransactionId: uuid(41) }),
    ];
    // A part sent to a tracking account may go without a category, as a whole transfer may (L-94).
    expect(runAction(recordTransaction, state(), split(toTracking))).toMatchObject({ ok: true });
  });

  it("refuses a part sent to another account without its pair's id (FR-015)", () => {
    const noPair = [
      part(1, -200_000, { categoryId: food }),
      part(2, -100_000, { transferAccountId: savings }),
    ];
    expect(runAction(recordTransaction, state(), split(noPair))).toMatchObject({
      ok: false,
      error: { code: "input.invalid", message: "a transfer needs the id of its pair" },
    });
  });

  it("refuses two parts with one id, or a pair id reused", () => {
    const dup = [part(1, -200_000, { categoryId: food }), part(1, -100_000, { categoryId: fun })];
    expect(runAction(recordTransaction, state(), split(dup))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const reused = [
      part(1, -200_000, { transferAccountId: savings, transferTransactionId: uuid(41) }),
      part(2, -100_000, { transferAccountId: savings, transferTransactionId: uuid(41) }),
    ];
    expect(runAction(recordTransaction, state(), split(reused))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});
