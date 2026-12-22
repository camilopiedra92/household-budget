import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { runAction } from "./define.ts";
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
    kind: "standard" as const,
    renameOnImport: true,
    categorization: "history" as const,
    defaultCategoryId: null,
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

  // An unapproved entry, as from a bank import or the API, records both sides unapproved; a
  // split part's pair too (lab YR-32, YR-33, 2026-12-12, session 7).
  it("gives the pair the entry's approved, whole or a split part's (YR-32, YR-33)", () => {
    expect(runAction(recordTransaction, state(), transfer({ approved: false }))).toMatchObject({
      ok: true,
      changes: [{ row: { approved: false } }, { row: { id: pair, approved: false } }],
    });
    const split = runAction(recordTransaction, state(), {
      ...transfer({ approved: false }),
      transferAccountId: undefined,
      transferTransactionId: undefined,
      subtransactions: [
        { subtransactionId: uuid(31), amount: -20_000, categoryId: food },
        {
          subtransactionId: uuid(32),
          amount: -30_000,
          transferAccountId: savings,
          transferTransactionId: pair,
        },
      ],
    });
    expect(
      split.ok &&
        split.changes.find((c) => c.op === "insert" && "id" in c.row && c.row.id === pair),
    ).toMatchObject({
      row: { approved: false },
    });
  });

  // YNAB's API answers 400 "subtransactions are not allowed on tracking accounts", for a
  // tracking and a loan account alike, and its web app offers no split there (lab YR-33,
  // 2026-12-12, session 7).
  it("refuses a split in a tracking or loan account (YR-33)", () => {
    for (const accountId of [brokerage, mortgage]) {
      expect(
        runAction(recordTransaction, state(), {
          ...transfer(),
          accountId,
          transferAccountId: undefined,
          transferTransactionId: undefined,
          subtransactions: [
            {
              subtransactionId: uuid(31),
              amount: -20_000,
              categoryId: food,
              transferAccountId: checking,
              transferTransactionId: pair,
            },
            { subtransactionId: uuid(32), amount: -30_000 },
          ],
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "input.invalid", message: "a tracking or loan account takes no split" },
      });
    }
  });

  it("refuses a category on a transfer between budget accounts (US4-AS4)", () => {
    expect(runAction(recordTransaction, state(), transfer({ categoryId: food }))).toMatchObject({
      ok: false,
      error: { code: "transfer.category" },
    });
  });

  it("records a transfer from a budget account to a tracking account without a category, as YNAB's web app does (Lab L-94)", () => {
    // YNAB flags it "This needs a category" and counts it under Uncategorized (YR-10, L-41).
    // A loan's needs one once the loan is paired (feature 004, YR-88).
    const unpaired = {
      ...state(),
      categories: state().categories.map((c) => ({ ...c, linkedAccountId: null })),
    };
    for (const other of [brokerage, mortgage]) {
      expect(
        runAction(recordTransaction, unpaired, transfer({ transferAccountId: other })),
        other,
      ).toMatchObject({ ok: true });
    }
  });

  it("refuses the system Uncategorized category by id: YNAB stores no category instead", () => {
    // Both real plans hold every uncategorised transaction with no category id (2026-12-12).
    const base = state();
    const uncategorized = uuid(7);
    const withId = {
      ...base,
      categories: base.categories.map((c) =>
        c.kind === "uncategorized" ? { ...c, id: uncategorized } : c,
      ),
    };
    const refused = { ok: false, error: { code: "category.system" } };
    const plain = transfer({
      transferAccountId: undefined,
      transferTransactionId: undefined,
      categoryId: uncategorized,
    });
    const split = transfer({
      transferAccountId: undefined,
      transferTransactionId: undefined,
      subtransactions: [
        { subtransactionId: uuid(51), amount: -20_000, categoryId: food },
        { subtransactionId: uuid(52), amount: -30_000, categoryId: uncategorized },
      ],
    });
    for (const [name, input] of [
      ["transfer", transfer({ transferAccountId: brokerage, categoryId: uncategorized })],
      ["plain", plain],
      ["split part", split],
    ] as const) {
      expect(runAction(recordTransaction, withId, input), name).toMatchObject(refused);
    }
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
