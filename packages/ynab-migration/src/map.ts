import {
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  creditAccountTypes,
  loanAccountTypes,
  isoDate,
  money,
  upsertPayee,
  yearMonth,
  type Action,
  type IsoDate,
  type PlanState,
} from "@ynab-v2/domain";
import type { Account, CategoryBase, PlanDetail } from "ynab";

/** The YNAB plan cannot be migrated as it stands; the message says what to fix there. */
export class MigrationRefused extends Error {
  override readonly name = "MigrationRefused";
}

/**
 * One Action and its input, in the order a run applies them. `never` as the input type lets
 * any Action sit in one list: an Action accepting some input accepts a `never` one.
 */
export interface MigrationStep {
  readonly action: Action<PlanState, never> | Action<null, never>;
  readonly input: unknown;
}

const step = <S extends PlanState | null, I>(action: Action<S, I>, input: I): MigrationStep => ({
  action: action as unknown as MigrationStep["action"],
  input,
});

export interface MigrationOptions {
  /** The person running the migration, who owns the new plan. */
  readonly ownerId: string;
  /** The plan's IANA time zone: YNAB's API does not expose one (FR-014). */
  readonly timeZone: string;
}

/** YNAB's own names for its fixed rows, which the public API marks only by name. */
const ynabNames = {
  readyToAssign: "Inflow: Ready to Assign",
  uncategorized: "Uncategorized",
  paymentGroup: "Credit Card Payments",
} as const;

const live = <T extends { deleted: boolean }>(rows: readonly T[] | null | undefined): T[] =>
  (rows ?? []).filter((r) => !r.deleted);

function one<T>(rows: readonly T[], what: string): T {
  const [only, ...more] = rows;
  if (only === undefined || more.length > 0) {
    throw new MigrationRefused(
      `expected exactly one ${what} in the YNAB plan, found ${String(rows.length)}`,
    );
  }
  return only;
}

/**
 * Maps a YNAB plan read in full to the Actions that create it here (FR-022), keeping YNAB's
 * ids. Deleted rows are left out of a first migration: they hold no live facts.
 */
export function planToSteps(plan: PlanDetail, options: MigrationOptions): MigrationStep[] {
  const groups = live(plan.category_groups);
  const categories = live(plan.categories);
  const internal = (name: string) =>
    one(
      categories.filter((c) => c.internal && c.name === name),
      `internal category "${name}"`,
    );
  const readyToAssign = internal(ynabNames.readyToAssign);
  const uncategorized = internal(ynabNames.uncategorized);
  const paymentGroup = groups.find((g) => !g.internal && g.name === ynabNames.paymentGroup);
  const userGroups = groups.filter((g) => !g.internal && g !== paymentGroup);
  const format = plan.currency_format;
  if (format == null) throw new MigrationRefused("the YNAB plan has no currency format");

  return [
    step(createPlan, {
      planId: plan.id,
      ownerId: options.ownerId,
      name: plan.name,
      currency: format.iso_code,
      currencyDecimals: format.decimal_digits,
      currencyFormat: {
        isoCode: format.iso_code,
        decimalSeparator: format.decimal_separator,
        groupSeparator: format.group_separator,
        currencySymbol: format.currency_symbol,
        symbolFirst: format.symbol_first,
        displaySymbol: format.display_symbol,
      },
      dateFormat: plan.date_format?.format ?? "YYYY-MM-DD",
      timeZone: options.timeZone,
      firstMonth: yearMonth((plan.first_month ?? "").slice(0, 7)),
      internalGroupId: readyToAssign.category_group_id,
      readyToAssignCategoryId: readyToAssign.id,
      uncategorizedCategoryId: uncategorized.id,
    }),
    ...userGroups.flatMap((group, groupOrder) => [
      step(createCategoryGroup, {
        groupId: group.id,
        name: group.name,
        hidden: group.hidden,
        sortOrder: groupOrder,
      }),
      ...categories
        .filter((c) => c.category_group_id === group.id)
        .map((c, order) =>
          step(createCategory, {
            categoryId: c.id,
            groupId: group.id,
            name: c.name,
            hidden: c.hidden,
            sortOrder: order,
            ...(c.note == null || c.note === "" ? {} : { note: c.note }),
          }),
        ),
    ]),
    ...live(plan.accounts).map((a) =>
      step(createAccount, accountInput(a, paymentCategoryOf(a, categories, paymentGroup?.id))),
    ),
    ...live(plan.payees)
      .filter((p) => p.transfer_account_id == null)
      .map((p) => step(upsertPayee, { payeeId: p.id, name: p.name, hidden: p.hidden })),
  ];
}

/**
 * A card's payment category: the one in YNAB's Credit Card Payments group carrying the card's
 * name. The API has no explicit link, so anything but exactly one match refuses the run
 * (register L-11).
 */
function paymentCategoryOf(
  account: Account,
  categories: readonly CategoryBase[],
  paymentGroupId: string | undefined,
): { categoryId: string; groupId: string } | null {
  if (!creditAccountTypes.includes(account.type)) return null;
  const match = one(
    categories.filter((c) => c.category_group_id === paymentGroupId && c.name === account.name),
    `payment category named like the card "${account.name}"`,
  );
  return { categoryId: match.id, groupId: match.category_group_id };
}

function accountInput(account: Account, payment: { categoryId: string; groupId: string } | null) {
  const { type } = account;
  if (account.transfer_payee_id == null) {
    throw new MigrationRefused(`the YNAB account "${account.name}" has no transfer payee`);
  }
  return {
    accountId: account.id,
    name: account.name,
    type,
    transferPayeeId: account.transfer_payee_id,
    ...(account.note == null || account.note === "" ? {} : { note: account.note }),
    ...(payment === null
      ? {}
      : { paymentCategoryId: payment.categoryId, paymentGroupId: payment.groupId }),
    ...(loanAccountTypes.includes(type)
      ? {
          loanDetails: {
            interestRates: dated(account.debt_interest_rates, (rate) => rate),
            minimumPayments: dated(account.debt_minimum_payments, money),
            escrowAmounts: dated(account.debt_escrow_amounts, money),
          },
        }
      : {}),
  };
}

/** A YNAB date-keyed series, its dates and values parsed into the domain's types. */
function dated<T>(
  series: Readonly<Record<string, number>> | null | undefined,
  value: (n: number) => T,
): Record<IsoDate, T> {
  return Object.fromEntries(
    Object.entries(series ?? {}).map(([date, n]) => [isoDate(date), value(n)]),
  );
}
