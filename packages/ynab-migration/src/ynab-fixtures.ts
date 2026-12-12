import type { PlanDetail } from "ynab";

/** Synthetic YNAB reads for the migration's tests: ids, names and amounts only (constitution VII). */
export const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const names = {
  plan: "Casa 🏠 — Año",
  group: "Necesidades ñ – básicas",
  food: "Comida 🍎 ",
  card: "Visa — Oro",
  shop: "Tienda «Ñandú»",
};

export const account = (n: number, name: string, type: string, extra: object = {}) => ({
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

export const category = (n: number, groupId: string, name: string, extra: object = {}) => ({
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
export function plan(overrides: Partial<PlanDetail> = {}): PlanDetail {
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
      // YNAB marks its card payment group internal (observed in a real plan, 2026-12-12).
      {
        id: id(11),
        name: "Credit Card Payments",
        hidden: false,
        internal: true,
        deleted: false,
      },
      // YNAB's own empty group for hidden categories; the API leaves them in their groups.
      {
        id: id(13),
        name: "Hidden Categories",
        hidden: false,
        internal: true,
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

export const tx = (n: number, accountN: number, amount: number, extra: object = {}) => ({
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

export const part = (n: number, parentN: number, amount: number, extra: object = {}) => ({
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

export const month = (m: string, extra: object = {}) => ({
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

/** A plan with income, card spending, a transfer, a split, assignments and a closed loan. */
export function richPlan() {
  const transactions = [
    tx(50, 30, 2_000_000, { category_id: id(20), payee_id: id(40) }),
    tx(51, 31, -80_000, { category_id: id(23), flag_color: "red", flag_name: "Revisar" }),
    tx(52, 30, -50_000, {
      transfer_account_id: id(31),
      payee_id: id(131),
      transfer_transaction_id: id(53),
    }),
    tx(53, 31, 50_000, {
      transfer_account_id: id(30),
      payee_id: id(130),
      transfer_transaction_id: id(52),
    }),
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
