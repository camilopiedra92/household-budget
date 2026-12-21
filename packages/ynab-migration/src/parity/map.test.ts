import { isoDate } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { compareParity } from "./compare.ts";
import { expectedFromSync, factsFromSync, mergeSync } from "./map.ts";

/**
 * A synthetic plan in the shape of YNAB's sync payload (the independent analysis's
 * evidence/data, docs/02), two months long. Its derived values were worked out by hand from
 * the rules the engine implements (H1, H5, YR-35):
 * - January: 1,000 income; 200 assigned to A and 50 to B; 300 spent on the card from A, so
 *   140 funded and 160 credit overspending; a split of 100 on checking, 60 A and 40 B; 10
 *   with no category on checking (cash overspending); a payment of 100 to the card.
 * - February: a refund of 20 to B on the card, which pays 20 of the card's 200 debt.
 */
const id = {
  master: { internal: "m-int", debt: "m-debt", spend: "m-spend" },
  cat: {
    rta: "c-rta",
    none: "c-none",
    split: "c-split",
    pay: "c-pay",
    a: "c-a",
    b: "c-b",
    gone: "c-gone",
  },
  acc: { checking: "acc-chk", card: "acc-card" },
};
const jan = "2026-01-01";
const feb = "2026-02-01";
const mb = (month: string) => `mb/${month.slice(0, 7)}/plan`;

interface CellIn {
  readonly month: string;
  readonly cat: string;
  readonly budgeted: number;
  readonly balance: number;
  readonly previous: number;
  readonly cash?: number;
  readonly credit?: number;
}

function payloads() {
  const cell = (c: CellIn) => ({
    budget: {
      id: `mcb/${c.month}/${c.cat}`,
      entities_monthly_budget_id: mb(c.month),
      entities_subcategory_id: c.cat,
      budgeted: c.budgeted,
      is_tombstone: false,
    },
    calc: {
      id: `mcbc/${c.month}/${c.cat}`,
      entities_monthly_subcategory_budget_id: `mcb/${c.month}/${c.cat}`,
      balance: c.balance,
      balance_previous_month: c.previous,
      unbudgeted_cash_outflows: c.cash ?? 0,
      unbudgeted_credit_outflows: c.credit ?? 0,
      is_tombstone: false,
    },
  });
  const cells = [
    cell({ month: jan, cat: id.cat.rta, budgeted: 0, balance: 1_000_000, previous: 0 }),
    cell({
      month: jan,
      cat: id.cat.none,
      budgeted: 0,
      balance: -10_000,
      previous: 0,
      cash: -10_000,
    }),
    cell({
      month: jan,
      cat: id.cat.a,
      budgeted: 200_000,
      balance: -160_000,
      previous: 0,
      credit: -160_000,
    }),
    cell({ month: jan, cat: id.cat.b, budgeted: 50_000, balance: 10_000, previous: 0 }),
    cell({ month: jan, cat: id.cat.pay, budgeted: 0, balance: 40_000, previous: 0 }),
    cell({ month: feb, cat: id.cat.none, budgeted: 0, balance: 0, previous: -10_000 }),
    cell({ month: feb, cat: id.cat.a, budgeted: 0, balance: 0, previous: -160_000 }),
    cell({ month: feb, cat: id.cat.b, budgeted: 0, balance: 30_000, previous: 10_000 }),
    cell({ month: feb, cat: id.cat.pay, budgeted: 0, balance: 20_000, previous: 40_000 }),
  ];
  const txn = (
    tid: string,
    account: string,
    date: string,
    amount: number,
    category: string | null,
    transfer: { account: string; txn: string } | null = null,
  ) => ({
    id: tid,
    entities_account_id: account,
    date,
    amount,
    entities_subcategory_id: category,
    transfer_account_id: transfer?.account ?? null,
    transfer_transaction_id: transfer?.txn ?? null,
    cleared: "Cleared",
    accepted: true,
    is_tombstone: false,
    // Derived by YNAB per transaction; the mapper must never read them (constitution II).
    cash_amount: amount,
    credit_amount: 0,
  });
  const sub = (name: string, master: string, extra: object = {}) => ({
    id: name,
    entities_master_category_id: master,
    internal_name: null,
    type: "DFT",
    entities_account_id: null,
    is_tombstone: false,
    ...extra,
  });
  const definitions = {
    changed_entities: {
      be_accounts: [
        {
          id: id.acc.checking,
          account_type: "Checking",
          on_budget: true,
          is_closed: false,
          is_tombstone: false,
        },
        {
          id: id.acc.card,
          account_type: "CreditCard",
          on_budget: true,
          is_closed: false,
          is_tombstone: false,
        },
      ],
      be_master_categories: [
        {
          id: id.master.internal,
          internal_name: "MasterCategory/__Internal__",
          // YNAB leaves it null on internal groups (seen in the analysis's dataset).
          is_hidden: null,
          is_tombstone: false,
        },
        {
          id: id.master.debt,
          internal_name: "MasterCategory/__DebtPayment__",
          is_hidden: false,
          is_tombstone: false,
        },
        { id: id.master.spend, internal_name: null, is_hidden: false, is_tombstone: false },
      ],
      be_subcategories: [
        sub(id.cat.rta, id.master.internal, {
          internal_name: "Category/__ImmediateIncome__",
          type: null,
        }),
        sub(id.cat.none, id.master.internal, { internal_name: "Category/__None__", type: null }),
        sub(id.cat.split, id.master.internal, { internal_name: "Category/__Split__", type: null }),
        sub(id.cat.pay, id.master.debt, { type: "DBT", entities_account_id: id.acc.card }),
        sub(id.cat.a, id.master.spend),
        sub(id.cat.b, id.master.spend),
        sub(id.cat.gone, id.master.spend, { is_tombstone: true }),
      ],
      be_transactions: [
        txn("t1", id.acc.checking, "2026-01-02", 1_000_000, id.cat.rta),
        txn("t2", id.acc.card, "2026-01-05", -300_000, id.cat.a),
        txn("t3", id.acc.checking, "2026-01-06", -100_000, id.cat.split),
        txn("t4", id.acc.checking, "2026-01-07", -10_000, id.cat.none),
        txn("t5", id.acc.checking, "2026-01-20", -100_000, null, {
          account: id.acc.card,
          txn: "t6",
        }),
        txn("t6", id.acc.card, "2026-01-20", 100_000, null, {
          account: id.acc.checking,
          txn: "t5",
        }),
        { ...txn("t9", id.acc.checking, "2026-01-21", -999_000, id.cat.a), is_tombstone: true },
      ],
      be_subtransactions: [
        {
          id: "s1",
          entities_transaction_id: "t3",
          amount: -60_000,
          entities_subcategory_id: id.cat.a,
          transfer_account_id: null,
          transfer_transaction_id: null,
          is_tombstone: false,
        },
        {
          id: "s2",
          entities_transaction_id: "t3",
          amount: -40_000,
          entities_subcategory_id: id.cat.b,
          transfer_account_id: null,
          transfer_transaction_id: null,
          is_tombstone: false,
        },
      ],
      be_monthly_budgets: [
        { id: mb(jan), month: jan, is_tombstone: false },
        { id: mb(feb), month: feb, is_tombstone: false },
      ],
      be_monthly_subcategory_budgets: cells.map((c) => c.budget),
      be_monthly_subcategory_budget_calculations: cells.map((c) => c.calc),
      be_monthly_budget_calculations: [
        { entities_monthly_budget_id: mb(jan), available_to_budget: 750_000, is_tombstone: false },
        { entities_monthly_budget_id: mb(feb), available_to_budget: 740_000, is_tombstone: false },
      ],
      be_monthly_account_calculations: [
        {
          entities_account_id: id.acc.checking,
          month: jan,
          rolling_balance: 790_000,
          is_tombstone: false,
        },
        {
          entities_account_id: id.acc.card,
          month: jan,
          rolling_balance: -200_000,
          is_tombstone: false,
        },
        {
          entities_account_id: id.acc.card,
          month: feb,
          rolling_balance: -180_000,
          is_tombstone: false,
        },
      ],
    },
  };
  // February's refund arrives in a second payload, as YNAB's backfill does.
  const later = {
    changed_entities: {
      be_transactions: [txn("t7", id.acc.card, "2026-02-03", 20_000, id.cat.b)],
    },
  };
  return [definitions, later] as const;
}

const plan = {
  id: "plan",
  name: "Synthetic",
  ownerId: "owner",
  currency: "USD",
  currencyDecimals: 2,
  currencyFormat: {
    isoCode: "USD",
    decimalSeparator: ".",
    groupSeparator: ",",
    currencySymbol: "$",
    symbolFirst: true,
    displaySymbol: true,
  },
  dateFormat: "YYYY-MM-DD",
  flagNames: {},
  timeZone: "UTC",
};
const today = isoDate("2026-02-15");

describe("parity with YNAB's computed figures (T026b)", () => {
  it("maps a two-month payload into facts whose engine figures equal its derived values", () => {
    const entities = mergeSync(payloads());
    const result = compareParity(expectedFromSync(entities), factsFromSync(entities, plan), today);
    expect(result.mismatches).toEqual([]);
    // Every cell but Ready to Assign's, both months and the three account rows were compared.
    expect(result.checked).toEqual({ cells: 8, months: 2, accounts: 3 });
  });

  it("takes the plan's last month as the one before the payload's last: YNAB lists one month past it (YR-36)", () => {
    const entities = mergeSync(payloads());
    const april = { id: "mb/2026-04", month: "2026-04-01", is_tombstone: false };
    const facts = factsFromSync(
      { ...entities, be_monthly_budgets: [...entities.be_monthly_budgets, april] },
      plan,
    );
    expect([facts.plan.firstMonth, facts.plan.lastMonth]).toEqual(["2026-01", "2026-03"]);
  });

  it("never carries YNAB's derived per-transaction amounts into the facts (constitution II)", () => {
    const [definitions, later] = payloads();
    const altered = structuredClone(definitions);
    for (const t of altered.changed_entities.be_transactions) {
      t.cash_amount = 0;
      t.credit_amount = 12_345;
    }
    const facts = factsFromSync(mergeSync([altered, later]), plan);
    expect(facts).toEqual(factsFromSync(mergeSync([definitions, later]), plan));
    expect(JSON.stringify(facts)).not.toMatch(/cash_amount|credit_amount|12345/);
  });

  it("reports a seeded mismatch with both values", () => {
    const [definitions, later] = payloads();
    const seeded = structuredClone(definitions);
    const calc = seeded.changed_entities.be_monthly_subcategory_budget_calculations.find(
      (c) => c.id === `mcbc/${jan}/${id.cat.b}`,
    );
    if (calc === undefined) throw new Error("no cell to seed");
    calc.balance = 11_000;
    const entities = mergeSync([seeded, later]);
    const result = compareParity(expectedFromSync(entities), factsFromSync(entities, plan), today);
    expect(result.mismatches).toEqual([
      // The seeded balance also changes the activity YNAB's row implies.
      { figure: "activity", month: "2026-01", id: id.cat.b, ynab: -39_000, ours: -40_000 },
      { figure: "available", month: "2026-01", id: id.cat.b, ynab: 11_000, ours: 10_000 },
    ]);
  });
});

describe("target, upcoming and average figures (T042, FR-024, research R11)", () => {
  /**
   * The synthetic plan with, by hand from the engine's rules:
   * - a monthly "refill up to" 300 on A, created in January: February starts from nothing, as
   *   January's credit overspending does not carry (H1), so it needs 300 and completes in 1;
   * - a monthly schedule of -15 on B dated 20 February: February's upcoming is -15, once;
   * - February's averages over January alone: A assigned 200 and spent -360, B 50 and -40.
   */
  function withFigures(
    edit: (calc: Record<"a" | "b", Record<string, unknown>>) => void = () => undefined,
  ) {
    const [definitions, later] = payloads();
    const d = structuredClone(definitions) as unknown as {
      changed_entities: Record<string, Record<string, unknown>[]>;
    };
    const ce = d.changed_entities;
    const a = ce["be_subcategories"]?.find((s) => s["id"] === id.cat.a);
    if (a === undefined) throw new Error("no A");
    Object.assign(a, {
      goal_type: "NEED",
      goal_target_amount: 300_000,
      goal_cadence: 1,
      goal_cadence_frequency: 1,
      goal_day: null,
      goal_needs_whole_amount: false,
      goal_target_date: null,
      goal_created_on: "2026-01-01",
    });
    ce["be_scheduled_transactions"] = [
      {
        id: "s1",
        entities_account_id: id.acc.checking,
        date: "2026-02-20",
        frequency: "Monthly",
        amount: -15_000,
        entities_subcategory_id: id.cat.b,
        transfer_account_id: null,
        is_tombstone: false,
      },
    ];
    const calc = (cat: string) => {
      const found = ce["be_monthly_subcategory_budget_calculations"]?.find(
        (c) => c["id"] === `mcbc/${feb}/${cat}`,
      );
      if (found === undefined) throw new Error(`no February cell for ${cat}`);
      return found;
    };
    const none = {
      upcoming_transactions: 0,
      upcoming_transactions_count: 0,
      upcoming_transactions_first_date: null,
    };
    Object.assign(calc(id.cat.a), none, {
      goal_target: 300_000,
      goal_expected_completion: 1,
      budgeted_average: 200_000,
      spent_average: -360_000,
    });
    Object.assign(calc(id.cat.b), {
      // The payload writes 0, never null, for a category with no target (362 of 362 cells).
      goal_target: 0,
      goal_expected_completion: null,
      upcoming_transactions: -15_000,
      upcoming_transactions_count: 1,
      upcoming_transactions_first_date: "2026-02-20",
      budgeted_average: 50_000,
      spent_average: -40_000,
    });
    edit({ a: calc(id.cat.a), b: calc(id.cat.b) });
    return mergeSync([d, later]);
  }
  const run = (entities: ReturnType<typeof mergeSync>) =>
    compareParity(expectedFromSync(entities), factsFromSync(entities, plan), today);

  it("maps the target and the schedule, and finds YNAB's figures equal to the engine's", () => {
    const entities = withFigures();
    const facts = factsFromSync(entities, plan);
    expect(facts.targets).toEqual([
      expect.objectContaining({
        categoryId: id.cat.a,
        kind: "neededForSpending",
        amount: 300_000,
        cadence: 1,
        cadenceFrequency: 1,
        wholeAmount: false,
        createdOn: "2026-01-01",
      }),
    ]);
    expect(facts.scheduledTransactions).toEqual([
      expect.objectContaining({
        id: "s1",
        frequency: "monthly",
        dateNext: "2026-02-20",
        amount: -15_000,
        categoryId: id.cat.b,
      }),
    ]);
    expect(run(entities).mismatches).toEqual([]);
  });

  it.each([
    ["need this month", "a", "goal_target", 250_000, 300_000],
    ["expected completion", "a", "goal_expected_completion", 2, 1],
    ["average assigned", "b", "budgeted_average", 40_000, 50_000],
    ["average spent", "b", "spent_average", -30_000, -40_000],
    ["upcoming amount", "b", "upcoming_transactions", -16_000, -15_000],
    ["upcoming count", "b", "upcoming_transactions_count", 2, 1],
    ["upcoming first date", "b", "upcoming_transactions_first_date", "2026-02-21", "2026-02-20"],
  ] as const)("reports %s with both values", (figure, cat, field, ynab, ours) => {
    const result = run(withFigures((c) => void (c[cat][field] = ynab)));
    expect(result.mismatches).toEqual([
      { figure, month: "2026-02", id: cat === "a" ? id.cat.a : id.cat.b, ynab, ours },
    ]);
  });

  it("maps no target from a starter target, which has no creation date (research R11)", () => {
    const [definitions, later] = payloads();
    const d = structuredClone(definitions) as unknown as {
      changed_entities: Record<string, Record<string, unknown>[]>;
    };
    const b = d.changed_entities["be_subcategories"]?.find((x) => x["id"] === id.cat.b);
    if (b === undefined) throw new Error("no B");
    Object.assign(b, { goal_type: "NEED", goal_target_amount: 0, goal_created_on: null });
    expect(factsFromSync(mergeSync([d, later]), plan).targets).toEqual([]);
  });

  it("reports a need YNAB shows for a category the engine holds no target on", () => {
    const result = run(withFigures((c) => void (c.b["goal_target"] = 10_000)));
    expect(result.mismatches).toEqual([
      { figure: "need this month", month: "2026-02", id: id.cat.b, ynab: 10_000, ours: 0 },
    ]);
  });
});
