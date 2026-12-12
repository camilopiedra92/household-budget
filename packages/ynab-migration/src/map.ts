import {
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  creditAccountTypes,
  loanAccountTypes,
  isoDate,
  money,
  recordTransaction,
  updatePlanSettings,
  updateTransaction,
  upsertPayee,
  assign,
  recordMigrationRun,
  recordMoneyMovement,
  recordMoneyMovementGroup,
  setMonthNote,
  updateAccount,
  yearMonth,
  type Action,
  type IsoDate,
  type PlanState,
} from "@ynab-v2/domain";
import { createHash } from "node:crypto";
import type {
  Account,
  MoneyMovement,
  MoneyMovementGroup,
  CategoryBase,
  PlanDetail,
  SubTransactionBase,
  TransactionSummaryBase,
} from "ynab";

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
  /** When the run happens, ISO 8601: the time of its assignments and of the run itself. */
  readonly now: string;
}

/** What the reader fetched from YNAB for one run. */
export interface YnabRead {
  readonly plan: PlanDetail;
  readonly serverKnowledge: number;
  readonly moneyMovements: readonly MoneyMovement[];
  readonly moneyMovementGroups: readonly MoneyMovementGroup[];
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
export function planToSteps(read: YnabRead, options: MigrationOptions): MigrationStep[] {
  const { plan } = read;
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
    ...transactionSteps(live(plan.transactions), live(plan.subtransactions)),
    ...assignSteps(plan, options.now),
    ...read.moneyMovementGroups.map((g) =>
      step(recordMoneyMovementGroup, {
        groupId: g.id,
        month: yearMonth(g.month.slice(0, 7)),
        ...given("note", g.note),
        createdAt: g.group_created_at,
        ...given("performedBy", g.performed_by_user_id),
      }),
    ),
    ...read.moneyMovements.map((m) =>
      step(recordMoneyMovement, {
        movementId: m.id,
        month: yearMonth((m.month ?? "").slice(0, 7)),
        fromCategoryId: m.from_category_id ?? null,
        toCategoryId: m.to_category_id ?? null,
        amount: money(m.amount),
        movedAt: m.moved_at ?? "",
        // Every migrated movement is marked as such; YNAB's own kind is not in the API (YR-29).
        source: "migration",
        ...given("note", m.note),
        ...given("groupId", m.money_movement_group_id),
        ...given("performedBy", m.performed_by_user_id),
      }),
    ),
    ...live(plan.months).flatMap((m) =>
      m.note == null || m.note === ""
        ? []
        : [step(setMonthNote, { month: yearMonth(m.month.slice(0, 7)), note: m.note })],
    ),
    ...live(plan.accounts).flatMap((a) =>
      !a.closed && a.last_reconciled_at == null
        ? []
        : [
            step(updateAccount, {
              accountId: a.id,
              ...(a.closed ? { closed: true } : {}),
              ...given("lastReconciledAt", a.last_reconciled_at),
            }),
          ],
    ),
    ...flagNameSteps(live(plan.transactions)),
    step(recordMigrationRun, {
      ynabPlanId: plan.id,
      serverKnowledge: read.serverKnowledge,
      ranAt: options.now,
    }),
  ];
}

/**
 * YNAB's assigned amounts per category and month; 0 is no row (data-model Assignment.amount).
 * A migration's assign writes no history, but its input still names a history id: it is
 * derived from plan, category and month, so every run maps the same input.
 */
function assignSteps(plan: PlanDetail, now: string): MigrationStep[] {
  return live(plan.months).flatMap((m) =>
    m.categories
      .filter((c) => c.budgeted !== 0)
      .map((c) =>
        step(assign, {
          categoryId: c.id,
          month: yearMonth(m.month.slice(0, 7)),
          amount: c.budgeted,
          movementId: derivedId(`${plan.id}/assign/${c.id}/${m.month}`),
          movedAt: now,
        }),
      ),
  );
}

/** A UUID (version 8, RFC 9562) derived from a name: the same name always gives the same id. */
function derivedId(name: string): string {
  const hex = createHash("sha256").update(name).digest("hex").slice(0, 32).split("");
  hex[12] = "8";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** YNAB's "" and null both mean no flag. */
const flagOf = <C extends string>(color: C | "" | null | undefined): C | null =>
  color === "" || color == null ? null : color;

/** Present only when set: YNAB sends null and "" for "none". */
const given = <K extends string, V>(key: K, value: V | null | undefined) =>
  (value == null || value === "" ? {} : { [key]: value }) as Partial<Record<K, V>>;

/**
 * Transactions in YNAB's order. A transfer is recorded once, from the first side met, carrying
 * its budget side's category; that Action creates the other side, whose own state then follows
 * as an update, after every record. A split part's transfer creates its pair the same way.
 */
function transactionSteps(
  transactions: readonly TransactionSummaryBase[],
  parts: readonly SubTransactionBase[],
): MigrationStep[] {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const partsOf = (t: TransactionSummaryBase) => parts.filter((p) => p.transaction_id === t.id);
  const created = new Set(parts.flatMap((p) => p.transfer_transaction_id ?? []));
  const records: MigrationStep[] = [];
  for (const t of transactions) {
    if (created.has(t.id)) continue;
    const pair =
      t.transfer_transaction_id == null ? undefined : byId.get(t.transfer_transaction_id);
    if (pair !== undefined) created.add(pair.id);
    const split = partsOf(t);
    records.push(
      step(recordTransaction, {
        transactionId: t.id,
        accountId: t.account_id,
        date: isoDate(t.date),
        amount: t.amount,
        ...given("payeeId", t.payee_id),
        ...(split.length > 0 ? {} : given("categoryId", t.category_id ?? pair?.category_id)),
        ...given("transferAccountId", t.transfer_account_id),
        ...given("transferTransactionId", t.transfer_transaction_id),
        ...given("memo", t.memo),
        cleared: t.cleared,
        approved: t.approved,
        ...given("flagColor", flagOf(t.flag_color)),
        ...given("debtTransactionType", t.debt_transaction_type),
        ...(split.length === 0
          ? {}
          : {
              subtransactions: split.map((p) => ({
                subtransactionId: p.id,
                amount: p.amount,
                ...given("categoryId", p.category_id),
                ...given("payeeId", p.payee_id),
                ...given("memo", p.memo),
                ...given("transferAccountId", p.transfer_account_id),
                ...given("transferTransactionId", p.transfer_transaction_id),
              })),
            }),
      }),
    );
  }
  const updates = transactions
    .filter((t) => created.has(t.id))
    .map((t) =>
      step(updateTransaction, {
        transactionId: t.id,
        ...given("memo", t.memo),
        cleared: t.cleared,
        approved: t.approved,
        flagColor: flagOf(t.flag_color),
      }),
    );
  return [...records, ...updates];
}

/** Flag names live on each YNAB transaction; here they are the plan's, one per colour (YR-28). */
function flagNameSteps(transactions: readonly TransactionSummaryBase[]): MigrationStep[] {
  const names = new Map<string, string>();
  for (const t of transactions) {
    if (t.flag_color == null || t.flag_color === "" || t.flag_name == null) continue;
    const known = names.get(t.flag_color);
    if (known !== undefined && known !== t.flag_name) {
      throw new MigrationRefused(
        `the ${t.flag_color} flag has two names in YNAB; give it one name there and run again`,
      );
    }
    names.set(t.flag_color, t.flag_name);
  }
  return names.size === 0
    ? []
    : [step(updatePlanSettings, { flagNames: Object.fromEntries(names) })];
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
