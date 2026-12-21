import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction } from "./define.ts";
import { recordTransaction, updateTransaction } from "./transactions.ts";

// The debt type of a transfer side (register YR-38): YNAB writes it from the side's account
// and sign, on creation and again when an edit moves the side (lab L-54, L-55, 2026-12-12).

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const tracking = uuid(2);
const loan = uuid(3);
const card = uuid(4);
const mortgage = uuid(6);
const food = uuid(5);
const tx = uuid(10);
const pair = uuid(11);

function initial(actor = "person-1"): PlanState {
  const facts = planFacts()
    .account(checking, "checking")
    .account(tracking, "otherAsset")
    .account(loan, "personalLoan")
    .account(card, "creditCard")
    .account(mortgage, "mortgage")
    .categoryNamed(food)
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
      payees: [
        payee(21, checking),
        payee(22, tracking),
        payee(23, loan),
        payee(24, card),
        payee(25, mortgage),
      ],
    },
    "2026-12-12",
    actor,
  );
}

const transfer = (overrides: Record<string, unknown> = {}) => ({
  transactionId: tx,
  accountId: checking,
  date: "2026-12-10",
  amount: -50_000,
  transferAccountId: loan,
  transferTransactionId: pair,
  // A transfer between the budget and a tracking or loan account carries its category.
  categoryId: food,
  cleared: "cleared",
  approved: true,
  ...overrides,
});

type Step = readonly ["record" | "update", unknown];

/** Records or edits in order on one plan, failing on a refusal. */
function run(...steps: Step[]) {
  return runAs("person-1", ...steps);
}

/** As run, by the migration: the only actor that gives YNAB's stored type (YR-38). */
function migrate(...steps: Step[]) {
  return runAs(migrationActor("person-1"), ...steps);
}

function runAs(actor: string, ...steps: Step[]) {
  let state = initial(actor);
  for (const [kind, input] of steps) {
    const out =
      kind === "record"
        ? runAction(recordTransaction, state, input)
        : runAction(updateTransaction, state, input);
    if (!out.ok) throw new Error(out.error.message);
    state = applyChanges(state, out.changes);
  }
  return state;
}

/** Each live transaction's account and debt type, by id. */
const debtTypes = (state: PlanState) =>
  Object.fromEntries(
    state.transactions.map((t) => [t.id, [t.accountId, t.debtTransactionType] as const]),
  );

describe("a transfer side's debt type on creation (YR-38, lab L-54, L-55d)", () => {
  it("is payment on the loan side of a transfer into the loan, none on the other", () => {
    expect(debtTypes(run(["record", transfer()]))).toEqual({
      [tx]: [checking, null],
      [pair]: [loan, "payment"],
    });
  });

  it("is payment on the entry when it starts on the loan side", () => {
    const entry = transfer({ accountId: loan, amount: 50_000, transferAccountId: checking });
    expect(debtTypes(run(["record", entry]))).toEqual({
      [tx]: [loan, "payment"],
      [pair]: [checking, null],
    });
  });

  it("is charge on the loan side of a transfer out of the loan, from either side", () => {
    const fromLoan = transfer({ accountId: loan, amount: -13_000, transferAccountId: checking });
    expect(debtTypes(run(["record", fromLoan]))).toEqual({
      [tx]: [loan, "charge"],
      [pair]: [checking, null],
    });
    expect(debtTypes(run(["record", transfer({ amount: 13_000 })]))).toEqual({
      [tx]: [checking, null],
      [pair]: [loan, "charge"],
    });
  });

  it("is payment on the pair of a split part into the loan", () => {
    const split = {
      ...transfer({ amount: -50_000 }),
      transferAccountId: undefined,
      transferTransactionId: undefined,
      categoryId: undefined,
      subtransactions: [
        { subtransactionId: uuid(31), amount: -30_000, categoryId: food },
        {
          subtransactionId: uuid(32),
          amount: -20_000,
          transferAccountId: loan,
          transferTransactionId: pair,
          categoryId: food,
        },
      ],
    };
    expect(debtTypes(run(["record", split]))).toEqual({
      [tx]: [checking, null],
      [pair]: [loan, "payment"],
    });
  });

  // A mortgage as the personal loan: in is payment, out is charge (lab session 7, 2026-12-12).
  it("follows the same rule in a mortgage", () => {
    const into = run(["record", transfer({ transferAccountId: mortgage, categoryId: food })]);
    expect(debtTypes(into)).toEqual({ [tx]: [checking, null], [pair]: [mortgage, "payment"] });
    const out = run([
      "record",
      transfer({ accountId: mortgage, amount: -6_000, transferAccountId: checking }),
    ]);
    expect(debtTypes(out)).toEqual({ [tx]: [mortgage, "charge"], [pair]: [checking, null] });
  });

  it("is none on a transfer into a credit card (none in 211 real card transfers)", () => {
    expect(
      debtTypes(run(["record", transfer({ transferAccountId: card, categoryId: undefined })])),
    ).toEqual({
      [tx]: [checking, null],
      [pair]: [card, null],
    });
  });

  it("is the entry's own when it gives one, none included (the migration gives YNAB's)", () => {
    const entry = transfer({
      accountId: loan,
      amount: 50_000,
      transferAccountId: checking,
      debtTransactionType: null,
    });
    expect(debtTypes(migrate(["record", entry]))[tx]).toEqual([loan, null]);
  });
});

// Every loan type alike, both tracking types never (lab session 8, 2026-12-12, API: student,
// medical and other debt, an asset and a liability, as the personal loan and mortgage before).
describe.each([
  ...(
    ["mortgage", "autoLoan", "studentLoan", "personalLoan", "medicalDebt", "otherDebt"] as const
  ).map((type) => [type, ["payment", "charge", "charge", "credit", "credit"]] as const),
  ...(["otherAsset", "otherLiability"] as const).map(
    (type) => [type, [null, null, null, null, null]] as const,
  ),
])("the debt types of a %s (YR-38)", (type, expected) => {
  const other = uuid(7);
  const state = () => {
    const facts = planFacts()
      .account(checking, "checking")
      .account(other, type)
      .categoryNamed(food)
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
    return stateOf({ ...facts, payees: [payee(21, checking), payee(27, other)] }, "2026-12-12");
  };
  const recorded = (input: Record<string, unknown>, id: string) => {
    const out = runAction(recordTransaction, state(), {
      transactionId: tx,
      date: "2026-12-10",
      categoryId: null,
      cleared: "cleared",
      approved: true,
      ...input,
    });
    if (!out.ok) throw new Error(out.error.message);
    return applyChanges(state(), out.changes).transactions.find((t) => t.id === id)
      ?.debtTransactionType;
  };

  it("follows the rule on a transfer in and out and on ordinary entries out, in and zero", () => {
    const transfer = { transferTransactionId: pair, categoryId: food };
    expect([
      recorded(
        { accountId: checking, amount: -2_000, transferAccountId: other, ...transfer },
        pair,
      ),
      recorded({ accountId: other, amount: -3_000, transferAccountId: checking, ...transfer }, tx),
      recorded({ accountId: other, amount: -1_000 }, tx),
      recorded({ accountId: other, amount: 1_000 }, tx),
      recorded({ accountId: other, amount: 0 }, tx),
    ]).toEqual(expected);
  });
});

describe("an ordinary loan entry's debt type (YR-38)", () => {
  // YNAB's API stored charge on every outflow and credit on every inflow or zero in a loan,
  // whatever type it was given (lab session 8, 2026-12-12; the web app's fee and credit agree).
  const ordinary = (amount: number) => ({
    transactionId: tx,
    accountId: loan,
    date: "2026-12-10",
    amount,
    categoryId: null,
    cleared: "cleared",
    approved: true,
  });

  it("is charge on an outflow, credit on an inflow or zero", () => {
    expect(debtTypes(run(["record", ordinary(-5_000)]))[tx]).toEqual([loan, "charge"]);
    expect(debtTypes(run(["record", ordinary(5_000)]))[tx]).toEqual([loan, "credit"]);
    expect(debtTypes(run(["record", ordinary(0)]))[tx]).toEqual([loan, "credit"]);
  });

  // YNAB's API: -4 flipped to +4 became credit; a transfer's loan side made ordinary with its
  // sign flipped in the same edit became charge (lab session 8, 2026-12-12).
  it("is written afresh when its sign flips", () => {
    const flipped = run(
      ["record", ordinary(-4_000)],
      ["update", { transactionId: tx, amount: 4_000 }],
    );
    expect(debtTypes(flipped)[tx]).toEqual([loan, "credit"]);
    const ended = run(
      ["record", transfer({ amount: -3_000 })],
      ["update", { transactionId: pair, transferAccountId: null, payeeId: null, amount: -3_000 }],
    );
    expect(debtTypes(ended)).toEqual({ [pair]: [loan, "charge"] });
  });
});

describe("a debt type given on an entry (YR-38)", () => {
  // YNAB's API ignores a type it is given and writes the rule's (lab session 8, 2026-12-12);
  // its web app offers no type to choose. Only the migration gives one: YNAB's stored value.
  // Ours refuses it from anyone else rather than drop it silently (kept ours, as for a
  // reconciliation time).
  it("is refused from anyone but the migration, on a record or an edit that changes it", () => {
    const given = transfer({ debtTransactionType: null });
    expect(runAction(recordTransaction, initial(), given)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    const state = run(["record", transfer()]);
    expect(
      runAction(updateTransaction, state, { transactionId: pair, debtTransactionType: "credit" }),
    ).toMatchObject({ ok: false, error: { code: "actor.migrationOnly" } });
  });

  // Re-check of 5f5660a (F2): outside a loan it is invalid input from anyone, on an edit too.
  it("is invalid input on an entry outside a loan, before it is the migration's", () => {
    const state = run(["record", transfer()]);
    expect(
      runAction(updateTransaction, state, { transactionId: tx, debtTransactionType: "interest" }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  // Review of 22d0907 (F1): an unknown account is a missing reference, not a debt-type error.
  it("reports an unknown account as missing when a type comes with the move", () => {
    const state = migrate([
      "record",
      transfer({ accountId: loan, amount: 5_000, transferAccountId: checking }),
    ]);
    expect(
      runAction(updateTransaction, state, {
        transactionId: tx,
        accountId: uuid(99),
        debtTransactionType: "credit",
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    // Re-check of d265d08: a person gets the same answer, the reference before the type.
    const byPerson = run(["record", transfer()]);
    expect(
      runAction(updateTransaction, byPerson, {
        transactionId: pair,
        accountId: uuid(99),
        debtTransactionType: "credit",
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });

  it("is accepted when an edit resends the stored value, as a whole row does", () => {
    const state = run(
      ["record", transfer()],
      ["update", { transactionId: pair, debtTransactionType: "payment", memo: "x" }],
    );
    expect(debtTypes(state)[pair]).toEqual([loan, "payment"]);
  });

  // Review of a474f35 (F1): a resent stored value is no type given, so a move still writes
  // the rule's, on an entry and on a split part's pair.
  it("does not hold the stored value against a move when an edit resends it", () => {
    const entry = {
      transactionId: tx,
      accountId: loan,
      date: "2026-12-10",
      amount: -4_000,
      categoryId: null,
      cleared: "cleared",
      approved: true,
    };
    const flipped = run(
      ["record", entry],
      ["update", { transactionId: tx, amount: 4_000, debtTransactionType: "charge" }],
    );
    expect(debtTypes(flipped)[tx]).toEqual([loan, "credit"]);
    const parts = [
      { subtransactionId: uuid(31), amount: -30_000, categoryId: food },
      {
        subtransactionId: uuid(32),
        amount: -20_000,
        transferAccountId: tracking,
        transferTransactionId: pair,
        categoryId: food,
      },
    ];
    const split = {
      ...transfer(),
      transferAccountId: undefined,
      transferTransactionId: undefined,
      categoryId: undefined,
      subtransactions: parts,
    };
    const moved = run(
      ["record", split],
      ["update", { transactionId: pair, accountId: loan, debtTransactionType: null }],
    );
    expect(debtTypes(moved)[pair]).toEqual([loan, "payment"]);
  });
});

describe("a transfer side's debt type on an edit (YR-38, lab L-55)", () => {
  it("becomes payment when the transfer's destination moves into the loan (L-55a)", () => {
    const state = run(
      ["record", transfer({ transferAccountId: tracking })],
      ["update", { transactionId: tx, transferAccountId: loan }],
    );
    expect(debtTypes(state)[pair]).toEqual([loan, "payment"]);
  });

  it("goes when the destination moves out of the loan, and the side stays editable (L-55b)", () => {
    const state = run(
      ["record", transfer()],
      ["update", { transactionId: tx, transferAccountId: tracking }],
      ["update", { transactionId: pair, memo: "edited on its own side" }],
    );
    expect(debtTypes(state)[pair]).toEqual([tracking, null]);
  });

  it("becomes charge when the sign flips and money leaves the loan (L-55c)", () => {
    const state = run(["record", transfer()], ["update", { transactionId: tx, amount: 12_000 }]);
    expect(debtTypes(state)[pair]).toEqual([loan, "charge"]);
  });

  it("goes when the entry itself moves out of the loan", () => {
    const entry = transfer({ accountId: loan, amount: 50_000, transferAccountId: checking });
    const state = run(["record", entry], ["update", { transactionId: tx, accountId: tracking }]);
    expect(debtTypes(state)[tx]).toEqual([tracking, null]);
  });

  it("stays as stored on an edit that does not move the side, none included", () => {
    const entry = transfer({
      accountId: loan,
      amount: 50_000,
      transferAccountId: checking,
      debtTransactionType: null,
    });
    const state = migrate(["record", entry], ["update", { transactionId: tx, memo: "changed" }]);
    expect(debtTypes(state)[tx]).toEqual([loan, null]);
  });

  it("goes from a split part's pair when the part moves out of the loan", () => {
    const parts = (to: string) => [
      { subtransactionId: uuid(31), amount: -30_000, categoryId: food },
      {
        subtransactionId: uuid(32),
        amount: -20_000,
        transferAccountId: to,
        transferTransactionId: pair,
        categoryId: food,
      },
    ];
    const split = {
      ...transfer(),
      transferAccountId: undefined,
      transferTransactionId: undefined,
      categoryId: undefined,
      subtransactions: parts(loan),
    };
    const state = run(
      ["record", split],
      ["update", { transactionId: tx, subtransactions: parts(tracking) }],
    );
    expect(debtTypes(state)[pair]).toEqual([tracking, null]);
  });
});

describe("a debt type given on a split part's pair (FR-017, YR-33)", () => {
  const splitInto = (to: string) => ({
    ...transfer(),
    transferAccountId: undefined,
    transferTransactionId: undefined,
    categoryId: undefined,
    subtransactions: [
      { subtransactionId: uuid(31), amount: -30_000, categoryId: food },
      {
        subtransactionId: uuid(32),
        amount: -20_000,
        transferAccountId: to,
        transferTransactionId: pair,
        categoryId: food,
      },
    ],
  });

  it("is taken on its own side in a loan: the migration gives YNAB's", () => {
    const state = migrate(
      ["record", splitInto(loan)],
      ["update", { transactionId: pair, debtTransactionType: null, sideOnly: true }],
    );
    expect(debtTypes(state)[pair]).toEqual([loan, null]);
  });

  it("is refused outside a loan account, as on any entry", () => {
    const state = migrate(["record", splitInto(tracking)]);
    expect(
      runAction(updateTransaction, state, { transactionId: pair, debtTransactionType: "payment" }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });
});

describe("a transfer side made ordinary keeps its debt type (YR-38)", () => {
  // YNAB's API, the loan side of a transfer into the loan made ordinary: it kept `payment`
  // (lab, session 7, 2026-12-12).
  it("keeps payment on the loan side once its transfer ends", () => {
    const state = run(
      ["record", transfer()],
      ["update", { transactionId: pair, transferAccountId: null, payeeId: null, categoryId: null }],
    );
    expect(debtTypes(state)).toEqual({ [pair]: [loan, "payment"] });
  });

  // The same API edit gave no category: the loan side drops the one its budget side carried.
  it("ends the transfer on the loan side without a category being given", () => {
    const state = run(
      ["record", transfer()],
      ["update", { transactionId: pair, transferAccountId: null, payeeId: null }],
    );
    expect(state.transactions).toMatchObject([
      { id: pair, accountId: loan, categoryId: null, debtTransactionType: "payment" },
    ]);
  });

  // Review of b00de67 (F1): the kept type belongs to the loan; a side the same edit moves out
  // of the loan carries none, as any entry outside a loan (YR-38).
  it("carries none when the same edit moves the side out of the loan", () => {
    const state = run(
      ["record", transfer()],
      [
        "update",
        { transactionId: pair, transferAccountId: null, payeeId: null, accountId: tracking },
      ],
    );
    expect(debtTypes(state)).toEqual({ [pair]: [tracking, null] });
  });

  // YNAB's API, the loan side's transfer ended and the side moved to checking in one edit:
  // accepted, Uncategorized, no debt type (lab session 7, 2026-12-12; review of b00de67, F4).
  it("lands Uncategorized with none when the same edit moves the side to a budget account", () => {
    const state = run(
      ["record", transfer()],
      [
        "update",
        { transactionId: pair, transferAccountId: null, payeeId: null, accountId: checking },
      ],
    );
    expect(state.transactions).toMatchObject([
      { id: pair, accountId: checking, categoryId: null, debtTransactionType: null },
    ]);
  });

  it("takes the type the edit gives, none included", () => {
    const state = migrate(
      ["record", transfer()],
      [
        "update",
        {
          transactionId: pair,
          transferAccountId: null,
          payeeId: null,
          categoryId: null,
          debtTransactionType: null,
        },
      ],
    );
    expect(debtTypes(state)).toEqual({ [pair]: [loan, null] });
  });
});

describe("an entry that becomes a transfer takes the rule's debt type (YR-38)", () => {
  const plainLoan = (amount: number, debtTransactionType: string) => ({
    transactionId: tx,
    accountId: loan,
    date: "2026-12-10",
    amount,
    categoryId: null,
    cleared: "cleared",
    approved: true,
    debtTransactionType,
  });

  it("gets charge when a plain loan outflow becomes a transfer out of the loan", () => {
    const state = migrate(
      ["record", plainLoan(-50_000, "interest")],
      [
        "update",
        {
          transactionId: tx,
          transferAccountId: checking,
          transferTransactionId: pair,
          categoryId: food,
        },
      ],
    );
    expect(debtTypes(state)).toEqual({ [tx]: [loan, "charge"], [pair]: [checking, null] });
  });

  it("gets payment when a plain loan entry becomes a transfer into the loan", () => {
    const state = migrate(
      ["record", plainLoan(-50_000, "charge")],
      [
        "update",
        {
          transactionId: tx,
          amount: 50_000,
          transferAccountId: checking,
          transferTransactionId: pair,
          categoryId: food,
        },
      ],
    );
    expect(debtTypes(state)[tx]).toEqual([loan, "payment"]);
  });

  it("is not refused for a type the edit never gave when the entry leaves the loan", () => {
    const state = migrate(
      ["record", plainLoan(-50_000, "interest")],
      [
        "update",
        {
          transactionId: tx,
          accountId: checking,
          transferAccountId: loan,
          transferTransactionId: pair,
          categoryId: food,
        },
      ],
    );
    expect(debtTypes(state)).toEqual({ [tx]: [checking, null], [pair]: [loan, "payment"] });
  });

  // YNAB's API, a zero transfer entered on either side: the loan side is payment (lab
  // session 8, 2026-12-12). The test said none, an assumption the lab disproved.
  it("is payment on a zero transfer's loan side, entered on either side", () => {
    expect(debtTypes(run(["record", transfer({ amount: 0 })]))[pair]).toEqual([loan, "payment"]);
    const fromLoan = transfer({ accountId: loan, amount: 0, transferAccountId: checking });
    expect(debtTypes(run(["record", fromLoan]))[tx]).toEqual([loan, "payment"]);
  });
});
