import { f } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import type { PlanDetail } from "ynab";
import { applySteps } from "./in-memory-plan.ts";
import { MigrationRefused, planToSteps } from "./map.ts";

/** Synthetic ids, names and amounts only (constitution VII). */
const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const owner = id(1);
const now = "2026-12-12T15:00:00.000Z";
const options = { ownerId: owner, timeZone: "America/Bogota", now };
/** A full YNAB read: the plan and what the reader fetches beside it. */
const read = (p: PlanDetail, extra: object = {}) => ({
  plan: p,
  serverKnowledge: 7,
  moneyMovements: [],
  moneyMovementGroups: [],
  ...extra,
});

const names = {
  plan: "Casa 🏠 — Año",
  group: "Necesidades ñ – básicas",
  food: "Comida 🍎 ",
  card: "Visa — Oro",
  shop: "Tienda «Ñandú»",
};

const account = (n: number, name: string, type: string, extra: object = {}) => ({
  id: id(n),
  name,
  type,
  on_budget: true,
  closed: false,
  note: null,
  balance: 0,
  cleared_balance: 0,
  uncleared_balance: 0,
  transfer_payee_id: id(n + 100),
  deleted: false,
  ...extra,
});

const category = (n: number, groupId: string, name: string, extra: object = {}) => ({
  id: id(n),
  category_group_id: groupId,
  name,
  hidden: false,
  internal: false,
  budgeted: 0,
  activity: 0,
  balance: 0,
  deleted: false,
  ...extra,
});

/** A plan as YNAB's full read returns it, cut to what the mapper reads. */
function plan(overrides: Partial<PlanDetail> = {}): PlanDetail {
  return {
    id: id(2),
    name: names.plan,
    first_month: "2026-11-01",
    date_format: { format: "DD/MM/YYYY" },
    currency_format: {
      iso_code: "COP",
      example_format: "123.456,78",
      decimal_digits: 2,
      decimal_separator: ",",
      symbol_first: true,
      group_separator: ".",
      currency_symbol: "$",
      display_symbol: true,
    },
    category_groups: [
      {
        id: id(10),
        name: "Internal Master Category",
        hidden: false,
        internal: true,
        deleted: false,
      },
      {
        id: id(11),
        name: "Credit Card Payments",
        hidden: false,
        internal: false,
        deleted: false,
      },
      {
        id: id(12),
        name: names.group,
        hidden: true,
        internal: false,
        deleted: false,
      },
    ],
    categories: [
      category(20, id(10), "Inflow: Ready to Assign", { internal: true }),
      category(21, id(10), "Uncategorized", { internal: true }),
      category(22, id(11), names.card),
      category(23, id(12), names.food, { note: "weekly" }),
    ],
    accounts: [
      account(30, "Checking", "checking"),
      account(31, names.card, "creditCard"),
      account(32, "Home loan", "mortgage", {
        on_budget: false,
        debt_interest_rates: { "2026-11-01": 12_500 },
        debt_minimum_payments: { "2026-11-01": 900_000 },
        debt_escrow_amounts: {},
      }),
    ],
    payees: [
      {
        id: id(130),
        name: "Transfer : Checking",
        transfer_account_id: id(30),
        hidden: false,
        deleted: false,
      },
      {
        id: id(131),
        name: `Transfer : ${names.card}`,
        transfer_account_id: id(31),
        deleted: false,
      },
      {
        id: id(132),
        name: "Transfer : Home loan",
        transfer_account_id: id(32),
        hidden: false,
        deleted: false,
      },
      { id: id(40), name: names.shop, transfer_account_id: null, hidden: false, deleted: false },
    ],
    ...overrides,
  } as PlanDetail;
}

const inputOf = (steps: ReturnType<typeof planToSteps>, action: string, n = 0) =>
  steps.filter((s) => s.action.name === action)[n]?.input as Record<string, unknown>;

describe("mapping a YNAB plan to Actions, structure (T041 slice 1, FR-022)", () => {
  it("turns each entity into exactly one Action of the right kind, keeping YNAB's ids (US2-AS1)", () => {
    const steps = planToSteps(read(plan()), options);
    expect(
      steps.map((s) => {
        const input = s.input as Record<string, string>;
        return [
          s.action.name,
          input["planId"] ??
            input["categoryId"] ??
            input["accountId"] ??
            input["payeeId"] ??
            input["groupId"] ??
            input["ynabPlanId"],
        ];
      }),
    ).toEqual([
      ["createPlan", id(2)],
      ["createCategoryGroup", id(12)],
      ["createCategory", id(23)],
      ["createAccount", id(30)],
      ["createAccount", id(31)],
      ["createAccount", id(32)],
      ["upsertPayee", id(40)],
      ["recordMigrationRun", id(2)],
    ]);
  });

  it("creates the plan with YNAB's internal ids, settings and first month", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createPlan")).toEqual({
      planId: id(2),
      ownerId: owner,
      name: names.plan,
      currency: "COP",
      currencyDecimals: 2,
      currencyFormat: {
        isoCode: "COP",
        decimalSeparator: ",",
        groupSeparator: ".",
        currencySymbol: "$",
        symbolFirst: true,
        displaySymbol: true,
      },
      dateFormat: "DD/MM/YYYY",
      timeZone: "America/Bogota",
      firstMonth: "2026-11",
      internalGroupId: id(10),
      readyToAssignCategoryId: id(20),
      uncategorizedCategoryId: id(21),
    });
  });

  it("keeps names with emoji, accents, dashes and trailing spaces byte for byte (EC:names)", () => {
    const steps = planToSteps(read(plan()), options);
    expect(inputOf(steps, "createCategoryGroup")).toMatchObject({
      name: names.group,
      hidden: true,
    });
    expect(inputOf(steps, "createCategory")).toMatchObject({ name: names.food, note: "weekly" });
    expect(inputOf(steps, "upsertPayee")).toEqual({
      payeeId: id(40),
      name: names.shop,
      hidden: false,
    });
  });

  it("gives a card its payment category by group and name (register L-11)", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createAccount", 1)).toEqual({
      accountId: id(31),
      name: names.card,
      type: "creditCard",
      transferPayeeId: id(131),
      paymentCategoryId: id(22),
      paymentGroupId: id(11),
    });
  });

  it("refuses a card whose payment category matches none, or several (register L-11)", () => {
    const renamed = plan();
    renamed.categories = (renamed.categories ?? []).map((c) =>
      c.id === id(22) ? { ...c, name: "Visa" } : c,
    );
    expect(() => planToSteps(read(renamed), options)).toThrow(MigrationRefused);
    const twice = plan();
    twice.categories = [...(twice.categories ?? []), category(24, id(11), names.card)];
    expect(() => planToSteps(read(twice), options)).toThrow(MigrationRefused);
  });

  it("carries loan details and notes (FR-005, FR-017a)", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createAccount", 2)).toEqual({
      accountId: id(32),
      name: "Home loan",
      type: "mortgage",
      transferPayeeId: id(132),
      loanDetails: {
        interestRates: { "2026-11-01": 12_500 },
        minimumPayments: { "2026-11-01": 900_000 },
        escrowAmounts: {},
      },
    });
  });
});

const tx = (n: number, accountN: number, amount: number, extra: object = {}) => ({
  id: id(n),
  date: "2026-11-05",
  amount,
  memo: null,
  cleared: "cleared",
  approved: true,
  flag_color: null,
  flag_name: null,
  account_id: id(accountN),
  payee_id: null,
  category_id: null,
  transfer_account_id: null,
  transfer_transaction_id: null,
  debt_transaction_type: null,
  deleted: false,
  ...extra,
});

const part = (n: number, parentN: number, amount: number, extra: object = {}) => ({
  id: id(n),
  transaction_id: id(parentN),
  amount,
  memo: null,
  payee_id: null,
  category_id: null,
  transfer_account_id: null,
  transfer_transaction_id: null,
  deleted: false,
  ...extra,
});

describe("mapping a YNAB plan to Actions, transactions (T041 slice 2)", () => {
  const withTransactions = (transactions: object[], subtransactions: object[] = []) =>
    planToSteps(
      read(plan({ transactions, subtransactions } as Partial<PlanDetail>)),
      options,
    ).filter((s) =>
      ["recordTransaction", "updateTransaction", "updatePlanSettings"].includes(s.action.name),
    );

  it("records a transaction with every field YNAB carries, and leaves deleted ones out", () => {
    const steps = withTransactions([
      tx(50, 30, -12_340, {
        payee_id: id(40),
        category_id: id(23),
        memo: "pan",
        cleared: "reconciled",
        approved: false,
        flag_color: "red",
        flag_name: "Revisar",
      }),
      tx(51, 30, -1_000, { deleted: true }),
      tx(52, 32, 5_000, { debt_transaction_type: "interest" }),
    ]);
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(50),
          accountId: id(30),
          date: "2026-11-05",
          amount: -12_340,
          payeeId: id(40),
          categoryId: id(23),
          memo: "pan",
          cleared: "reconciled",
          approved: false,
          flagColor: "red",
        },
      ],
      [
        "recordTransaction",
        {
          transactionId: id(52),
          accountId: id(32),
          date: "2026-11-05",
          amount: 5_000,
          cleared: "cleared",
          approved: true,
          debtTransactionType: "interest",
        },
      ],
      ["updatePlanSettings", { flagNames: { red: "Revisar" } }],
    ]);
  });

  it("records a transfer once, from the first side met, and sets the pair's own state", () => {
    const steps = withTransactions([
      tx(60, 32, 700_000, {
        transfer_account_id: id(30),
        transfer_transaction_id: id(61),
        cleared: "uncleared",
      }),
      tx(61, 30, -700_000, {
        transfer_account_id: id(32),
        transfer_transaction_id: id(60),
        category_id: id(23),
        memo: "cuota",
        approved: false,
      }),
    ]);
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(60),
          accountId: id(32),
          date: "2026-11-05",
          amount: 700_000,
          categoryId: id(23),
          transferAccountId: id(30),
          transferTransactionId: id(61),
          cleared: "uncleared",
          approved: true,
        },
      ],
      [
        "updateTransaction",
        {
          transactionId: id(61),
          memo: "cuota",
          cleared: "cleared",
          approved: false,
          flagColor: null,
        },
      ],
    ]);
  });

  it("records a split with its parts, the parent without category, and a part's pair after it", () => {
    const steps = withTransactions(
      [
        tx(71, 31, 100_000, { transfer_account_id: id(30), cleared: "uncleared" }),
        tx(70, 30, -300_000, { category_id: id(99) }),
      ],
      [
        part(72, 70, -200_000, { category_id: id(23), memo: "mercado" }),
        part(73, 70, -100_000, { transfer_account_id: id(31), transfer_transaction_id: id(71) }),
        part(74, 70, -5_000, { deleted: true }),
      ],
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(70),
          accountId: id(30),
          date: "2026-11-05",
          amount: -300_000,
          cleared: "cleared",
          approved: true,
          subtransactions: [
            { subtransactionId: id(72), amount: -200_000, categoryId: id(23), memo: "mercado" },
            {
              subtransactionId: id(73),
              amount: -100_000,
              transferAccountId: id(31),
              transferTransactionId: id(71),
            },
          ],
        },
      ],
      [
        "updateTransaction",
        { transactionId: id(71), cleared: "uncleared", approved: true, flagColor: null },
      ],
    ]);
  });

  it("refuses two names for one flag colour (YR-28)", () => {
    expect(() =>
      withTransactions([
        tx(80, 30, -1_000, { flag_color: "blue", flag_name: "Viaje" }),
        tx(81, 30, -1_000, { flag_color: "blue", flag_name: "Trabajo" }),
      ]),
    ).toThrow(MigrationRefused);
  });
});

const month = (m: string, extra: object = {}) => ({
  month: m,
  note: null,
  income: 0,
  budgeted: 0,
  activity: 0,
  to_be_budgeted: 0,
  deleted: false,
  categories: [],
  ...extra,
});

describe("mapping a YNAB plan to Actions, months and history (T041 slice 3)", () => {
  const months = [
    month("2026-11-01", {
      note: "aguinaldo",
      categories: [
        { ...category(23, id(12), names.food), budgeted: 150_000 },
        { ...category(22, id(11), names.card), budgeted: 0 },
      ],
    }),
    month("2026-12-01", {
      categories: [{ ...category(23, id(12), names.food), budgeted: -20_000 }],
    }),
  ];
  const later = (steps: ReturnType<typeof planToSteps>) =>
    steps
      .filter(
        (s) =>
          ![
            "createPlan",
            "createCategoryGroup",
            "createCategory",
            "createAccount",
            "upsertPayee",
          ].includes(s.action.name),
      )
      .map((s) => [s.action.name, s.input]);

  it("assigns each non-zero amount, then YNAB's movements, month notes and account state, and records the run last", () => {
    const p = plan({ months });
    p.accounts = (p.accounts ?? []).map((a) =>
      a.id === id(30) ? { ...a, closed: true, last_reconciled_at: "2026-11-30T12:00:00.000Z" } : a,
    );
    const steps = planToSteps(
      read(p, {
        serverKnowledge: 99,
        moneyMovementGroups: [
          {
            id: id(90),
            group_created_at: "2026-11-02T10:00:00.000Z",
            month: "2026-11-01",
            note: "plan",
            performed_by_user_id: id(1),
          },
        ],
        moneyMovements: [
          {
            id: id(91),
            month: "2026-11-01",
            moved_at: "2026-11-02T10:00:00.000Z",
            note: null,
            money_movement_group_id: id(90),
            performed_by_user_id: id(1),
            from_category_id: null,
            to_category_id: id(23),
            amount: 150_000,
          },
        ],
      }),
      options,
    );
    const assigns = later(steps).filter(([name]) => name === "assign");
    expect(assigns).toHaveLength(2);
    expect(assigns[0]?.[1]).toMatchObject({
      categoryId: id(23),
      month: "2026-11",
      amount: 150_000,
      movedAt: now,
    });
    expect(assigns[1]?.[1]).toMatchObject({
      categoryId: id(23),
      month: "2026-12",
      amount: -20_000,
    });
    expect(later(steps).filter(([name]) => name !== "assign")).toEqual([
      [
        "recordMoneyMovementGroup",
        {
          groupId: id(90),
          month: "2026-11",
          note: "plan",
          createdAt: "2026-11-02T10:00:00.000Z",
          performedBy: id(1),
        },
      ],
      [
        "recordMoneyMovement",
        {
          movementId: id(91),
          month: "2026-11",
          fromCategoryId: null,
          toCategoryId: id(23),
          amount: 150_000,
          movedAt: "2026-11-02T10:00:00.000Z",
          source: "migration",
          groupId: id(90),
          performedBy: id(1),
        },
      ],
      ["setMonthNote", { month: "2026-11", note: "aguinaldo" }],
      [
        "updateAccount",
        { accountId: id(30), closed: true, lastReconciledAt: "2026-11-30T12:00:00.000Z" },
      ],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 99, ranAt: now }],
    ]);
  });

  it("gives an assignment the same history id on every run, so a re-run maps identically", () => {
    const steps = () => later(planToSteps(read(plan({ months })), options));
    const ids = (s: ReturnType<typeof steps>) =>
      s
        .filter(([name]) => name === "assign")
        .map(([, input]) => (input as { movementId: string }).movementId);
    expect(ids(steps())).toEqual(ids(steps()));
    expect(new Set(ids(steps())).size).toBe(2);
    for (const movementId of ids(steps()))
      expect(f.id().schema.safeParse(movementId).success).toBe(true);
  });

  it("does not migrate scheduled transactions (Clarifications 2026-12-12)", () => {
    const p = plan({
      scheduled_transactions: [{ id: id(95), deleted: false }],
    } as Partial<PlanDetail>);
    expect(planToSteps(read(p), options).map((s) => s.action.name)).not.toContain(
      "recordTransaction",
    );
  });
});

describe("a mapped plan through the real Actions (T041, US2-AS1)", () => {
  const actor = `migration:ynab:${owner}`;
  /** A plan with income, card spending, a transfer, a split, assignments and a closed loan. */
  function ynabPlan() {
    const transactions = [
      tx(50, 30, 2_000_000, { category_id: id(20), payee_id: id(40) }),
      tx(51, 31, -80_000, { category_id: id(23), flag_color: "red", flag_name: "Revisar" }),
      tx(52, 30, -50_000, { transfer_account_id: id(31), transfer_transaction_id: id(53) }),
      tx(53, 31, 50_000, { transfer_account_id: id(30), transfer_transaction_id: id(52) }),
      tx(54, 30, -30_000),
    ];
    const subtransactions = [
      part(55, 54, -20_000, { category_id: id(23) }),
      part(56, 54, -10_000, { category_id: id(23), memo: "postre" }),
    ];
    const months = [
      month("2026-11-01", {
        note: "inicio",
        categories: [
          { ...category(23, id(12), names.food), budgeted: 150_000 },
          { ...category(22, id(11), names.card), budgeted: 10_000 },
        ],
      }),
    ];
    const p = plan({ transactions, subtransactions, months } as Partial<PlanDetail>);
    p.accounts = (p.accounts ?? []).map((a) =>
      a.id === id(32) ? { ...a, closed: true, last_reconciled_at: "2026-11-30T12:00:00.000Z" } : a,
    );
    const movements = [
      {
        id: id(91),
        month: "2026-11-01",
        moved_at: "2026-11-02T10:00:00.000Z",
        note: null,
        money_movement_group_id: null,
        performed_by_user_id: null,
        from_category_id: null,
        to_category_id: id(23),
        amount: 150_000,
      },
    ];
    return { p, movements };
  }

  it("applies with no refusal, ending with YNAB's facts and no extra history", () => {
    const { p, movements } = ynabPlan();
    const state = applySteps(
      planToSteps(read(p, { moneyMovements: movements }), options),
      actor,
      "2026-12-12",
    );
    expect(state.transactions.map((t) => t.id).sort()).toEqual(
      [id(50), id(51), id(52), id(53), id(54)].sort(),
    );
    expect(state.subtransactions.map((s) => s.id)).toEqual([id(55), id(56)]);
    expect(state.assignments.map((a) => [a.categoryId, a.month, a.amount])).toEqual([
      [id(23), "2026-11", 150_000],
      [id(22), "2026-11", 10_000],
    ]);
    expect(state.moneyMovements.map((m) => [m.id, m.source])).toEqual([[id(91), "migration"]]);
    expect(state.monthNotes).toMatchObject([{ month: "2026-11", note: "inicio" }]);
    expect(state.accounts.find((a) => a.id === id(32))).toMatchObject({
      closed: true,
      lastReconciledAt: "2026-11-30T12:00:00.000Z",
    });
    expect(state.plan.flagNames).toEqual({ red: "Revisar" });
    expect(state.migrationSource).toMatchObject({ ynabPlanId: id(2), serverKnowledge: 7 });

    // Re-running on the same plan changes nothing (US2-AS3, SC-004).
    const again = planToSteps(read(p, { moneyMovements: movements }), options, state);
    expect(again.map((s) => [s.action.name, s.input])).toEqual([
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 7, ranAt: now }],
    ]);
  });

  const migrated = () => {
    const { p, movements } = ynabPlan();
    return applySteps(
      planToSteps(read(p, { moneyMovements: movements }), options),
      actor,
      "2026-12-12",
    );
  };
  const deltaOf = (transactions: object[]) =>
    read({ id: id(2), transactions } as unknown as PlanDetail, { serverKnowledge: 8 });

  it("deletes a transfer YNAB deleted with one step: its other side goes with it", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -50_000, {
          transfer_account_id: id(31),
          transfer_transaction_id: id(53),
          deleted: true,
        }),
        tx(53, 31, 50_000, {
          transfer_account_id: id(30),
          transfer_transaction_id: id(52),
          deleted: true,
        }),
      ]),
      options,
      migrated(),
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      ["deleteTransaction", { transactionId: id(52) }],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.map((t) => t.id)).not.toContain(id(53));
  });

  it("edits a transfer once from the side met first, and only the other side's own state", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -60_000, { transfer_account_id: id(31), transfer_transaction_id: id(53) }),
        tx(53, 31, 60_000, {
          transfer_account_id: id(30),
          transfer_transaction_id: id(52),
          cleared: "uncleared",
        }),
      ]),
      options,
      migrated(),
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      ["updateTransaction", { transactionId: id(52), amount: -60_000 }],
      ["updateTransaction", { transactionId: id(53), cleared: "uncleared" }],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.find((t) => t.id === id(53))).toMatchObject({
      amount: 60_000,
      cleared: "uncleared",
    });
  });
});
