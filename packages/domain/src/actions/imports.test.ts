import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { accountBalances } from "../engine/accountBalances.ts";
import type { PlanState } from "../ontology/objects.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type ActionResult } from "./define.ts";
import {
  approveTransactions,
  importOutcome,
  importTransactions,
  matchTransactions,
  rejectTransactions,
  unmatchTransaction,
} from "./imports.ts";
import { deleteTransaction, recordTransaction, updateTransaction } from "./transactions.ts";
import { deleteCategory } from "./categories.ts";
import { moveTransactions } from "./bulk.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const food = uuid(2);
const home = uuid(3);
const shop = uuid(4);
const base = (): PlanState =>
  stateOf(
    planFacts("2026-11").account(checking, "checking").categoryNamed(food).build(),
    "2026-12-21",
  );

/** One import's input: each row gets its own transaction and payee ids, from 100 up. */
const input = (rows: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  accountId: checking,
  includeBeforeReconciled: false,
  ...extra,
  rows: rows.map((row, i) => ({
    transactionId: uuid(100 + i),
    payeeId: uuid(200 + i),
    date: "2026-12-10",
    amount: -294_230,
    payeeText: "CORNER SHOP",
    ...row,
  })),
});

const imported = (state: PlanState, raw: unknown): PlanState => {
  const result = runAction(importTransactions, state, raw);
  if (!result.ok) throw new Error(result.error.message);
  return applyChanges(state, result.changes);
};

describe("importTransactions", () => {
  it("keeps an imported transaction's import fields through an edit (FR-002, R3)", () => {
    const after = imported(base(), input([{}]));
    const result = runAction(updateTransaction, after, {
      transactionId: uuid(100),
      memo: "groceries",
      categoryId: food,
    });
    const edited = result.ok ? applyChanges(after, result.changes) : after;
    expect(edited.transactions[0]).toMatchObject({
      memo: "groceries",
      importId: after.transactions[0]?.importId,
      importPayeeName: "Corner Shop",
      importPayeeNameOriginal: "CORNER SHOP",
    });
    expect(after.transactions[0]?.importId).not.toBeNull();
  });

  it("files a row under the payee a renaming rule names, and leaves earlier imports as they were (US3-AS2, FR-011)", () => {
    const first = imported(base(), input([{ payeeText: "PAYPAL *NETFLIX.COM 1" }]));
    const own = first.payees.find((p) => p.kind === "standard");
    const netflix = uuid(5);
    const withRule: PlanState = {
      ...first,
      payees: [
        ...first.payees,
        {
          id: netflix,
          planId: first.plan.id,
          name: "Netflix",
          transferAccountId: null,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      ],
      payeeRenameRules: [
        {
          id: uuid(6),
          planId: first.plan.id,
          payeeId: netflix,
          operator: "contains",
          operand: "netflix",
          operandKey: "netflix",
        },
      ],
    };
    const after = imported(
      withRule,
      input([
        {
          transactionId: uuid(110),
          payeeId: uuid(210),
          amount: -15_990,
          payeeText: "PAYPAL *NETFLIX.COM 2",
        },
      ]),
    );
    expect(after.transactions.map((t) => [t.id, t.payeeId, t.importPayeeName])).toEqual([
      [uuid(100), own?.id, "Paypal *netflix.com 1"],
      [uuid(110), netflix, "Paypal *netflix.com 2"],
    ]);
    expect(after.payees).toHaveLength(withRule.payees.length);
  });

  it("creates a file's rows with YNAB ids, cleared and awaiting approval, under one new payee (US1-AS1, L-117)", () => {
    const after = imported(base(), input([{}, {}]));
    const payee = after.payees.find((p) => p.name === "Corner Shop");
    expect(after.payees.filter((p) => p.kind === "standard")).toHaveLength(1);
    expect(after.transactions.map((t) => ({ ...t }))).toEqual([
      expect.objectContaining({
        id: uuid(100),
        accountId: checking,
        date: "2026-12-10",
        amount: -294_230,
        payeeId: payee?.id,
        categoryId: null,
        cleared: "cleared",
        approved: false,
        importId: "YNAB:-294230:2026-12-10:1",
        importPayeeName: "Corner Shop",
        importPayeeNameOriginal: "CORNER SHOP",
        matchedTransactionId: null,
      }),
      expect.objectContaining({
        id: uuid(101),
        payeeId: payee?.id,
        importId: "YNAB:-294230:2026-12-10:2",
      }),
    ]);
  });

  it("creates nothing for an id already in the account or blocked there (US1-AS2, FR-002)", () => {
    const once = imported(base(), input([{}, {}]));
    const again = input([
      { transactionId: uuid(110) },
      { transactionId: uuid(111) },
      { transactionId: uuid(112) },
    ]);
    const blocked: PlanState = {
      ...once,
      blockedImportIds: [
        {
          planId: once.plan.id,
          accountId: checking,
          importId: "YNAB:-294230:2026-12-10:3",
          blockedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
    };
    expect(imported(blocked, again).transactions.map((t) => t.id)).toEqual([uuid(100), uuid(101)]);
  });

  it("creates nothing for an id an earlier row of the same import brought, created or matched (FR-002)", () => {
    const entered = stateOf(
      planFacts("2026-11")
        .account(checking, "checking")
        .transaction(checking, "2026-12-10", -5_000, null, { id: uuid(50) })
        .build(),
      "2026-12-21",
    );
    const after = imported(
      entered,
      input([
        { importId: "bank-1" },
        { importId: "bank-1" },
        { importId: "bank-2", amount: -5_000 },
        { importId: "bank-2", amount: -5_000 },
      ]),
    );
    expect(after.transactions.map((t) => t.id)).toEqual([uuid(50), uuid(100)]);
    expect(after.matchedPartners.map((p) => p.id)).toEqual([uuid(102)]);
  });

  it("files a row under its own category, else the payee's latest entered one, and counts it unapproved (US1-AS5, FR-003)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .categoryNamed(food)
      .categoryNamed(home)
      .transaction(checking, "2026-12-01", -1_000, home, { id: uuid(50), payeeId: shop })
      .transaction(checking, "2026-11-01", -1_000, food, { id: uuid(51), payeeId: shop })
      .transaction(checking, "2026-12-02", -1_000, null, { id: uuid(52), payeeId: shop })
      .build();
    const withShop: PlanState = stateOf(
      {
        ...facts,
        payees: [
          {
            id: shop,
            planId: facts.plan.id,
            name: "Corner Shop",
            transferAccountId: null,
            hidden: false,
            kind: "standard",
            renameOnImport: true,
            categorization: "history",
            // What history wrote: the last entered with a category (id 51, food), whatever its date (R6).
            defaultCategoryId: food,
          },
        ],
      },
      "2026-12-21",
    );
    const after = imported(
      withShop,
      input([{ categoryId: home, amount: -5_000, payeeText: "NEW PLACE" }, { amount: -7_000 }]),
    );
    expect(
      after.transactions.filter((t) => t.importId !== null).map((t) => [t.payeeId, t.categoryId]),
    ).toEqual([
      [uuid(200), home],
      [shop, food],
    ]);
    const balance = (state: PlanState) => accountBalances(state, state.today).get(checking)?.total;
    expect(balance(after)).toBe((balance(withShop) ?? 0) - 12_000);
  });

  describe("cut-offs (US1-AS10, FR-006)", () => {
    const opening = uuid(5);
    const reconciledAccount = (): PlanState => {
      const facts = planFacts("2026-11")
        .account(checking, "checking")
        .transaction(checking, "2026-12-05", 100_000, null, { id: uuid(60), payeeId: opening })
        .transaction(checking, "2026-12-20", -1_000, null, { id: uuid(61), cleared: "reconciled" })
        .build();
      return stateOf(
        {
          ...facts,
          payees: [
            {
              id: opening,
              planId: facts.plan.id,
              name: "Starting Balance",
              transferAccountId: null,
              hidden: false,
              kind: "startingBalance",
              renameOnImport: true,
              categorization: "history",
              defaultCategoryId: null,
            },
          ],
        },
        "2026-12-21",
      );
    };
    const dates = (state: PlanState) =>
      state.transactions.filter((t) => t.importId !== null).map((t) => t.date);
    const file = [{ date: "2026-12-16" }, { date: "2026-12-17" }, { date: "2026-12-04" }];

    it("leaves out a file's rows more than three days before the last reconciled one", () => {
      expect(dates(imported(reconciledAccount(), input(file)))).toEqual(["2026-12-17"]);
    });

    it("includes them when the member asks", () => {
      expect(
        dates(imported(reconciledAccount(), input(file, { includeBeforeReconciled: true }))),
      ).toEqual(["2026-12-16", "2026-12-17", "2026-12-04"]);
    });

    it("imports a file's row dated before the starting balance (Lab L-122)", () => {
      const open = reconciledAccount();
      const unreconciled: PlanState = {
        ...open,
        transactions: open.transactions.filter((t) => t.cleared !== "reconciled"),
      };
      expect(dates(imported(unreconciled, input([{ date: "2026-12-04" }])))).toEqual([
        "2026-12-04",
      ]);
    });

    it("applies neither to an API row (L-117)", () => {
      const api = [
        { date: "2026-12-10", importId: "bank-1" },
        { date: "2026-11-30", importId: "bank-2" },
      ];
      expect(dates(imported(reconciledAccount(), input(api)))).toEqual([
        "2026-12-10",
        "2026-11-30",
      ]);
    });
  });

  describe("matching on arrival (US1-AS3, FR-004, L-106)", () => {
    const entered = (cleared: "uncleared" | "reconciled" = "uncleared"): PlanState =>
      stateOf(
        planFacts("2026-11")
          .account(checking, "checking")
          .categoryNamed(food)
          .transaction(checking, "2026-12-03", -50_000, food, {
            id: uuid(70),
            memo: "groceries",
            cleared,
            approved: true,
          })
          .build(),
        "2026-12-21",
      );
    const row = { date: "2026-12-12", amount: -50_000, payeeText: "MARKET 42" };

    it("folds a file row into the entered transaction, approved and cleared, keeping the entered fields", () => {
      const after = imported(entered(), input([row]));
      expect(after.transactions).toEqual([
        expect.objectContaining({
          id: uuid(70),
          date: "2026-12-03",
          amount: -50_000,
          categoryId: food,
          memo: "groceries",
          cleared: "cleared",
          approved: true,
          importId: "YNAB:-50000:2026-12-12:1",
          importPayeeName: "Market 42",
          importPayeeNameOriginal: "MARKET 42",
          matchedTransactionId: uuid(100),
        }),
      ]);
      expect(after.matchedPartners.map((p) => [p.id, p.transactionId, p.enteredBefore])).toEqual([
        [uuid(100), uuid(70), { amount: -50_000, cleared: "uncleared", approved: true }],
      ]);
      expect(after.matchedPartners[0]?.fields).toMatchObject({
        date: "2026-12-12",
        amount: -50_000,
        importId: "YNAB:-50000:2026-12-12:1",
      });
    });

    it("leaves an API row's match awaiting approval, its import id on the partner alone, and a reconciled one reconciled (L-106, L-122)", () => {
      const api = { ...row, importId: "bank-9", approved: true };
      const after = imported(entered("reconciled"), input([api]));
      expect(after.transactions).toEqual([
        expect.objectContaining({
          id: uuid(70),
          cleared: "reconciled",
          approved: false,
          importId: null,
          importPayeeName: "MARKET 42",
          matchedTransactionId: uuid(100),
        }),
      ]);
      expect(after.matchedPartners[0]?.fields.importId).toBe("bank-9");
      expect(importOutcome(after, input([{ ...api, transactionId: uuid(130) }]))).toEqual({
        ok: true,
        rows: ["duplicate"],
      });
    });

    it("matches one row per entered transaction; the second row is created", () => {
      const after = imported(entered(), input([row, row]));
      expect(after.transactions.map((t) => [t.id, t.matchedTransactionId])).toEqual([
        [uuid(70), uuid(100)],
        [uuid(101), null],
      ]);
    });
  });

  describe("a scheduled occurrence (US1-AS4, R4)", () => {
    const rent = uuid(80);
    const scheduled = (): PlanState => {
      const facts = planFacts("2026-11").account(checking, "checking").categoryNamed(food).build();
      return stateOf(
        {
          ...facts,
          scheduledTransactions: [
            {
              id: rent,
              planId: facts.plan.id,
              accountId: checking,
              frequency: "monthly",
              dateFirst: isoDate("2026-11-05"),
              dateNext: isoDate("2026-12-05"),
              amount: money(-900_000),
              payeeId: null,
              categoryId: food,
              transferAccountId: null,
              memo: "rent",
              flagColor: null,
            },
          ],
        },
        "2026-12-21",
      );
    };
    const row = { date: "2026-12-07", amount: -900_000, payeeText: "LANDLORD" };

    it("enters the occurrence on its date, matches it and moves the schedule on", () => {
      const after = imported(
        scheduled(),
        input([{ ...row, occurrence: { transactionId: uuid(90) } }]),
      );
      expect(after.transactions).toEqual([
        expect.objectContaining({
          id: uuid(90),
          date: "2026-12-05",
          categoryId: food,
          memo: "rent",
          cleared: "cleared",
          approved: true,
          importId: "YNAB:-900000:2026-12-07:1",
          matchedTransactionId: uuid(100),
        }),
      ]);
      expect(after.scheduledTransactions.map((t) => t.dateNext)).toEqual(["2027-01-05"]);
    });

    it("refuses a row that matches one without the occurrence's id", () => {
      expect(runAction(importTransactions, scheduled(), input([row]))).toMatchObject({
        ok: false,
        error: { code: "input.invalid" },
      });
    });
  });

  it("imports into a closed account, which stays closed, and imports a zero amount (EC, L-117)", () => {
    const open = base();
    const closed: PlanState = {
      ...open,
      accounts: open.accounts.map((a) => ({ ...a, closed: true })),
    };
    const after = imported(closed, input([{ amount: 0 }]));
    expect(after.transactions.map((t) => t.amount)).toEqual([0]);
    expect(after.accounts.map((a) => a.closed)).toEqual([true]);
  });

  it("refuses an amount that is not whole milliunits as input, not by throwing (review F9)", () => {
    for (const amount of [1.5, 2 ** 60]) {
      expect(runAction(importTransactions, base(), input([{ amount }]))).toMatchObject({
        ok: false,
        error: { code: "input.invalid" },
      });
    }
  });

  it("keeps an API row's flag, category, cleared and approved, else uncleared and awaiting approval (FR-003, L-117)", () => {
    const after = imported(
      base(),
      input([
        {
          importId: "bank-1",
          flagColor: "red",
          categoryId: food,
          cleared: "cleared",
          approved: true,
        },
        { importId: "bank-2", amount: -1_000, payeeText: "OTHER" },
      ]),
    );
    expect(
      after.transactions.map((t) => [t.flagColor, t.categoryId, t.cleared, t.approved]),
    ).toEqual([
      ["red", food, "cleared", true],
      [null, null, "uncleared", false],
    ]);
  });

  it("reports each row created, matched or skipped as a duplicate, blocked or before a cut-off (contract)", () => {
    const once = imported(base(), input([{ importId: "bank-1" }]));
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-10", -1_000, null, { id: uuid(60) })
      .transaction(checking, "2026-12-20", -2_000, null, { id: uuid(61), cleared: "reconciled" })
      .build();
    const state: PlanState = {
      ...stateOf(
        { ...facts, transactions: [...facts.transactions, ...once.transactions] },
        "2026-12-21",
      ),
      payees: once.payees,
      blockedImportIds: [
        {
          planId: "plan",
          accountId: checking,
          importId: "bank-2",
          blockedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
    };
    const rows = [
      { importId: "bank-1" },
      { importId: "bank-2" },
      { importId: "bank-3", amount: -1_000 },
      { date: "2026-12-01" },
      { importId: "bank-4", amount: -3_000 },
    ];
    expect(importOutcome(state, input(rows))).toEqual({
      ok: true,
      rows: ["duplicate", "blocked", "matched", "beforeCutOff", "created"],
    });
  });
});

describe("matchTransactions and unmatchTransaction (FR-005, R4)", () => {
  const savings = uuid(9);
  const enteredId = uuid(70);
  /** An entered −40.00 on the 1st, cleared and approved, and an import of −41.50 on the 20th. */
  const apart = (): PlanState => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .categoryNamed(food)
      .transaction(checking, "2026-12-01", -40_000, food, {
        id: enteredId,
        memo: "mine",
        cleared: "cleared",
      })
      .transaction(savings, "2026-12-01", -41_500, null, { id: uuid(71) })
      .build();
    return imported(stateOf(facts, "2026-12-21"), input([{ date: "2026-12-20", amount: -41_500 }]));
  };
  const run = <I>(
    action: Parameters<typeof runAction<PlanState, I>>[0],
    state: PlanState,
    raw: unknown,
  ) => {
    const result = runAction(action, state, raw);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  const match = (state: PlanState, enteredTransactionId = enteredId) =>
    run(matchTransactions, state, { importedTransactionId: uuid(100), enteredTransactionId });

  it("matches by hand whatever the dates and amounts, keeping the bank's amount and the entered state (US1-AS7, L-107)", () => {
    const before = apart();
    const after = match({
      ...before,
      transactions: before.transactions.map((t) =>
        t.id === enteredId ? { ...t, approved: false } : t,
      ),
    });
    expect(after.transactions.filter((t) => t.accountId === checking)).toEqual([
      expect.objectContaining({
        id: enteredId,
        date: "2026-12-01",
        amount: -41_500,
        memo: "mine",
        cleared: "cleared",
        approved: false,
        importId: "YNAB:-41500:2026-12-20:1",
        matchedTransactionId: uuid(100),
      }),
    ]);
    expect(after.matchedPartners.map((p) => [p.id, p.transactionId])).toEqual([
      [uuid(100), enteredId],
    ]);
  });

  it("refuses across accounts, a side already matched, and a first side that is not imported", () => {
    const state = apart();
    const code = (raw: unknown) => {
      const result = runAction(matchTransactions, state, raw);
      return result.ok ? "ok" : result.error.code;
    };
    expect(code({ importedTransactionId: uuid(100), enteredTransactionId: uuid(71) })).toBe(
      "match.account",
    );
    expect(code({ importedTransactionId: enteredId, enteredTransactionId: uuid(100) })).toBe(
      "match.notImported",
    );
    const matched = match(state);
    const again = runAction(matchTransactions, matched, {
      importedTransactionId: enteredId,
      enteredTransactionId: enteredId,
    });
    expect(again).toMatchObject({ ok: false, error: { code: "match.taken" } });
  });

  it("unmatches to both sides as matched, the live row's amount, cleared and approval restored, its memo edit kept (US1-AS6, L-107)", () => {
    const matched = match(apart());
    const edited: PlanState = {
      ...matched,
      transactions: matched.transactions.map((t) =>
        t.id === enteredId
          ? { ...t, amount: money(-45_000), cleared: "reconciled", approved: true, memo: "edited" }
          : t,
      ),
    };
    const after = run(unmatchTransaction, edited, { transactionId: enteredId });
    expect(after.matchedPartners).toEqual([]);
    expect(after.transactions.filter((t) => t.accountId === checking)).toEqual([
      expect.objectContaining({
        id: enteredId,
        amount: -40_000,
        cleared: "cleared",
        approved: true,
        memo: "edited",
        importId: null,
        importPayeeName: null,
        importPayeeNameOriginal: null,
        matchedTransactionId: null,
      }),
      expect.objectContaining({
        id: uuid(100),
        date: "2026-12-20",
        amount: -41_500,
        cleared: "cleared",
        approved: false,
        importId: "YNAB:-41500:2026-12-20:1",
        importPayeeNameOriginal: "CORNER SHOP",
      }),
    ]);
  });

  it("refuses to unmatch a match carried without its partner (match.partnerUnknown, R13)", () => {
    const matched = match(apart());
    const carried: PlanState = { ...matched, matchedPartners: [] };
    expect(runAction(unmatchTransaction, carried, { transactionId: enteredId })).toMatchObject({
      ok: false,
      error: { code: "match.partnerUnknown" },
    });
  });

  it("refuses an entered side an API row already matched (match.taken, review F1)", () => {
    const api = run(
      importTransactions,
      apart(),
      input([
        {
          transactionId: uuid(150),
          payeeId: uuid(250),
          date: "2026-12-05",
          amount: -40_000,
          importId: "bank-1",
        },
      ]),
    );
    expect(api.transactions.find((t) => t.id === enteredId)?.matchedTransactionId).toBe(uuid(150));
    expect(
      runAction(matchTransactions, api, {
        importedTransactionId: uuid(100),
        enteredTransactionId: enteredId,
      }),
    ).toMatchObject({ ok: false, error: { code: "match.taken" } });
  });

  it("refuses a split entered side whose amount the bank's would change, as YNAB does (input.invalid, review F2, Lab L-132)", () => {
    const state = apart();
    const split: PlanState = {
      ...state,
      subtransactions: [-15_000, -25_000].map((amount, i) => ({
        id: uuid(120 + i),
        transactionId: enteredId,
        amount: money(amount),
        categoryId: food,
        transferAccountId: null,
        transferTransactionId: null,
        payeeId: null,
        memo: null,
      })),
    };
    expect(
      runAction(matchTransactions, split, {
        importedTransactionId: uuid(100),
        enteredTransactionId: enteredId,
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("matches a transfer by hand at the bank's amount, its other side moving with it (Lab L-132)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .build();
    const transferPayee = (id: string, account: string) => ({
      id,
      planId: facts.plan.id,
      name: `Transfer : ${account}`,
      transferAccountId: account,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    const start = stateOf(
      { ...facts, payees: [transferPayee(uuid(21), checking), transferPayee(uuid(22), savings)] },
      "2026-12-21",
    );
    const entered = run(recordTransaction, start, {
      transactionId: uuid(70),
      accountId: checking,
      date: "2026-12-01",
      amount: -30_000,
      transferAccountId: savings,
      transferTransactionId: uuid(71),
      cleared: "uncleared",
      approved: true,
    });
    const apartRows = imported(entered, input([{ date: "2026-12-20", amount: -31_000 }]));
    const matched = run(matchTransactions, apartRows, {
      importedTransactionId: uuid(100),
      enteredTransactionId: uuid(70),
    });
    const amountOf = (state: PlanState, id: string) =>
      state.transactions.find((t) => t.id === id)?.amount;
    expect([amountOf(matched, uuid(70)), amountOf(matched, uuid(71))]).toEqual([-31_000, 31_000]);
    const unmatched = run(unmatchTransaction, matched, { transactionId: uuid(70) });
    expect([amountOf(unmatched, uuid(70)), amountOf(unmatched, uuid(71))]).toEqual([
      -30_000, 30_000,
    ]);
  });

  it("refuses a split or transfer import by hand, and unmatching what is not matched (input.invalid)", () => {
    const state = apart();
    const split: PlanState = {
      ...state,
      subtransactions: [
        {
          id: uuid(110),
          transactionId: uuid(100),
          amount: money(-41_500),
          categoryId: food,
          transferAccountId: null,
          transferTransactionId: null,
          payeeId: null,
          memo: null,
        },
      ],
    };
    const code = (result: ActionResult) => (result.ok ? "ok" : result.error.code);
    expect(
      code(
        runAction(matchTransactions, split, {
          importedTransactionId: uuid(100),
          enteredTransactionId: enteredId,
        }),
      ),
    ).toBe("input.invalid");
    const transfer: PlanState = {
      ...state,
      transactions: state.transactions.map((t) =>
        t.id === uuid(100) ? { ...t, transferAccountId: savings } : t,
      ),
    };
    expect(
      code(
        runAction(matchTransactions, transfer, {
          importedTransactionId: uuid(100),
          enteredTransactionId: enteredId,
        }),
      ),
    ).toBe("input.invalid");
    expect(code(runAction(unmatchTransaction, state, { transactionId: enteredId }))).toBe(
      "input.invalid",
    );
  });
});

describe("approveTransactions and rejectTransactions (FR-005)", () => {
  const blockedAt = "2026-12-21T10:00:00.000Z";
  const apply = (state: PlanState, result: ActionResult) => {
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };

  it("rejects an import, which never imports into that account again (US1-AS8)", () => {
    const once = imported(base(), input([{}]));
    const after = apply(
      once,
      runAction(rejectTransactions, once, { transactionIds: [uuid(100)], blockedAt }),
    );
    expect(after.transactions).toEqual([]);
    expect(after.blockedImportIds).toEqual([
      { planId: "plan", accountId: checking, importId: "YNAB:-294230:2026-12-10:1", blockedAt },
    ]);
    expect(importOutcome(after, input([{ transactionId: uuid(120) }]))).toEqual({
      ok: true,
      rows: ["blocked"],
    });
  });

  it("rejecting a pending match keeps the entered transaction as it was and blocks the import (Lab L-123, review F5)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-08", -294_230, null, { id: uuid(70), memo: "mine" })
      .build();
    const before = stateOf(facts, "2026-12-21");
    const matched = imported(before, input([{ importId: "bank-1", approved: true }]));
    expect(matched.transactions[0]?.approved).toBe(false);
    const after = apply(
      matched,
      runAction(rejectTransactions, matched, { transactionIds: [uuid(70)], blockedAt }),
    );
    expect(after.transactions).toEqual(before.transactions);
    // The same id twice rejects once (re-check of review F5).
    const twice = apply(
      matched,
      runAction(rejectTransactions, matched, { transactionIds: [uuid(70), uuid(70)], blockedAt }),
    );
    expect(twice.transactions).toEqual(before.transactions);
    expect(after.matchedPartners).toEqual([]);
    expect(after.blockedImportIds.map((b) => b.importId)).toEqual(["bank-1"]);
  });

  it("unmatching a transfer side edited since the match restores both sides (branch review F1)", () => {
    const savings = uuid(9);
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .build();
    const transferPayee = (id: string, account: string) => ({
      id,
      planId: facts.plan.id,
      name: `Transfer : ${account}`,
      transferAccountId: account,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    const start = stateOf(
      { ...facts, payees: [transferPayee(uuid(21), checking), transferPayee(uuid(22), savings)] },
      "2026-12-21",
    );
    const applied = (state: PlanState, result: ActionResult) => {
      if (!result.ok) throw new Error(result.error.message);
      return applyChanges(state, result.changes);
    };
    const moved = applied(
      start,
      runAction(recordTransaction, start, {
        transactionId: uuid(70),
        accountId: checking,
        date: "2026-12-08",
        amount: -50_000,
        transferAccountId: savings,
        transferTransactionId: uuid(71),
        cleared: "uncleared",
        approved: true,
      }),
    );
    const matched = imported(moved, input([{ importId: "bank-1", amount: -50_000 }]));
    expect(matched.transactions.find((t) => t.id === uuid(70))?.matchedTransactionId).toBe(
      uuid(100),
    );
    const edited = applied(
      matched,
      runAction(updateTransaction, matched, { transactionId: uuid(70), amount: -60_000 }),
    );
    const after = applied(
      edited,
      runAction(unmatchTransaction, edited, { transactionId: uuid(70) }),
    );
    const amountOf = (id: string) => after.transactions.find((t) => t.id === id)?.amount;
    expect([amountOf(uuid(70)), amountOf(uuid(71))]).toEqual([-50_000, 50_000]);
  });

  it("unmatching or rejecting a split whose total was edited keeps it as it stands (Lab L-126)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .categoryNamed(food)
      .categoryNamed(home)
      .transaction(checking, "2026-12-08", -40_000, null, {
        id: uuid(70),
        cleared: "uncleared",
        approved: true,
      })
      .split(uuid(70), [
        { amount: -15_000, category: food, id: uuid(71) },
        { amount: -25_000, category: home, id: uuid(72) },
      ])
      .build();
    const matched = imported(
      stateOf(facts, "2026-12-21"),
      input([{ importId: "bank-1", amount: -40_000 }]),
    );
    expect(matched.transactions.find((t) => t.id === uuid(70))).toMatchObject({
      cleared: "cleared",
      approved: false,
    });
    const edited: PlanState = {
      ...matched,
      transactions: matched.transactions.map((t) =>
        t.id === uuid(70) ? { ...t, amount: money(-50_000), approved: false } : t,
      ),
      subtransactions: matched.subtransactions.map((p) =>
        p.id === uuid(71) ? { ...p, amount: money(-20_000) } : { ...p, amount: money(-30_000) },
      ),
    };
    const unmatched = runAction(unmatchTransaction, edited, { transactionId: uuid(70) });
    if (!unmatched.ok) throw new Error(unmatched.error.message);
    const after = applyChanges(edited, unmatched.changes);
    const split = after.transactions.find((t) => t.id === uuid(70));
    expect(split).toMatchObject({
      amount: -50_000,
      cleared: "cleared",
      approved: false,
      importId: null,
      matchedTransactionId: null,
    });
    expect(after.subtransactions.map((p) => p.amount)).toEqual([-20_000, -30_000]);
    expect(after.transactions.find((t) => t.id === uuid(100))).toMatchObject({ amount: -40_000 });
    const rejected = runAction(rejectTransactions, edited, {
      transactionIds: [uuid(70)],
      blockedAt,
    });
    if (!rejected.ok) throw new Error(rejected.error.message);
    const kept = applyChanges(edited, rejected.changes);
    expect(kept.transactions.find((t) => t.id === uuid(70))).toMatchObject({ amount: -50_000 });
    expect(kept.transactions.some((t) => t.id === uuid(100))).toBe(false);
  });

  it("unmatching a split whose total stands gives back its cleared state and approval, keeping its parts (Lab L-128, L-129)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .categoryNamed(food)
      .categoryNamed(home)
      .transaction(checking, "2026-12-08", -40_000, null, {
        id: uuid(70),
        cleared: "uncleared",
        approved: true,
      })
      .split(uuid(70), [
        { amount: -15_000, category: food, id: uuid(71) },
        { amount: -25_000, category: home, id: uuid(72) },
      ])
      .build();
    const matched = imported(
      stateOf(facts, "2026-12-21"),
      input([{ importId: "bank-1", amount: -40_000 }]),
    );
    const edited: PlanState = {
      ...matched,
      subtransactions: matched.subtransactions.map((p) =>
        p.id === uuid(71) ? { ...p, amount: money(-10_000) } : { ...p, amount: money(-30_000) },
      ),
    };
    const unmatched = runAction(unmatchTransaction, edited, { transactionId: uuid(70) });
    if (!unmatched.ok) throw new Error(unmatched.error.message);
    const after = applyChanges(edited, unmatched.changes);
    expect(after.transactions.find((t) => t.id === uuid(70))).toMatchObject({
      amount: -40_000,
      cleared: "uncleared",
      approved: true,
      matchedTransactionId: null,
    });
    expect(after.subtransactions.map((p) => p.amount)).toEqual([-10_000, -30_000]);
  });

  it("refuses a hand match of a split part's other side at another amount, as its split sets it (branch review 3)", () => {
    const savings = uuid(9);
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .categoryNamed(food)
      .build();
    const transferPayee = (id: string, account: string) => ({
      id,
      planId: facts.plan.id,
      name: `Transfer : ${account}`,
      transferAccountId: account,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    const start = stateOf(
      { ...facts, payees: [transferPayee(uuid(21), checking), transferPayee(uuid(22), savings)] },
      "2026-12-21",
    );
    const applied = (state: PlanState, result: ActionResult) => {
      if (!result.ok) throw new Error(result.error.message);
      return applyChanges(state, result.changes);
    };
    const split = applied(
      start,
      runAction(recordTransaction, start, {
        transactionId: uuid(40),
        accountId: checking,
        date: "2026-12-08",
        amount: -30_000,
        cleared: "uncleared",
        approved: true,
        subtransactions: [
          { subtransactionId: uuid(42), amount: -20_000, categoryId: food },
          {
            subtransactionId: uuid(43),
            amount: -10_000,
            transferAccountId: savings,
            transferTransactionId: uuid(41),
          },
        ],
      }),
    );
    const apart = imported(
      split,
      input([{ importId: "bank-2", amount: 11_000 }], { accountId: savings }),
    );
    expect(
      runAction(matchTransactions, apart, {
        importedTransactionId: uuid(100),
        enteredTransactionId: uuid(41),
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("unmatching or rejecting a split part's other side keeps the amount its split gave it (review F2)", () => {
    const savings = uuid(9);
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .categoryNamed(food)
      .build();
    const transferPayee = (id: string, account: string) => ({
      id,
      planId: facts.plan.id,
      name: `Transfer : ${account}`,
      transferAccountId: account,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    const start = stateOf(
      { ...facts, payees: [transferPayee(uuid(21), checking), transferPayee(uuid(22), savings)] },
      "2026-12-21",
    );
    const applied = (state: PlanState, result: ActionResult) => {
      if (!result.ok) throw new Error(result.error.message);
      return applyChanges(state, result.changes);
    };
    const split = applied(
      start,
      runAction(recordTransaction, start, {
        transactionId: uuid(40),
        accountId: checking,
        date: "2026-12-08",
        amount: -30_000,
        cleared: "uncleared",
        approved: true,
        subtransactions: [
          { subtransactionId: uuid(42), amount: -20_000, categoryId: food },
          {
            subtransactionId: uuid(43),
            amount: -10_000,
            transferAccountId: savings,
            transferTransactionId: uuid(41),
          },
        ],
      }),
    );
    const matched = imported(
      split,
      input([{ importId: "bank-1", amount: 10_000 }], { accountId: savings }),
    );
    expect(matched.transactions.find((t) => t.id === uuid(41))?.matchedTransactionId).toBe(
      uuid(100),
    );
    const edited = applied(
      matched,
      runAction(updateTransaction, matched, {
        transactionId: uuid(40),
        amount: -32_000,
        subtransactions: [
          { subtransactionId: uuid(42), amount: -20_000, categoryId: food },
          {
            subtransactionId: uuid(43),
            amount: -12_000,
            transferAccountId: savings,
            transferTransactionId: uuid(41),
          },
        ],
      }),
    );
    const after = applied(
      edited,
      runAction(unmatchTransaction, edited, { transactionId: uuid(41) }),
    );
    expect(after.transactions.find((t) => t.id === uuid(41))).toMatchObject({
      amount: 12_000,
      matchedTransactionId: null,
    });
    expect(after.transactions.find((t) => t.id === uuid(100))).toMatchObject({ amount: 10_000 });
    const rejected = runAction(rejectTransactions, edited, {
      transactionIds: [uuid(41)],
      blockedAt,
    });
    expect(rejected.ok).toBe(true);
  });

  it("rejects a match whose import names a since-deleted category, as reject deletes that import (review F6)", () => {
    const matched = imported(
      stateOf(
        planFacts("2026-11")
          .account(checking, "checking")
          .categoryNamed(food)
          .transaction(checking, "2026-12-08", -40_000, null, { id: uuid(70), approved: true })
          .build(),
        "2026-12-21",
      ),
      input([{ importId: "bank-1", amount: -40_000 }]),
    );
    // A deleted category is kept as a tombstone, so the re-created import's reference still holds.
    const gone: PlanState = {
      ...matched,
      categories: matched.categories.map((c) => (c.id === food ? { ...c, deleted: true } : c)),
      matchedPartners: matched.matchedPartners.map((p) => ({
        ...p,
        fields: { ...p.fields, categoryId: food },
      })),
    };
    expect(runAction(unmatchTransaction, gone, { transactionId: uuid(70) })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    const rejected = runAction(rejectTransactions, gone, { transactionIds: [uuid(70)], blockedAt });
    expect(rejected.ok).toBe(true);
  });

  it("refuses to reject a match whose entered state cannot be given back, as unmatch refuses it (re-check R1)", () => {
    const matched = imported(
      stateOf(
        planFacts("2026-11")
          .account(checking, "checking")
          .transaction(checking, "2026-12-08", -40_000, null, { id: uuid(70), approved: true })
          .build(),
        "2026-12-21",
      ),
      input([{ importId: "bank-1", amount: -40_000 }]),
    );
    // A prior amount finer than the plan's precision, which no edit may write.
    const unsafe: PlanState = {
      ...matched,
      matchedPartners: matched.matchedPartners.map((p) => ({
        ...p,
        enteredBefore:
          p.enteredBefore === null ? null : { ...p.enteredBefore, amount: money(-40_005) },
      })),
    };
    const refusal = { ok: false, error: { code: "amount.precision" } };
    expect(runAction(unmatchTransaction, unsafe, { transactionId: uuid(70) })).toMatchObject(
      refusal,
    );
    expect(
      runAction(rejectTransactions, unsafe, { transactionIds: [uuid(70)], blockedAt }),
    ).toMatchObject(refusal);
  });

  it("refuses to reject a match whose partner the migration did not carry, as unmatching does (branch review F6)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-08", -294_230, null, { id: uuid(70) })
      .build();
    const state = stateOf(facts, "2026-12-21");
    const orphan = {
      ...state,
      transactions: state.transactions.map((t) =>
        t.id === uuid(70) ? { ...t, approved: false, matchedTransactionId: uuid(71) } : t,
      ),
    };
    expect(
      runAction(rejectTransactions, orphan, { transactionIds: [uuid(70)], blockedAt }),
    ).toMatchObject({ ok: false, error: { code: "match.partnerUnknown" } });
  });

  it("refuses to reject an approved transaction (transaction.approved)", () => {
    const once = imported(base(), input([{ importId: "bank-1", approved: true }]));
    expect(
      runAction(rejectTransactions, once, { transactionIds: [uuid(100)], blockedAt }),
    ).toMatchObject({
      ok: false,
      error: { code: "transaction.approved" },
    });
  });

  it("approves both sides of a transfer when one is approved (US1-AS9)", () => {
    const savings = uuid(9);
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .transaction(checking, "2026-12-10", -5_000, null, {
        id: uuid(60),
        approved: false,
        transferAccountId: savings,
        transferTransactionId: uuid(61),
      })
      .transaction(savings, "2026-12-10", 5_000, null, {
        id: uuid(61),
        approved: false,
        transferAccountId: checking,
        transferTransactionId: uuid(60),
      })
      .transaction(checking, "2026-12-11", -1_000, null, { id: uuid(62), approved: false })
      .build();
    const state = stateOf(facts, "2026-12-21");
    const after = apply(
      state,
      runAction(approveTransactions, state, { transactionIds: [uuid(60)] }),
    );
    expect(after.transactions.map((t) => [t.id, t.approved])).toEqual([
      [uuid(60), true],
      [uuid(61), true],
      [uuid(62), false],
    ]);
  });

  it("deleting a matched transaction removes its partner and keeps its import id blocked (EC, data-model)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-08", -294_230, null, { id: uuid(70) })
      .build();
    const matched = imported(stateOf(facts, "2026-12-21"), input([{}]));
    expect(matched.matchedPartners).toHaveLength(1);
    const after = apply(
      matched,
      runAction(deleteTransaction, matched, { transactionId: uuid(70), blockedAt }),
    );
    expect(after.transactions).toEqual([]);
    expect(after.matchedPartners).toEqual([]);
    expect(after.blockedImportIds.map((b) => b.importId)).toEqual(["YNAB:-294230:2026-12-10:1"]);
  });

  describe("transfers and parts", () => {
    const savings = uuid(9);
    /** An unapproved −5.00 split whose second part transfers to savings, and its pair there. */
    const splitTransfer = (): PlanState => {
      const facts = planFacts("2026-11")
        .account(checking, "checking")
        .account(savings, "savings")
        .categoryNamed(food)
        .transaction(checking, "2026-12-10", -5_000, null, { id: uuid(60), approved: false })
        .split(uuid(60), [
          { amount: -2_000, category: food },
          { amount: -3_000, category: null, transferAccountId: savings, id: uuid(65) },
        ])
        .transaction(savings, "2026-12-10", 3_000, null, {
          id: uuid(61),
          approved: false,
          transferAccountId: checking,
        })
        .build();
      return stateOf(
        {
          ...facts,
          subtransactions: facts.subtransactions.map((p) =>
            p.id === uuid(65) ? { ...p, transferTransactionId: uuid(61) } : p,
          ),
        },
        "2026-12-21",
      );
    };

    it("approves a part's transfer side with its split", () => {
      const state = splitTransfer();
      const after = apply(
        state,
        runAction(approveTransactions, state, { transactionIds: [uuid(60)] }),
      );
      expect(after.transactions.map((t) => [t.id, t.approved])).toEqual([
        [uuid(60), true],
        [uuid(61), true],
      ]);
    });

    it("rejects both sides of a transfer given together", () => {
      const facts = planFacts("2026-11")
        .account(checking, "checking")
        .account(savings, "savings")
        .transaction(checking, "2026-12-10", -5_000, null, {
          id: uuid(60),
          approved: false,
          transferAccountId: savings,
          transferTransactionId: uuid(61),
        })
        .transaction(savings, "2026-12-10", 5_000, null, {
          id: uuid(61),
          approved: false,
          transferAccountId: checking,
          transferTransactionId: uuid(60),
        })
        .build();
      const state = stateOf(facts, "2026-12-21");
      const ids = { transactionIds: [uuid(60), uuid(61)], blockedAt };
      expect(apply(state, runAction(rejectTransactions, state, ids)).transactions).toEqual([]);
    });
  });

  it("deleting the far side of a matched transfer removes the partner and blocks the import id (EC, review F3)", () => {
    const savings = uuid(9);
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(savings, "savings")
      .transaction(checking, "2026-12-08", -50_000, null, {
        id: uuid(61),
        transferAccountId: savings,
        transferTransactionId: uuid(62),
      })
      .transaction(savings, "2026-12-08", 50_000, null, {
        id: uuid(62),
        transferAccountId: checking,
        transferTransactionId: uuid(61),
      })
      .build();
    const matched = imported(stateOf(facts, "2026-12-21"), input([{ amount: -50_000 }]));
    expect(matched.matchedPartners.map((p) => p.transactionId)).toEqual([uuid(61)]);
    expect(runAction(deleteTransaction, matched, { transactionId: uuid(62) })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const after = apply(
      matched,
      runAction(deleteTransaction, matched, { transactionId: uuid(62), blockedAt }),
    );
    expect(after.transactions).toEqual([]);
    expect(after.matchedPartners).toEqual([]);
    expect(after.blockedImportIds.map((b) => b.importId)).toEqual(["YNAB:-50000:2026-12-10:1"]);
  });

  it("deleting an API-matched transaction blocks the import id its partner holds (L-122)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-08", -294_230, null, { id: uuid(70) })
      .build();
    const matched = imported(stateOf(facts, "2026-12-21"), input([{ importId: "bank-7" }]));
    const after = apply(
      matched,
      runAction(deleteTransaction, matched, { transactionId: uuid(70), blockedAt }),
    );
    expect(after.blockedImportIds.map((b) => b.importId)).toEqual(["bank-7"]);
  });

  it("refuses to delete an imported transaction without blockedAt (input.invalid)", () => {
    const once = imported(base(), input([{}]));
    expect(runAction(deleteTransaction, once, { transactionId: uuid(100) })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("a match's partner kept in step with the plan (branch review F2, F3)", () => {
  const tracking = uuid(8);
  const matched = (): PlanState => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(tracking, "otherAsset")
      .categoryNamed(food)
      .categoryNamed(home)
      .transaction(checking, "2026-12-08", -294_230, home, { id: uuid(70) })
      .build();
    return imported(
      stateOf(facts, "2026-12-21"),
      input([{ importId: "bank-1", categoryId: food }]),
    );
  };
  const applied = (state: PlanState, result: ActionResult) => {
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  const reimport = (state: PlanState) =>
    applied(
      state,
      runAction(unmatchTransaction, state, { transactionId: uuid(70) }),
    ).transactions.find((t) => t.id === uuid(100));

  it("re-creates the import on the category its own was deleted into", () => {
    const state = matched();
    expect(state.matchedPartners[0]?.fields.categoryId).toBe(food);
    const deleted = applied(
      state,
      runAction(deleteCategory, state, {
        categoryId: food,
        reassignTo: home,
        movementIds: [],
        movedAt: "2026-12-21T10:00:00.000Z",
      }),
    );
    expect(reimport(deleted)).toMatchObject({ categoryId: home });
  });

  it("refuses an unmatch whose import would land on a deleted category, as an entry is refused", () => {
    const state = matched();
    const stale: PlanState = {
      ...state,
      categories: state.categories.map((c) => (c.id === food ? { ...c, deleted: true } : c)),
    };
    expect(runAction(unmatchTransaction, stale, { transactionId: uuid(70) })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("re-creates the import uncategorised in the tracking account its match moved to", () => {
    const state = matched();
    const moved = applied(
      state,
      runAction(moveTransactions, state, { transactionIds: [uuid(70)], toAccountId: tracking }),
    );
    expect(reimport(moved)).toMatchObject({ accountId: tracking, categoryId: null });
  });
});

describe("a hand match at another amount (branch review of the owner's list)", () => {
  const mortgage = uuid(5);
  const grocer = uuid(30);
  const payeeRow = (id: string, name: string, transferAccountId: string | null = null) => ({
    id,
    planId: "plan",
    name,
    transferAccountId,
    hidden: false,
    kind: "standard" as const,
    renameOnImport: true,
    categorization: "history" as const,
    defaultCategoryId: null,
  });
  const step = <I>(
    action: Parameters<typeof runAction<PlanState, I>>[0],
    state: PlanState,
    raw: unknown,
  ) => {
    const result = runAction(action, state, raw);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };

  it("leaves the payee's default as it was, as a match at the same amount does (F2)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .categoryNamed(food)
      .categoryNamed(home)
      .build();
    let state = stateOf({ ...facts, payees: [payeeRow(grocer, "Grocer")] }, "2026-12-21");
    for (const [id, date, amount, categoryId] of [
      [uuid(70), "2026-12-01", -30_000, food],
      [uuid(71), "2026-12-02", -20_000, home],
    ] as const) {
      state = step(recordTransaction, state, {
        transactionId: id,
        accountId: checking,
        date,
        amount,
        payeeId: grocer,
        categoryId,
        cleared: "uncleared",
        approved: true,
      });
    }
    const apart = imported(
      state,
      input([{ date: "2026-12-20", amount: -31_000, payeeText: "ZZZ" }]),
    );
    const matched = step(matchTransactions, apart, {
      importedTransactionId: uuid(100),
      enteredTransactionId: uuid(70),
    });
    expect(matched.payees.find((p) => p.id === grocer)?.defaultCategoryId).toBe(home);
  });

  it("gives a loan side the debt type of the bank's amount, as an edit does (F1)", () => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .account(mortgage, "mortgage")
      .build();
    const start = stateOf(
      {
        ...facts,
        payees: [
          payeeRow(uuid(21), "Transfer : Checking", checking),
          payeeRow(uuid(22), "Transfer : Mortgage", mortgage),
        ],
      },
      "2026-12-21",
    );
    const entered = step(recordTransaction, start, {
      transactionId: uuid(70),
      accountId: mortgage,
      date: "2026-12-01",
      amount: 30_000,
      transferAccountId: checking,
      transferTransactionId: uuid(71),
      cleared: "uncleared",
      approved: true,
    });
    const edited = step(updateTransaction, entered, { transactionId: uuid(70), amount: -5_000 });
    const apart = imported(
      entered,
      input([{ date: "2026-12-20", amount: -5_000, payeeText: "ZZZ" }], { accountId: mortgage }),
    );
    const matched = step(matchTransactions, apart, {
      importedTransactionId: uuid(100),
      enteredTransactionId: uuid(70),
    });
    const debt = (s: PlanState) =>
      s.transactions.find((t) => t.id === uuid(70))?.debtTransactionType;
    expect(debt(matched)).toBe(debt(edited));
  });
});
