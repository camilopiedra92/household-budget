import type { PlanState } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import type { PlanDetail } from "ynab";
import { applySteps } from "./in-memory-plan.ts";
import { planToSteps, type MigrationOptions } from "./map.ts";

/** Synthetic ids, names and amounts only (constitution VII). */
const id = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const owner = id(1);
const actor = `migration:ynab:${owner}`;
const now = "2026-12-12T15:00:00.000Z";
const options: MigrationOptions = { ownerId: owner, timeZone: "America/Bogota", now };

const group = (n: number, name: string, internal = false) => ({
  id: id(n),
  name,
  hidden: false,
  internal,
  deleted: false,
});
const category = (n: number, groupN: number, name: string, extra: object = {}) => ({
  id: id(n),
  category_group_id: id(groupN),
  name,
  hidden: false,
  internal: false,
  budgeted: 0,
  activity: 0,
  balance: 0,
  deleted: false,
  ...extra,
});
const tx = (n: number, amount: number, extra: object = {}) => ({
  id: id(n),
  date: "2026-11-05",
  amount,
  memo: null,
  cleared: "cleared",
  approved: true,
  flag_color: null,
  flag_name: null,
  account_id: id(30),
  payee_id: null,
  category_id: id(23),
  transfer_account_id: null,
  transfer_transaction_id: null,
  debt_transaction_type: null,
  deleted: false,
  ...extra,
});
const month = (m: string, categories: object[]) => ({
  month: m,
  note: null,
  income: 0,
  budgeted: 0,
  activity: 0,
  to_be_budgeted: 0,
  deleted: false,
  categories,
});

/** The first full read: one account, two categories, a payee, two transactions, assigned money. */
const first = {
  id: id(2),
  name: "Home",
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
    group(10, "Internal Master Category", true),
    group(12, "Needs"),
    group(13, "Old"),
  ],
  categories: [
    category(20, 10, "Inflow: Ready to Assign", { internal: true }),
    category(21, 10, "Uncategorized", { internal: true }),
    category(23, 12, "Food"),
    category(24, 12, "Fun"),
    category(25, 13, "Retired"),
  ],
  accounts: [
    {
      id: id(30),
      name: "Checking",
      type: "checking",
      on_budget: true,
      closed: false,
      balance: 0,
      cleared_balance: 0,
      uncleared_balance: 0,
      transfer_payee_id: id(130),
      deleted: false,
    },
  ],
  payees: [
    {
      id: id(130),
      name: "Transfer : Checking",
      transfer_account_id: id(30),
      hidden: false,
      deleted: false,
    },
    { id: id(40), name: "Shop", transfer_account_id: null, hidden: false, deleted: false },
  ],
  transactions: [tx(50, -10_000, { payee_id: id(40) }), tx(51, -20_000)],
  subtransactions: [],
  months: [month("2026-11-01", [{ ...category(23, 12, "Food"), budgeted: 100_000 }])],
} as unknown as PlanDetail;

const read = (plan: Partial<PlanDetail>, serverKnowledge = 8) => ({
  plan: plan as PlanDetail,
  serverKnowledge,
  moneyMovements: [],
  moneyMovementGroups: [],
  transactionHistory: [],
});

function stored(): PlanState {
  return applySteps(planToSteps({ ...read(first, 7) }, options), actor, "2026-12-12");
}

const shape = (steps: ReturnType<typeof planToSteps>) => steps.map((s) => [s.action.name, s.input]);

describe("a later run applies exactly YNAB's differences (T042, FR-023)", () => {
  it("maps an unchanged plan to no fact changes, whether read in full or as a delta (US2-AS3, SC-004)", () => {
    const run = ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }];
    expect(shape(planToSteps(read({ id: id(2) }), options, stored()))).toEqual([run]);
    expect(shape(planToSteps(read(first), options, stored()))).toEqual([run]);
  });

  it("keeps a transaction entered from a scheduled one under a UUID derived from YNAB's id, on every run", () => {
    // YNAB ids such a transaction "<scheduled transaction id>_<date>" (observed 2026-12-12).
    const ynabId = `${id(60)}_2026-11-05`;
    const plan = {
      ...first,
      transactions: [...(first.transactions ?? []), { ...tx(0, -7_000), id: ynabId }],
    } as Partial<PlanDetail>;
    const steps = planToSteps(read(plan, 7), options);
    const recorded = steps
      .filter((s) => s.action.name === "recordTransaction")
      .map((s) => (s.input as { transactionId: string }).transactionId);
    const derived = recorded.find((t) => t !== id(50) && t !== id(51));
    expect(derived).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const again = applySteps(steps, actor, "2026-12-12");
    const run = ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }];
    expect(shape(planToSteps(read(plan), options, again))).toEqual([run]);
    const deleted = { id: id(2), transactions: [{ ...tx(0, -7_000), id: ynabId, deleted: true }] };
    expect(shape(planToSteps(read(deleted as Partial<PlanDetail>), options, again))).toEqual([
      ["deleteTransaction", { transactionId: derived, blockedAt: now }],
      run,
    ]);
  });

  it("maps one added, one edited and one deleted transaction to exactly those Actions (US2-AS4)", () => {
    const delta = {
      id: id(2),
      transactions: [
        tx(52, -5_000, { category_id: id(24) }),
        tx(50, -12_000, { payee_id: id(40), memo: "café" }),
        tx(51, -20_000, { deleted: true }),
      ],
    };
    expect(shape(planToSteps(read(delta as Partial<PlanDetail>), options, stored()))).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(52),
          accountId: id(30),
          date: "2026-11-05",
          amount: -5_000,
          categoryId: id(24),
          cleared: "cleared",
          approved: true,
          debtTransactionType: null,
        },
      ],
      [
        "updateTransaction",
        { transactionId: id(50), amount: -12_000, memo: "café", sideOnly: true },
      ],
      ["deleteTransaction", { transactionId: id(51), blockedAt: now }],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }],
    ]);
  });

  it("recategorises, moves the money, then tombstones a category YNAB deleted, writing no movement (EC:category deleted in YNAB, YR-30)", () => {
    const delta = {
      id: id(2),
      categories: [category(23, 12, "Food", { deleted: true })],
      transactions: [
        tx(50, -10_000, { payee_id: id(40), category_id: id(24) }),
        tx(51, -20_000, { category_id: id(24) }),
      ],
      months: [
        month("2026-11-01", [
          { ...category(23, 12, "Food", { deleted: true }), budgeted: 0 },
          { ...category(24, 12, "Fun"), budgeted: 100_000 },
        ]),
      ],
    };
    const steps = planToSteps(read(delta as Partial<PlanDetail>), options, stored());
    expect(steps.map((s) => s.action.name)).toEqual([
      "updateTransaction",
      "updateTransaction",
      "assign",
      "assign",
      "deleteCategory",
      "recordMigrationRun",
    ]);
    expect(steps[4]?.input).toEqual({ categoryId: id(23), movementIds: [], movedAt: now });
    const after = applySteps(steps, actor, "2026-12-12", stored());
    expect(after.categories.find((c) => c.id === id(23))).toMatchObject({ deleted: true });
    expect(after.assignments.map((a) => [a.categoryId, a.amount])).toEqual([[id(24), 100_000]]);
    expect(after.moneyMovements).toEqual([]);
  });

  it("treats budgeted 0 as no row: nothing to assign where nothing is stored", () => {
    const delta = {
      id: id(2),
      months: [month("2026-12-01", [{ ...category(24, 12, "Fun"), budgeted: 0 }])],
    };
    expect(
      shape(planToSteps(read(delta as Partial<PlanDetail>), options, stored())).map(
        ([name]) => name,
      ),
    ).toEqual(["recordMigrationRun"]);
  });

  it("deletes in the order transactions, categories, groups, payees, accounts", () => {
    const delta = {
      id: id(2),
      category_groups: [{ ...group(13, "Old"), deleted: true }],
      categories: [category(25, 13, "Retired", { deleted: true })],
      payees: [
        { id: id(40), name: "Shop", transfer_account_id: null, hidden: false, deleted: true },
      ],
      accounts: [{ ...(first.accounts?.[0] ?? {}), deleted: true }],
      transactions: [tx(50, -10_000, { deleted: true }), tx(51, -20_000, { deleted: true })],
      months: [month("2026-11-01", [{ ...category(23, 12, "Food"), budgeted: 0 }])],
    };
    const steps = planToSteps(read(delta as Partial<PlanDetail>), options, stored());
    expect(steps.map((s) => s.action.name)).toEqual([
      "assign",
      "deleteTransaction",
      "deleteTransaction",
      "deleteCategory",
      "deleteCategoryGroup",
      "deletePayee",
      "deleteAccount",
      "recordMigrationRun",
    ]);
    expect(() => applySteps(steps, actor, "2026-12-12", stored())).not.toThrow();
  });
});
