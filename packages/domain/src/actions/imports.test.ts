import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { accountBalances } from "../engine/accountBalances.ts";
import type { PlanState } from "../ontology/objects.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction } from "./define.ts";
import { importOutcome, importTransactions } from "./imports.ts";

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
  includeBeforeStart: false,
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
            },
          ],
        },
        "2026-12-21",
      );
    };
    const dates = (state: PlanState) =>
      state.transactions.filter((t) => t.importId !== null).map((t) => t.date);
    const file = [{ date: "2026-12-16" }, { date: "2026-12-17" }, { date: "2026-12-04" }];

    it("leaves out a file's rows more than three days before the last reconciled one, or before the start", () => {
      expect(dates(imported(reconciledAccount(), input(file)))).toEqual(["2026-12-17"]);
    });

    it("includes them when the member asks", () => {
      expect(
        dates(imported(reconciledAccount(), input(file, { includeBeforeReconciled: true }))),
      ).toEqual(["2026-12-16", "2026-12-17"]);
      // The 4th is before the start and also more than three days before the reconciled 20th.
      const both = { includeBeforeReconciled: true, includeBeforeStart: true };
      expect(dates(imported(reconciledAccount(), input(file, both)))).toEqual([
        "2026-12-16",
        "2026-12-17",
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

    it("leaves an API row's match awaiting approval, and a reconciled one reconciled", () => {
      const after = imported(
        entered("reconciled"),
        input([{ ...row, importId: "bank-9", approved: true }]),
      );
      expect(after.transactions).toEqual([
        expect.objectContaining({
          id: uuid(70),
          cleared: "reconciled",
          approved: false,
          importId: "bank-9",
        }),
      ]);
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
