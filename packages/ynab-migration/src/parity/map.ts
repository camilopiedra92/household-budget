import {
  addMonths,
  money,
  neg,
  notImported,
  scheduleFrequencies,
  sub,
  ZERO,
} from "@ynab-v2/domain";
import type { AccountType, IsoDate, Money, PlanFacts, RowOf, YearMonth } from "@ynab-v2/domain";
import { z } from "zod";
import { targetKinds } from "../map.ts";

/**
 * YNAB's sync payload (`changed_entities`, the independent analysis's evidence/data and its
 * docs/02), read for the local parity check (T026b). Only the fields the check uses are parsed:
 * zod drops every other key, so YNAB's derived per-transaction fields (`cash_amount`,
 * `credit_amount` and the like) cannot reach the facts, and the check is not circular
 * (constitution II).
 */
const live = { is_tombstone: z.boolean() };
const month = z.string().regex(/^\d{4}-\d{2}-01$/);
const accountTypeOf = {
  Checking: "checking",
  Savings: "savings",
  Cash: "cash",
  CreditCard: "creditCard",
  LineOfCredit: "lineOfCredit",
  OtherAsset: "otherAsset",
  OtherLiability: "otherLiability",
  Mortgage: "mortgage",
  AutoLoan: "autoLoan",
  StudentLoan: "studentLoan",
  PersonalLoan: "personalLoan",
  MedicalDebt: "medicalDebt",
  OtherDebt: "otherDebt",
} as const satisfies Record<string, AccountType>;
const cleared = { Uncleared: "uncleared", Cleared: "cleared", Reconciled: "reconciled" } as const;
/** The payload names a frequency as YNAB's client does: ours capitalised ("EveryOtherWeek"). */
const frequencyNames = scheduleFrequencies.map((f) => f.charAt(0).toUpperCase() + f.slice(1)) as [
  string,
  ...string[],
];
const frequencyOf = new Map(frequencyNames.map((name, i) => [name, scheduleFrequencies[i]]));

const entitySchemas = {
  be_accounts: z.object({
    id: z.string(),
    account_type: z.enum(Object.keys(accountTypeOf) as [keyof typeof accountTypeOf]),
    is_closed: z.boolean(),
    ...live,
  }),
  be_master_categories: z.object({
    id: z.string(),
    internal_name: z.string().nullable(),
    // null on YNAB's internal groups.
    is_hidden: z.boolean().nullable(),
    ...live,
  }),
  be_subcategories: z.object({
    id: z.string(),
    entities_master_category_id: z.string(),
    internal_name: z.string().nullable(),
    type: z.enum(["DFT", "DBT"]).nullable(),
    entities_account_id: z.string().nullable(),
    // The target's own fields, as the API's goal_* (docs/02 §3 of the analysis).
    goal_type: z.enum(Object.keys(targetKinds) as [keyof typeof targetKinds]).nullish(),
    goal_target_amount: z.int().nullish(),
    goal_cadence: z.int().nullish(),
    goal_cadence_frequency: z.int().nullish(),
    goal_day: z.int().nullish(),
    goal_needs_whole_amount: z.boolean().nullish(),
    goal_target_date: z.iso.date().nullish(),
    goal_created_on: z.iso.date().nullish(),
    ...live,
  }),
  be_scheduled_transactions: z.object({
    id: z.string(),
    entities_account_id: z.string(),
    // The next date; the payload carries no anchor of its own.
    date: z.iso.date(),
    frequency: z.enum(frequencyNames),
    amount: z.int(),
    entities_subcategory_id: z.string().nullable(),
    transfer_account_id: z.string().nullable(),
    ...live,
  }),
  be_transactions: z.object({
    id: z.string(),
    entities_account_id: z.string(),
    date: z.iso.date(),
    amount: z.int(),
    entities_subcategory_id: z.string().nullable(),
    transfer_account_id: z.string().nullable(),
    transfer_transaction_id: z.string().nullable(),
    cleared: z.enum(Object.keys(cleared) as [keyof typeof cleared]),
    accepted: z.boolean(),
    ...live,
  }),
  be_subtransactions: z.object({
    id: z.string(),
    entities_transaction_id: z.string(),
    amount: z.int(),
    entities_subcategory_id: z.string().nullable(),
    transfer_account_id: z.string().nullable(),
    transfer_transaction_id: z.string().nullable(),
    ...live,
  }),
  be_monthly_budgets: z.object({ id: z.string(), month, ...live }),
  be_monthly_subcategory_budgets: z.object({
    id: z.string(),
    entities_monthly_budget_id: z.string(),
    entities_subcategory_id: z.string(),
    budgeted: z.int(),
    ...live,
  }),
  be_monthly_subcategory_budget_calculations: z.object({
    entities_monthly_subcategory_budget_id: z.string(),
    balance: z.int(),
    balance_previous_month: z.int(),
    unbudgeted_cash_outflows: z.int(),
    unbudgeted_credit_outflows: z.int(),
    // YNAB's figures the public API does not publish (research R11): absent in a payload that
    // lacks them, and then not compared.
    goal_target: z.int().nullish(),
    goal_expected_completion: z.int().nullish(),
    upcoming_transactions: z.int().nullish(),
    upcoming_transactions_count: z.int().nullish(),
    upcoming_transactions_first_date: z.iso.date().nullish(),
    budgeted_average: z.int().nullish(),
    spent_average: z.int().nullish(),
    ...live,
  }),
  be_monthly_budget_calculations: z.object({
    entities_monthly_budget_id: z.string(),
    available_to_budget: z.int(),
    ...live,
  }),
  be_monthly_account_calculations: z.object({
    entities_account_id: z.string(),
    month,
    rolling_balance: z.int(),
    ...live,
  }),
};
type Schemas = typeof entitySchemas;
export type SyncEntities = { readonly [K in keyof Schemas]: readonly z.infer<Schemas[K]>[] };

const payloadSchema = z.object({
  changed_entities: z.object({
    be_accounts: z.array(entitySchemas.be_accounts).optional(),
    be_master_categories: z.array(entitySchemas.be_master_categories).optional(),
    be_subcategories: z.array(entitySchemas.be_subcategories).optional(),
    be_transactions: z.array(entitySchemas.be_transactions).optional(),
    be_scheduled_transactions: z.array(entitySchemas.be_scheduled_transactions).optional(),
    be_subtransactions: z.array(entitySchemas.be_subtransactions).optional(),
    be_monthly_budgets: z.array(entitySchemas.be_monthly_budgets).optional(),
    be_monthly_subcategory_budgets: z
      .array(entitySchemas.be_monthly_subcategory_budgets)
      .optional(),
    be_monthly_subcategory_budget_calculations: z
      .array(entitySchemas.be_monthly_subcategory_budget_calculations)
      .optional(),
    be_monthly_budget_calculations: z
      .array(entitySchemas.be_monthly_budget_calculations)
      .optional(),
    be_monthly_account_calculations: z
      .array(entitySchemas.be_monthly_account_calculations)
      .optional(),
  }),
});

function kept<T extends { readonly is_tombstone: boolean }>(
  lists: (readonly T[] | undefined)[],
): T[] {
  return lists.flatMap((rows) => rows ?? []).filter((row) => !row.is_tombstone);
}

/** Joins payloads (YNAB sends a bootstrap and a backfill), dropping deleted rows. */
export function mergeSync(payloads: readonly unknown[]): SyncEntities {
  const parsed = payloads.map((p) => payloadSchema.parse(p).changed_entities);
  return {
    be_accounts: kept(parsed.map((e) => e.be_accounts)),
    be_master_categories: kept(parsed.map((e) => e.be_master_categories)),
    be_subcategories: kept(parsed.map((e) => e.be_subcategories)),
    be_transactions: kept(parsed.map((e) => e.be_transactions)),
    be_scheduled_transactions: kept(parsed.map((e) => e.be_scheduled_transactions)),
    be_subtransactions: kept(parsed.map((e) => e.be_subtransactions)),
    be_monthly_budgets: kept(parsed.map((e) => e.be_monthly_budgets)),
    be_monthly_subcategory_budgets: kept(parsed.map((e) => e.be_monthly_subcategory_budgets)),
    be_monthly_subcategory_budget_calculations: kept(
      parsed.map((e) => e.be_monthly_subcategory_budget_calculations),
    ),
    be_monthly_budget_calculations: kept(parsed.map((e) => e.be_monthly_budget_calculations)),
    be_monthly_account_calculations: kept(parsed.map((e) => e.be_monthly_account_calculations)),
  };
}

const yearMonth = (date: string): YearMonth => date.slice(0, 7) as YearMonth;

/** YNAB's internal categories, by `internal_name` (docs/02 of the independent analysis). */
function internalIds(entities: SyncEntities) {
  const find = (name: string) => {
    const found = entities.be_subcategories.find((s) => s.internal_name === name);
    if (found === undefined) throw new Error(`the payload has no ${name}`);
    return found.id;
  };
  return {
    readyToAssign: find("Category/__ImmediateIncome__"),
    none: find("Category/__None__"),
    split: find("Category/__Split__"),
  };
}

/**
 * The plan's facts. Fields the engine does not read (names, payees, memos, flags) are left
 * empty: this is a parity check of figures; the migration proper is T042.
 */
export function factsFromSync(
  entities: SyncEntities,
  plan: Omit<RowOf<"Plan">, "firstMonth" | "lastMonth">,
): PlanFacts {
  const ids = internalIds(entities);
  const monthOf = new Map(entities.be_monthly_budgets.map((m) => [m.id, yearMonth(m.month)]));
  const months = [...monthOf.values()].sort();
  const firstMonth = months[0];
  if (firstMonth === undefined) throw new Error("the payload has no months");
  // YNAB lists months through one past the plan's last month (register YR-36).
  const last = months.at(-1) ?? firstMonth;
  const lastMonth = last > firstMonth ? addMonths(last, -1) : firstMonth;
  // A split parent's category and an amount with no category carry no category of ours.
  const category = (id: string | null) => (id === ids.none || id === ids.split ? null : id);
  return {
    plan: { ...plan, firstMonth, lastMonth },
    accounts: entities.be_accounts.map((a) => ({
      id: a.id,
      planId: plan.id,
      name: a.id,
      type: accountTypeOf[a.account_type],
      closed: a.is_closed,
      note: null,
      lastReconciledAt: null,
      loanDetails: null,
      importSettings: null,
    })),
    categoryGroups: entities.be_master_categories.map((g, index) => ({
      id: g.id,
      planId: plan.id,
      name: g.id,
      hidden: g.is_hidden === true || g.internal_name === "MasterCategory/__Hidden__",
      sortOrder: index,
      kind:
        g.internal_name === "MasterCategory/__Internal__"
          ? ("internal" as const)
          : g.internal_name === "MasterCategory/__DebtPayment__"
            ? ("creditCardPayments" as const)
            : ("standard" as const),
      deleted: false,
    })),
    categories: entities.be_subcategories
      .filter((s) => s.id !== ids.split)
      .map((s, index) => ({
        id: s.id,
        planId: plan.id,
        groupId: s.entities_master_category_id,
        name: s.id,
        hidden: false,
        sortOrder: index,
        kind:
          s.id === ids.readyToAssign
            ? ("readyToAssignInflow" as const)
            : s.id === ids.none
              ? ("uncategorized" as const)
              : s.type === "DBT"
                ? ("creditCardPayment" as const)
                : ("standard" as const),
        linkedAccountId: s.type === "DBT" ? s.entities_account_id : null,
        note: null,
        deleted: false,
      })),
    payees: [],
    transactions: entities.be_transactions.map((t) => ({
      id: t.id,
      planId: plan.id,
      accountId: t.entities_account_id,
      date: t.date as IsoDate,
      amount: t.amount as Money,
      payeeId: null,
      categoryId: category(t.entities_subcategory_id),
      transferAccountId: t.transfer_account_id,
      transferTransactionId: t.transfer_transaction_id,
      memo: null,
      cleared: cleared[t.cleared],
      approved: t.accepted,
      debtTransactionType: null,
      flagColor: null,
      ...notImported,
    })),
    subtransactions: entities.be_subtransactions.map((s) => ({
      id: s.id,
      transactionId: s.entities_transaction_id,
      amount: s.amount as Money,
      categoryId: category(s.entities_subcategory_id),
      transferAccountId: s.transfer_account_id,
      transferTransactionId: s.transfer_transaction_id,
      payeeId: null,
      memo: null,
    })),
    assignments: entities.be_monthly_subcategory_budgets
      .filter((b) => b.budgeted !== 0)
      .map((b) => {
        const m = monthOf.get(b.entities_monthly_budget_id);
        if (m === undefined) throw new Error(`no month ${b.entities_monthly_budget_id}`);
        return {
          planId: plan.id,
          categoryId: b.entities_subcategory_id,
          month: m,
          amount: b.budgeted as Money,
        };
      }),
    targets: entities.be_subcategories.flatMap((s) =>
      s.goal_type == null || s.goal_created_on == null
        ? []
        : [
            {
              categoryId: s.id,
              planId: plan.id,
              kind: targetKinds[s.goal_type],
              amount: (s.goal_target_amount ?? 0) as Money,
              cadence: s.goal_cadence ?? null,
              cadenceFrequency: s.goal_cadence_frequency ?? null,
              day: s.goal_day ?? null,
              dueDate: (s.goal_target_date ?? null) as IsoDate | null,
              // No rollover choice refills up to, as the migration reads it (research R11).
              wholeAmount: s.goal_needs_whole_amount ?? false,
              createdOn: s.goal_created_on as IsoDate,
            },
          ],
    ),
    // A snooze changes only the apps' underfunded, which this check does not compare.
    targetSnoozes: [],
    expectedIncomes: [],
    // No figure compared reads an account's place.
    accountPlaces: [],
    scheduledTransactions: entities.be_scheduled_transactions.map((s) => {
      const frequency = frequencyOf.get(s.frequency);
      if (frequency === undefined) throw new Error(`unknown frequency ${s.frequency}`);
      return {
        id: s.id,
        planId: plan.id,
        accountId: s.entities_account_id,
        frequency,
        // The payload has no anchor, so the next date stands for it: a schedule whose day the
        // month cut short (the 31st falling on the 30th) would walk on from the shorter day.
        dateFirst: s.date as IsoDate,
        dateNext: s.date as IsoDate,
        amount: s.amount as Money,
        payeeId: null,
        categoryId: category(s.entities_subcategory_id),
        transferAccountId: s.transfer_account_id,
        memo: null,
        flagColor: null,
      };
    }),
    // The analysis's dataset holds no split schedule (be_scheduled_subtransactions is empty).
    scheduledSubtransactions: [],
  };
}

export interface ExpectedCell {
  readonly month: YearMonth;
  readonly categoryId: string;
  readonly assigned: number;
  readonly activity: number;
  readonly available: number;
  /** YNAB's unbudgeted cash and credit outflows, for categories other than payment ones. */
  readonly overspending: { readonly cash: number; readonly credit: number } | null;
  /** YNAB's figures the public API does not publish, where the payload carries them (R11). */
  readonly unpublished: {
    readonly need: number | null;
    readonly expectedCompletion: number | null;
    readonly upcoming: {
      readonly amount: number;
      readonly count: number;
      readonly firstDate: string | null;
    };
    readonly averageAssigned: number;
    readonly averageSpent: number;
  } | null;
}

export interface Expected {
  readonly cells: readonly ExpectedCell[];
  readonly months: readonly { readonly month: YearMonth; readonly availableToBudget: number }[];
  readonly accounts: readonly {
    readonly month: YearMonth;
    readonly accountId: string;
    readonly balance: number;
  }[];
}

/**
 * YNAB's own figures in the payload (constitution VI, evidence 1). A cell's activity is what
 * its row implies, `balance − max(previous balance, 0) − budgeted` (H1). Ready to Assign's
 * inflow cell is left out: YNAB keeps one, but its money is the month's Ready to Assign,
 * compared on its own (FR-009). A payment category's unbudgeted outflows are its net
 * payments, not overspending (the independent analysis, docs/03 §5.2), so they are not compared.
 */
export function expectedFromSync(entities: SyncEntities): Expected {
  const ids = internalIds(entities);
  const monthOf = new Map(entities.be_monthly_budgets.map((m) => [m.id, yearMonth(m.month)]));
  const budgetOf = new Map(entities.be_monthly_subcategory_budgets.map((b) => [b.id, b]));
  const payment = new Set(
    entities.be_subcategories.filter((s) => s.type === "DBT").map((s) => s.id),
  );
  const cells: ExpectedCell[] = [];
  for (const c of entities.be_monthly_subcategory_budget_calculations) {
    const budget = budgetOf.get(c.entities_monthly_subcategory_budget_id);
    const m = budget && monthOf.get(budget.entities_monthly_budget_id);
    if (budget === undefined || m === undefined)
      throw new Error(`no budget row for ${c.entities_monthly_subcategory_budget_id}`);
    if (budget.entities_subcategory_id === ids.readyToAssign) continue;
    cells.push({
      month: m,
      categoryId: budget.entities_subcategory_id,
      assigned: budget.budgeted,
      // Constitution I: amounts go through the money module, even when exact as numbers.
      activity: sub(
        sub(
          money(c.balance),
          c.balance_previous_month > 0 ? money(c.balance_previous_month) : ZERO,
          "parity activity",
        ),
        money(budget.budgeted),
        "parity activity",
      ),
      available: c.balance,
      overspending: payment.has(budget.entities_subcategory_id)
        ? null
        : {
            cash: neg(money(c.unbudgeted_cash_outflows)),
            credit: neg(money(c.unbudgeted_credit_outflows)),
          },
      // YNAB writes every one of them on a calculation row, or none in an older payload.
      unpublished:
        c.upcoming_transactions === undefined
          ? null
          : {
              need: c.goal_target ?? null,
              expectedCompletion: c.goal_expected_completion ?? null,
              upcoming: {
                amount: c.upcoming_transactions ?? 0,
                count: c.upcoming_transactions_count ?? 0,
                firstDate: c.upcoming_transactions_first_date ?? null,
              },
              averageAssigned: c.budgeted_average ?? 0,
              averageSpent: c.spent_average ?? 0,
            },
    });
  }
  return {
    cells,
    months: entities.be_monthly_budget_calculations.map((b) => {
      const m = monthOf.get(b.entities_monthly_budget_id);
      if (m === undefined) throw new Error(`no month ${b.entities_monthly_budget_id}`);
      return { month: m, availableToBudget: b.available_to_budget };
    }),
    accounts: entities.be_monthly_account_calculations.map((a) => ({
      month: yearMonth(a.month),
      accountId: a.entities_account_id,
      balance: a.rolling_balance,
    })),
  };
}
