import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type FactChange } from "./define.ts";
import { deleteTransaction, recordTransaction, updateTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const savings = uuid(2);
const card = uuid(3);
const tracking = uuid(4);
const loan = uuid(7);
const food = uuid(5);
const fun = uuid(6);
const plain = uuid(10);
const a = uuid(11);
const b = uuid(12);
const parent = uuid(13);
const partPair = uuid(14);

/** Inserts only: enough to build fixtures through the Actions themselves. */
function withChanges(facts: PlanFacts, changes: readonly FactChange[]): PlanFacts {
  const next = {
    ...facts,
    transactions: [...facts.transactions],
    subtransactions: [...facts.subtransactions],
  };
  for (const c of changes) {
    if (c.op !== "insert") throw new Error("fixture builder takes inserts only");
    if (c.type === "Transaction") next.transactions.push(c.row);
    if (c.type === "Subtransaction") next.subtransactions.push(c.row);
  }
  return next;
}

function state(actor = "person-1") {
  const base = planFacts()
    .account(checking, "checking")
    .account(savings, "savings")
    .account(card, "creditCard")
    .account(tracking, "otherAsset")
    .account(loan, "personalLoan")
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
  let facts: PlanFacts = {
    ...base,
    payees: [
      payee(21, checking),
      payee(22, savings),
      payee(23, card),
      payee(24, tracking),
      payee(25, loan),
    ],
  };
  const record = (input: Record<string, unknown>) => {
    const out = runAction(recordTransaction, stateOf(facts, "2026-12-12"), input);
    if (!out.ok) throw new Error(out.error.message);
    facts = withChanges(facts, out.changes);
  };
  const common = { date: "2026-12-10", cleared: "cleared", approved: true };
  record({
    ...common,
    transactionId: plain,
    accountId: checking,
    amount: -5_000,
    categoryId: food,
    memo: "Lunch",
    flagColor: "red",
  });
  record({
    ...common,
    transactionId: a,
    accountId: checking,
    amount: -50_000,
    transferAccountId: savings,
    transferTransactionId: b,
  });
  record({
    ...common,
    transactionId: parent,
    accountId: checking,
    amount: -30_000,
    subtransactions: [
      { subtransactionId: uuid(31), amount: -20_000, categoryId: fun },
      {
        subtransactionId: uuid(32),
        amount: -10_000,
        transferAccountId: savings,
        transferTransactionId: partPair,
      },
    ],
  });
  // The pair side was reconciled by hand in its own account: cleared is each side's own
  // (lab YR-32, 2026-12-12).
  facts = {
    ...facts,
    transactions: facts.transactions.map((t) =>
      t.id === b
        ? { ...t, cleared: "reconciled" }
        : // A split part's pair keeps a flag of its own (lab YR-33, 2026-12-12).
          t.id === partPair
          ? { ...t, flagColor: "blue" }
          : t,
    ),
  };
  return stateOf(facts, "2026-12-12", actor);
}

describe("updateTransaction", () => {
  it("writes only what changed, keeping the rest", () => {
    expect(runAction(updateTransaction, state(), { transactionId: plain, memo: "Dinner" })).toEqual(
      {
        ok: true,
        changes: [{ op: "update", type: "Transaction", row: { id: plain, memo: "Dinner" } }],
      },
    );
  });

  it("keeps a transfer's pair in step, without touching the pair's own state", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: a,
        amount: -70_000,
        date: "2026-12-11",
      }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: a, amount: -70_000, date: "2026-12-11" } },
        { op: "update", type: "Transaction", row: { id: b, amount: 70_000, date: "2026-12-11" } },
      ],
    });
  });

  it("shares memo and flag with the pair, but not cleared (YR-32, lab 2026-12-12)", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: a,
        memo: "Rent",
        flagColor: "red",
        cleared: "uncleared",
      }),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Transaction",
          row: { id: a, memo: "Rent", flagColor: "red", cleared: "uncleared" },
        },
        { op: "update", type: "Transaction", row: { id: b, memo: "Rent", flagColor: "red" } },
      ],
    });
  });

  // Approving or unapproving either side of a whole transfer does both, in the web app and the
  // API; a split part's pair keeps its own (lab YR-32, YR-33, 2026-12-12, session 7).
  it("shares approved with a whole transfer's pair, not with a split part's pair (YR-32, YR-33)", () => {
    expect(runAction(updateTransaction, state(), { transactionId: a, approved: false })).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: a, approved: false } },
        { op: "update", type: "Transaction", row: { id: b, approved: false } },
      ],
    });
    expect(
      runAction(updateTransaction, state(), { transactionId: parent, approved: false }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Transaction", row: { id: parent, approved: false } }],
    });
  });

  // The migration writes each side as YNAB holds it, approved included.
  it("writes approved on this side only when asked to (YR-32)", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: a, approved: false, sideOnly: true }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Transaction", row: { id: a, approved: false } }],
    });
  });

  // YNAB stores memo and flag per side: an API edit of one side's flag leaves the other's
  // (lab L-53, 2026-12-12), and a real plan holds pairs whose flags differ. The migration
  // writes each side as YNAB holds it.
  it("writes memo and flag on this side only when asked to (YR-32, L-53)", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: a,
        memo: "Rent",
        flagColor: "red",
        sideOnly: true,
      }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: a, memo: "Rent", flagColor: "red" } },
      ],
    });
  });

  it("edits from the pair's side as well", () => {
    expect(runAction(updateTransaction, state(), { transactionId: b, amount: 60_000 })).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: b, amount: 60_000 } },
        { op: "update", type: "Transaction", row: { id: a, amount: -60_000 } },
      ],
    });
  });

  it("deletes the pair when a transfer becomes an ordinary transaction", () => {
    const out = runAction(updateTransaction, state(), {
      transactionId: a,
      transferAccountId: null,
      categoryId: food,
    });
    expect(out).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "Transaction", key: { id: b } },
        {
          op: "update",
          type: "Transaction",
          row: {
            id: a,
            transferAccountId: null,
            transferTransactionId: null,
            payeeId: null,
            categoryId: food,
          },
        },
      ],
    });
  });

  it("refuses filing a transaction to Uncategorized by its id: YNAB stores no category", () => {
    const base = state();
    const uncategorized = uuid(99);
    const s = {
      ...base,
      categories: base.categories.map((c) =>
        c.kind === "uncategorized" ? { ...c, id: uncategorized } : c,
      ),
    };
    expect(
      runAction(updateTransaction, s, { transactionId: plain, categoryId: uncategorized }),
    ).toMatchObject({ ok: false, error: { code: "category.system" } });
  });

  it("re-runs the recording checks on the result", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: a, categoryId: food }),
    ).toMatchObject({ ok: false, error: { code: "transfer.category" } });
    expect(
      runAction(updateTransaction, state(), { transactionId: plain, date: "2026-12-13" }),
    ).toMatchObject({ ok: false, error: { code: "date.future" } });
  });

  it("refuses an unknown transaction, or the pair of a split part (edited through its split)", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: uuid(99), memo: "x" }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    for (const patch of [{ amount: 5_000 }, { date: "2026-12-01" }, { payeeId: uuid(99) }]) {
      expect(
        runAction(updateTransaction, state(), { transactionId: partPair, ...patch }),
      ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    }
  });

  it("edits a split part's pair: memo shared with its part, cleared and flag its own (YR-33)", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: partPair,
        memo: "Savings",
        cleared: "cleared",
        flagColor: "green",
      }),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Transaction",
          row: { id: partPair, memo: "Savings", cleared: "cleared", flagColor: "green" },
        },
        { op: "update", type: "Subtransaction", row: { id: uuid(32), memo: "Savings" } },
      ],
    });
  });
});

describe("a split part's pair written on its side only (YR-33)", () => {
  it("leaves the part's memo when asked to", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: partPair,
        memo: "Savings",
        sideOnly: true,
      }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Transaction", row: { id: partPair, memo: "Savings" } }],
    });
  });
});

describe("updateTransaction on a split", () => {
  it("keeps a transfer part's pair in step when the part changes", () => {
    const parts = [
      { subtransactionId: uuid(31), amount: -15_000, categoryId: fun },
      {
        subtransactionId: uuid(32),
        amount: -15_000,
        transferAccountId: savings,
        transferTransactionId: partPair,
      },
    ];
    expect(
      runAction(updateTransaction, state(), { transactionId: parent, subtransactions: parts }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: partPair, amount: 15_000 } },
        { op: "update", type: "Subtransaction", row: { id: uuid(31), amount: -15_000 } },
        { op: "update", type: "Subtransaction", row: { id: uuid(32), amount: -15_000 } },
      ],
    });
  });

  it("makes a split whole again with an empty list of parts", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: parent,
        subtransactions: [],
        categoryId: food,
      }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "Subtransaction", key: { id: uuid(31) } },
        { op: "delete", type: "Subtransaction", key: { id: uuid(32) } },
        { op: "delete", type: "Transaction", key: { id: partPair } },
        { op: "update", type: "Transaction", row: { id: parent, categoryId: food } },
      ],
    });
  });
});

describe("flags when a transfer changes shape (re-check of YR-32, YR-33)", () => {
  const flagged = (id: string, flagColor: string) => {
    const st = state();
    return {
      ...st,
      transactions: st.transactions.map((t) => (t.id === id ? { ...t, flagColor } : t)),
    } as typeof st;
  };

  it("shares the flag once a split becomes a whole transfer", () => {
    const out = runAction(updateTransaction, state(), {
      transactionId: parent,
      subtransactions: [],
      transferAccountId: savings,
      transferTransactionId: partPair,
      flagColor: "red",
    });
    const pairWrite = out.ok
      ? out.changes.find(
          (c) => c.op === "update" && c.type === "Transaction" && c.row["id"] === partPair,
        )
      : undefined;
    expect(pairWrite?.op === "update" && pairWrite.row["flagColor"]).toBe("red");
  });

  it("keeps the pair's flag once a whole transfer becomes a split part", () => {
    const out = runAction(updateTransaction, flagged(b, "purple"), {
      transactionId: a,
      transferAccountId: null,
      transferTransactionId: null,
      subtransactions: [
        { subtransactionId: uuid(41), amount: -30_000, categoryId: fun },
        {
          subtransactionId: uuid(42),
          amount: -20_000,
          transferAccountId: savings,
          transferTransactionId: b,
        },
      ],
    });
    expect(out.ok).toBe(true);
    const pairWrite = out.ok
      ? out.changes.find((c) => c.op === "update" && c.type === "Transaction" && c.row["id"] === b)
      : undefined;
    expect(pairWrite?.op === "update" && "flagColor" in pairWrite.row).toBe(false);
  });

  // The web app's "Move to Account" on a split part's pair moves it, keeping its id, and the
  // split's part then transfers to the new account; into a tracking account the part is left
  // Uncategorized; into the split's own account nothing moves (lab YR-33, 2026-12-12, session 7).
  it("moves a split part's pair: its part follows, the pair keeps its id (YR-33)", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: partPair, accountId: card }),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Transaction",
          row: { id: partPair, accountId: card },
        },
        {
          op: "update",
          type: "Subtransaction",
          row: { id: uuid(32), transferAccountId: card, payeeId: uuid(23) },
        },
      ],
    });
  });

  // The part keeps no category, which counts as Uncategorized: YNAB stores none (YR-10, L-94).
  it("moves a split part's pair into a tracking account, the part left uncategorised (YR-33)", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: partPair, accountId: tracking }),
    ).toEqual({
      ok: true,
      changes: [
        { op: "update", type: "Transaction", row: { id: partPair, accountId: tracking } },
        {
          op: "update",
          type: "Subtransaction",
          row: { id: uuid(32), transferAccountId: tracking, payeeId: uuid(24) },
        },
      ],
    });
  });

  // Review of 295dc39 (F2): a type given with the move is checked against, and written in, the
  // account the pair ends up in.
  it("takes a debt type given with a move into a loan, and the move is one change per row", () => {
    expect(
      runAction(updateTransaction, state(migrationActor("person-1")), {
        transactionId: partPair,
        accountId: loan,
        debtTransactionType: "interest",
        memo: "Loan",
      }),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Transaction",
          row: { id: partPair, accountId: loan, debtTransactionType: "interest", memo: "Loan" },
        },
        {
          op: "update",
          type: "Subtransaction",
          row: {
            id: uuid(32),
            transferAccountId: loan,
            payeeId: uuid(25),
            memo: "Loan",
          },
        },
      ],
    });
  });

  it("refuses a debt type given with a move out of a loan (YR-38)", () => {
    const moved = runAction(updateTransaction, state(migrationActor("person-1")), {
      transactionId: partPair,
      accountId: loan,
    });
    if (!moved.ok) throw new Error(moved.error.message);
    const inLoan = applyChanges(state(migrationActor("person-1")), moved.changes);
    expect(
      runAction(updateTransaction, inLoan, {
        transactionId: partPair,
        accountId: tracking,
        debtTransactionType: "charge",
      }),
    ).toMatchObject({
      ok: false,
      error: { message: "only loan accounts carry a debt type (FR-017)" },
    });
  });

  // Re-check of the F2 fix: a type given with the move is written even when it equals the
  // pair's value before the move, none included.
  it("writes a debt type given with a move that equals the pair's old one, none included", () => {
    const pairRow = (st: ReturnType<typeof state>) =>
      st.transactions.find((t) => t.id === partPair);
    const moveNone = runAction(updateTransaction, state(migrationActor("person-1")), {
      transactionId: partPair,
      accountId: loan,
      debtTransactionType: null,
    });
    if (!moveNone.ok) throw new Error(moveNone.error.message);
    expect(
      pairRow(applyChanges(state(migrationActor("person-1")), moveNone.changes)),
    ).toMatchObject({
      accountId: loan,
      debtTransactionType: null,
    });
  });

  it("refuses to move a split part's pair into the split's own account (YR-33)", () => {
    expect(
      runAction(updateTransaction, state(), { transactionId: partPair, accountId: checking }),
    ).toMatchObject({
      ok: false,
      error: { message: "a transfer needs two different accounts" },
    });
  });

  it("accepts a split part's pair edit that resends locked fields at their current value", () => {
    expect(
      runAction(updateTransaction, state(), {
        transactionId: partPair,
        date: "2026-12-10",
        amount: 10_000,
        memo: "x",
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("deleteTransaction", () => {
  it("deletes a transfer and its pair", () => {
    expect(runAction(deleteTransaction, state(), { transactionId: b })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "Transaction", key: { id: b } },
        { op: "delete", type: "Transaction", key: { id: a } },
      ],
    });
  });

  it("deletes a split's parts first, then their pairs and the parent (FR-016)", () => {
    expect(runAction(deleteTransaction, state(), { transactionId: parent })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "Subtransaction", key: { id: uuid(31) } },
        { op: "delete", type: "Subtransaction", key: { id: uuid(32) } },
        { op: "delete", type: "Transaction", key: { id: parent } },
        { op: "delete", type: "Transaction", key: { id: partPair } },
      ],
    });
  });

  it("refuses the pair of a split part, and an unknown transaction", () => {
    expect(runAction(deleteTransaction, state(), { transactionId: partPair })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(deleteTransaction, state(), { transactionId: uuid(99) })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });
});
