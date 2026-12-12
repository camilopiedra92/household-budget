import { describe, expect, it } from "vitest";
import type { PlanDetail } from "ynab";
import { MigrationRefused, planToSteps } from "./map.ts";

/** Synthetic ids, names and amounts only (constitution VII). */
const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const owner = id(1);
const options = { ownerId: owner, timeZone: "America/Bogota" };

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
    const steps = planToSteps(plan(), options);
    expect(
      steps.map((s) => {
        const input = s.input as Record<string, string>;
        return [
          s.action.name,
          input["planId"] ??
            input["categoryId"] ??
            input["accountId"] ??
            input["payeeId"] ??
            input["groupId"],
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
    ]);
  });

  it("creates the plan with YNAB's internal ids, settings and first month", () => {
    expect(inputOf(planToSteps(plan(), options), "createPlan")).toEqual({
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
    const steps = planToSteps(plan(), options);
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
    expect(inputOf(planToSteps(plan(), options), "createAccount", 1)).toEqual({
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
    expect(() => planToSteps(renamed, options)).toThrow(MigrationRefused);
    const twice = plan();
    twice.categories = [...(twice.categories ?? []), category(24, id(11), names.card)];
    expect(() => planToSteps(twice, options)).toThrow(MigrationRefused);
  });

  it("carries loan details and notes (FR-005, FR-017a)", () => {
    expect(inputOf(planToSteps(plan(), options), "createAccount", 2)).toEqual({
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
    planToSteps(plan({ transactions, subtransactions } as Partial<PlanDetail>), options).filter(
      (s) =>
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
