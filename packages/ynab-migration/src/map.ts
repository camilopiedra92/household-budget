import {
  createAccount,
  createCategory,
  createCategoryGroup,
  createPlan,
  openMonth,
  creditAccountTypes,
  loanAccountTypes,
  isoDate,
  money,
  recordTransaction,
  updatePlanSettings,
  updateTransaction,
  upsertPayee,
  deleteAccount,
  deleteCategory,
  deleteCategoryGroup,
  deletePayee,
  deleteTransaction,
  foldText,
  notImported,
  recordBlockedImportIds,
  recordImportFields,
  recordInterestCategory,
  recordMatchedPartner,
  setPayeeRenameRule,
  updateCategory,
  updateCategoryGroup,
  assign,
  recordMigrationRun,
  recordMoneyMovement,
  recordMoneyMovementGroup,
  setMonthNote,
  setTarget,
  createScheduledTransaction,
  updateScheduledTransaction,
  deleteScheduledTransaction,
  removeTarget,
  snoozeTarget,
  updateAccount,
  yearMonth,
  type Action,
  type IsoDate,
  type PayeeKind,
  type PlanFacts,
  type PlanState,
  type RowOf,
} from "@ynab-v2/domain";
import { createHash } from "node:crypto";
import type {
  Account,
  MoneyMovement,
  MoneyMovementGroup,
  Category,
  CategoryBase,
  CategoryGroup,
  CurrencyFormat,
  PlanDetail,
  ScheduledSubTransactionBase,
  ScheduledTransactionSummary,
  SubTransactionBase,
  TransactionSummaryBase,
  TransactionDetail,
} from "ynab";

/** The YNAB plan cannot be migrated as it stands; the message says what to fix there. */
export class MigrationRefused extends Error {
  override readonly name = "MigrationRefused";
}

/**
 * One Action and its input, in the order a run applies them. `never` as the input type lets
 * any Action sit in one list: an Action accepting some input accepts a `never` one.
 */
/** One Action of a run: on the plan's state, or, like createPlan, on no state. */
export type MigrationStep =
  | { readonly on: "plan"; readonly action: Action<PlanState, never>; readonly input: unknown }
  | { readonly on: "none"; readonly action: Action<null, never>; readonly input: unknown };

const step = <I>(action: Action<PlanState, I>, input: I): MigrationStep => ({
  on: "plan",
  action: action as unknown as Action<PlanState, never>,
  input,
});

/** A step on no state: createPlan here, createPerson in the migrate command. */
export const stepOnNoState = <I>(action: Action<null, I>, input: I): MigrationStep => ({
  on: "none",
  action: action as unknown as Action<null, never>,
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
  /** Every transaction YNAB ever held, deleted ones and matched imports included (R13). */
  readonly transactionHistory: readonly TransactionDetail[];
}

/** YNAB's own names for its fixed rows, which the public API marks only by name. */
export const ynabNames = {
  readyToAssign: "Inflow: Ready to Assign",
  uncategorized: "Uncategorized",
  paymentGroup: "Credit Card Payments",
  hiddenGroup: "Hidden Categories",
  interest: "Credit Card Interest",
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
 * YNAB's own payees by their role (research R10). The API marks none, so they are found by the
 * English names YNAB gives them, the first by id where a plan has two of a name: the plan holds
 * one of each. A role the stored plan already gives stays with its payee, so a re-run never
 * moves it nor gives it twice (review F1).
 */
function ownPayees(
  payees: readonly { readonly id: string; readonly name: string }[],
  stored: ReadonlyMap<string, { readonly kind: PayeeKind }>,
): ReadonlyMap<string, PayeeKind> {
  const names: readonly (readonly [string, PayeeKind])[] = [
    ["Starting Balance", "startingBalance"],
    ["Reconciliation Balance Adjustment", "reconciliationAdjustment"],
  ];
  const roles = new Map<string, PayeeKind>();
  for (const [name, kind] of names) {
    const held = [...stored].find(([, p]) => p.kind === kind)?.[0];
    if (held !== undefined) {
      roles.set(held, kind);
      continue;
    }
    const first = payees
      .filter((p) => p.name === name)
      .map((p) => p.id)
      .sort()[0];
    if (first !== undefined) roles.set(first, kind);
  }
  return roles;
}

/** What a run compares YNAB with: the stored plan, or nothing on a first migration. */
function knownOf(stored: PlanState | null) {
  const byId = <T extends { id: string }>(rows: readonly T[] | undefined) =>
    new Map((rows ?? []).map((r) => [r.id, r]));
  return {
    groups: byId(stored?.categoryGroups),
    categories: byId(stored?.categories),
    accounts: byId(stored?.accounts),
    payees: byId(stored?.payees),
    transactions: byId(stored?.transactions),
    parts: stored?.subtransactions ?? [],
    assigned: new Map(
      (stored?.assignments ?? []).map((a) => [`${a.categoryId}/${a.month}`, Number(a.amount)]),
    ),
    movements: new Set((stored?.moneyMovements ?? []).map((m) => m.id)),
    movementGroups: new Set((stored?.moneyMovementGroups ?? []).map((g) => g.id)),
    notes: new Map((stored?.monthNotes ?? []).map((n) => [String(n.month), n.note])),
    targets: new Map((stored?.targets ?? []).map((t) => [t.categoryId, t])),
    snoozes: new Set((stored?.targetSnoozes ?? []).map((n) => `${n.categoryId}/${n.month}`)),
    schedules: byId(stored?.scheduledTransactions),
    scheduleParts: stored?.scheduledSubtransactions ?? [],
    partners: new Set((stored?.matchedPartners ?? []).map((p) => p.id)),
    blocked: new Set((stored?.blockedImportIds ?? []).map((b) => `${b.accountId} ${b.importId}`)),
    rules: byId(stored?.payeeRenameRules),
  };
}
type Known = ReturnType<typeof knownOf>;

/**
 * Maps a YNAB read to the Actions that bring the stored plan to it (FR-022, FR-023), keeping
 * YNAB's ids. With nothing stored it creates the plan; otherwise it maps only what differs,
 * whether YNAB sent the whole plan or a delta. Creations and edits come first and deletions
 * last, transactions before the categories, groups, payees and accounts they refer to.
 * Recording the run closes it.
 */
export function planToSteps(
  read: YnabRead,
  options: MigrationOptions,
  stored: PlanState | null = null,
): MigrationStep[] {
  const { plan, line, moves } = planAsHeld(read.plan, stored);
  const known = knownOf(stored);
  const start = stored === null ? [createPlanStep(plan, options)] : [];
  const groups = plan.category_groups ?? [];
  const categories = plan.categories ?? [];
  // YNAB's `internal` flag on a group does not mark its own groups: a real plan had it on the
  // payment group and on a group the user made (observed 2026-12-12). YNAB's groups are found
  // instead by what they hold: the internal categories, and the payment group's name.
  const paymentGroupId =
    stored?.categoryGroups.find((g) => g.kind === "creditCardPayments")?.id ??
    live(groups).find((g) => g.name === ynabNames.paymentGroup)?.id;
  const internalGroupIds = new Set(
    categories.filter((c) => c.internal).map((c) => c.category_group_id),
  );
  const hiddenGroupIds = new Set(
    groups.filter((g) => g.internal && g.name === ynabNames.hiddenGroup).map((g) => g.id),
  );
  const filedHidden = live(categories).find((c) => hiddenGroupIds.has(c.category_group_id));
  if (filedHidden !== undefined)
    throw new MigrationRefused(
      `the category "${filedHidden.name}" sits in YNAB's Hidden Categories group, which the API has not been seen to use`,
    );
  const userGroups = groups.filter(
    (g) => g.id !== paymentGroupId && !internalGroupIds.has(g.id) && !hiddenGroupIds.has(g.id),
  );
  const userCategories = categories.filter(
    (c) => !c.internal && c.category_group_id !== paymentGroupId,
  );
  const accounts = plan.accounts ?? [];
  const payees = (plan.payees ?? []).filter((p) => p.transfer_account_id == null);
  const payeeKinds = ownPayees(live(payees), known.payees);
  const schedules = scheduleStepsOf(
    plan.scheduled_transactions ?? [],
    plan.scheduled_subtransactions ?? [],
    known,
  );
  const transactions = transactionSteps(
    plan.transactions ?? [],
    plan.subtransactions ?? [],
    known,
    options.now,
    // A delta carries only the accounts that changed; the stored plan knows the rest.
    new Map([
      ...[...known.payees.values()].flatMap((p) =>
        p.transferAccountId == null ? [] : [[p.transferAccountId, p.id] as const],
      ),
      ...accounts.map((a) => [a.id, a.transfer_payee_id ?? null] as const),
    ]),
  );

  return [
    ...start,
    ...categoryTreeSteps(userGroups, userCategories, known),
    ...interestCategorySteps(categories, known),
    ...live(accounts)
      .filter((a) => !known.accounts.has(a.id))
      .map((a) =>
        step(
          createAccount,
          accountInput(a, paymentCategoryOf(a, live(categories), paymentGroupId)),
        ),
      ),
    // createAccount makes a card's payment category visible and unnoted; YNAB may have it
    // hidden (both closed cards' were, observed 2026-12-12) or noted (YR-34, lab session 8).
    // A stored card keeps its stored link: a delta carries only what changed, the card, its
    // payment category, or both.
    ...[
      ...new Set([
        ...live(accounts).flatMap((a) => {
          const id =
            [...known.categories.values()].find(
              (c) => c.kind === "creditCardPayment" && c.linkedAccountId === a.id,
            )?.id ?? paymentCategoryOf(a, live(categories), paymentGroupId)?.categoryId;
          return id === undefined ? [] : [id];
        }),
        ...categories
          .filter((c) => known.categories.get(c.id)?.kind === "creditCardPayment")
          .map((c) => c.id),
      ]),
    ].flatMap((paymentId) => {
      const ynab = categories.find((c) => c.id === paymentId);
      if (ynab === undefined) return [];
      const prior = known.categories.get(paymentId) ?? { hidden: false, note: null };
      const patch = changed({ hidden: ynab.hidden, note: textOf(ynab.note) }, prior);
      return patch === null ? [] : [step(updateCategory, { categoryId: paymentId, ...patch })];
    }),
    ...targetSteps(
      live(categories).filter((c) => !c.internal),
      live(plan.months),
      known,
    ),
    ...live(payees)
      .map((p) => ({ p, kind: payeeKinds.get(p.id) ?? "standard" }))
      .filter(({ p, kind }) => {
        const k = known.payees.get(p.id);
        return k?.name !== p.name || k.hidden !== p.hidden || k.kind !== kind;
      })
      .map(({ p, kind }) =>
        step(upsertPayee, { payeeId: p.id, name: p.name, hidden: p.hidden, kind }),
      ),
    ...transactions.writes,
    ...importSteps(
      plan.id,
      plan.transactions ?? [],
      read.transactionHistory.map((t) => line(withUuidIds(t))),
      known,
      {
        accounts: new Set([...known.accounts.keys(), ...live(accounts).map((a) => a.id)]),
        payees: new Map([
          // A transfer payee follows its account: a correction to one makes no rule (correctionRule).
          ...[...known.payees.values()]
            .filter((p) => p.transferAccountId === null)
            .map((p) => [p.id, p.kind] as const),
          ...live(payees).map((p) => [p.id, payeeKinds.get(p.id) ?? "standard"] as const),
        ]),
        // Transfer payees included: the plan holds them through their accounts.
        names: new Map([
          ...[...known.payees.values()].map((p) => [p.id, p.name] as const),
          ...live(plan.payees ?? []).map((p) => [p.id, p.name] as const),
        ]),
      },
      options.now,
    ),
    ...schedules.writes,
    ...assignSteps(plan, known, options.now),
    ...lastMonthSteps(plan, stored),
    ...read.moneyMovementGroups
      .filter((g) => !known.movementGroups.has(g.id))
      .map((g) =>
        step(recordMoneyMovementGroup, {
          groupId: g.id,
          month: yearMonth(g.month.slice(0, 7)),
          ...given("note", g.note),
          createdAt: g.group_created_at,
          ...given("performedBy", g.performed_by_user_id),
        }),
      ),
    ...moves(read.moneyMovements)
      .filter((m) => !known.movements.has(m.id))
      .map((m) =>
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
    ...live(plan.months).flatMap((m) => {
      const month = yearMonth(m.month.slice(0, 7));
      // An empty note removes the month's note (setMonthNote).
      const note = textOf(m.note) ?? "";
      return note === (known.notes.get(month) ?? "") ? [] : [step(setMonthNote, { month, note })];
    }),
    ...live(accounts).flatMap((a) => accountStateSteps(a, known)),
    ...settingsSteps(plan, stored),
    ...transactions.deletes,
    ...schedules.deletes,
    ...userCategories
      .filter((c) => c.deleted && known.categories.get(c.id)?.deleted === false)
      .map((c) =>
        step(deleteCategory, { categoryId: c.id, movementIds: [], movedAt: options.now }),
      ),
    ...userGroups
      .filter((g) => g.deleted && known.groups.get(g.id)?.deleted === false)
      .map((g) => step(deleteCategoryGroup, { groupId: g.id })),
    ...payees
      .filter((p) => p.deleted && known.payees.has(p.id))
      .map((p) => step(deletePayee, { payeeId: p.id })),
    ...accounts
      .filter((a) => a.deleted && known.accounts.has(a.id))
      .map((a) => step(deleteAccount, { accountId: a.id })),
    step(recordMigrationRun, {
      ynabPlanId: plan.id,
      serverKnowledge: read.serverKnowledge,
      ranAt: options.now,
    }),
  ];
}

function createPlanStep(plan: PlanDetail, options: MigrationOptions): MigrationStep {
  const categories = live(plan.categories);
  const internal = (name: string) =>
    one(
      categories.filter((c) => c.internal && c.name === name),
      `internal category "${name}"`,
    );
  const readyToAssign = internal(ynabNames.readyToAssign);
  const uncategorized = internal(ynabNames.uncategorized);
  const format = plan.currency_format;
  if (format == null) throw new MigrationRefused("the YNAB plan has no currency format");
  return stepOnNoState(createPlan, {
    planId: plan.id,
    ownerId: options.ownerId,
    name: plan.name,
    currency: format.iso_code,
    currencyDecimals: format.decimal_digits,
    currencyFormat: currencyFormatOf(format),
    dateFormat: plan.date_format?.format ?? "YYYY-MM-DD",
    timeZone: options.timeZone,
    firstMonth: yearMonth((plan.first_month ?? "").slice(0, 7)),
    internalGroupId: readyToAssign.category_group_id,
    readyToAssignCategoryId: readyToAssign.id,
    uncategorizedCategoryId: uncategorized.id,
  });
}

const currencyFormatOf = (format: CurrencyFormat) => ({
  isoCode: format.iso_code,
  decimalSeparator: format.decimal_separator,
  groupSeparator: format.group_separator,
  currencySymbol: format.currency_symbol,
  symbolFirst: format.symbol_first,
  displaySymbol: format.display_symbol,
});

/**
 * User groups, each followed by its categories, then categories whose group YNAB did not send.
 * A new row goes after the stored ones of its group: the API does not expose YNAB's order.
 */
function categoryTreeSteps(
  groups: readonly CategoryGroup[],
  categories: readonly CategoryBase[],
  known: Known,
): MigrationStep[] {
  const after = (orders: number[]) => 1 + Math.max(-1, ...orders);
  let groupOrder = after(
    [...known.groups.values()].filter((g) => g.kind === "standard").map((g) => g.sortOrder),
  );
  const categoryOrder = new Map<string, number>();
  const orderIn = (groupId: string) => {
    const next =
      categoryOrder.get(groupId) ??
      after(
        [...known.categories.values()].filter((c) => c.groupId === groupId).map((c) => c.sortOrder),
      );
    categoryOrder.set(groupId, next + 1);
    return next;
  };
  const categorySteps = (rows: readonly CategoryBase[]) =>
    live(rows).flatMap((c) => {
      const k = known.categories.get(c.id);
      if (k === undefined) {
        return [
          step(createCategory, {
            categoryId: c.id,
            groupId: c.category_group_id,
            name: c.name,
            hidden: c.hidden,
            sortOrder: orderIn(c.category_group_id),
            ...given("note", c.note),
          }),
        ];
      }
      const next = {
        groupId: c.category_group_id,
        name: c.name,
        hidden: c.hidden,
        note: textOf(c.note),
      };
      const patch = changed(next, k);
      return patch === null ? [] : [step(updateCategory, { categoryId: c.id, ...patch })];
    });
  const listed = new Set(groups.map((g) => g.id));
  return [
    ...live(groups).flatMap((g) => {
      const k = known.groups.get(g.id);
      const patch = k === undefined ? null : changed({ name: g.name, hidden: g.hidden }, k);
      const own =
        k === undefined
          ? [
              step(createCategoryGroup, {
                groupId: g.id,
                name: g.name,
                hidden: g.hidden,
                sortOrder: groupOrder++,
              }),
            ]
          : patch === null
            ? []
            : [step(updateCategoryGroup, { groupId: g.id, ...patch })];
      return [...own, ...categorySteps(categories.filter((c) => c.category_group_id === g.id))];
    }),
    ...categorySteps(categories.filter((c) => !listed.has(c.category_group_id))),
  ];
}

/**
 * YNAB's assigned amounts per category and month, where they differ from what is stored; 0 is
 * no row (data-model Assignment.amount). A migration's assign writes no history, but its input
 * still names a history id: it is derived from plan, category and month, so every run maps the
 * same input.
 */
function assignSteps(plan: PlanDetail, known: Known, now: string): MigrationStep[] {
  return live(plan.months).flatMap((m) => {
    const month = yearMonth(m.month.slice(0, 7));
    return m.categories
      .filter((c) => c.budgeted !== (known.assigned.get(`${c.id}/${month}`) ?? 0))
      .map((c) =>
        step(assign, {
          categoryId: c.id,
          month,
          amount: c.budgeted,
          movementId: derivedId(`${plan.id}/assign/${c.id}/${m.month}`),
          movedAt: now,
        }),
      );
  });
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * YNAB ids a transaction entered from a scheduled one "<scheduled transaction id>_<date>"
 * (196 of 1,626 in a real plan, observed 2026-12-12), which is not a UUID. Such a transaction
 * keeps an id derived from YNAB's, so every run, pair and split part names it the same way.
 */
function withUuidTransactionIds(plan: PlanDetail): PlanDetail {
  return {
    ...plan,
    ...(plan.transactions == null
      ? {}
      : {
          transactions: plan.transactions.map((t) => withUuidIds(t)),
        }),
    ...(plan.subtransactions == null
      ? {}
      : {
          subtransactions: plan.subtransactions.map((p) => ({
            ...p,
            transaction_id: own(p.transaction_id),
            transfer_transaction_id: pair(p.transfer_transaction_id),
          })),
        }),
  };
}

const own = (ynabId: string) =>
  uuidPattern.test(ynabId) ? ynabId : derivedId(`ynab-transaction:${ynabId}`);
const pair = (ynabId: string | null | undefined) => (ynabId == null ? null : own(ynabId));

/**
 * YNAB's plan as this app holds it: transaction ids that are UUIDs, undone matches undone and one
 * Credit Card Interest category, with `line` and `moves` for the rows read apart from the plan.
 */
export const planAsHeld = (plan: PlanDetail, stored: PlanFacts | null) =>
  withOneInterestCategory(withoutUndoneMatches(withUuidTransactionIds(plan)), stored);

/**
 * A match whose import is live beside it was undone: YNAB's API goes on listing the match and its
 * import id on the entered row, the web app does not (Lab L-126, register YR-77). None of the 34
 * matches of a real plan has a live partner (2026-12-22).
 */
function withoutUndoneMatches(plan: PlanDetail): PlanDetail {
  if (plan.transactions == null) return plan;
  const present = new Set(live(plan.transactions).map((t) => t.id));
  return {
    ...plan,
    transactions: plan.transactions.map((t) =>
      t.matched_transaction_id != null && present.has(t.matched_transaction_id)
        ? {
            ...t,
            import_id: null,
            import_payee_name: null,
            import_payee_name_original: null,
            matched_transaction_id: null,
          }
        : t,
    ),
  };
}

/** A transaction under the ids the plan keeps: its own, its pair's and its match's. */
export const withUuidIds = <T extends TransactionSummaryBase>(t: T): T => ({
  ...t,
  id: own(t.id),
  transfer_transaction_id: pair(t.transfer_transaction_id),
  matched_transaction_id: pair(t.matched_transaction_id),
});

/** A UUID (version 8, RFC 9562) derived from a name: the same name always gives the same id. */
function derivedId(name: string): string {
  const hex = createHash("sha256").update(name).digest("hex").slice(0, 32).split("");
  hex[12] = "8";
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * What createAccount does not carry: closing, the last reconciliation and, for a stored
 * account, its name, type, note and loan details. Only a loan's type changes (YR-90). YNAB never clears a reconciliation time, so a
 * missing one keeps the stored time; two spellings of one instant are the same time.
 */
function accountStateSteps(a: Account, known: Known): MigrationStep[] {
  const loanDetails = loanDetailsOf(a);
  const note = textOf(a.note);
  const prior = known.accounts.get(a.id) ?? {
    name: a.name,
    type: a.type,
    closed: false,
    note,
    lastReconciledAt: null,
    loanDetails,
  };
  const reconciled = a.last_reconciled_at ?? null;
  const sameInstant =
    reconciled === null ||
    (prior.lastReconciledAt !== null &&
      Date.parse(prior.lastReconciledAt) === Date.parse(reconciled));
  const reconciledAt = sameInstant ? prior.lastReconciledAt : reconciled;
  const next = {
    name: a.name,
    type: a.type,
    closed: a.closed,
    note,
    loanDetails,
    ...(reconciledAt === null ? {} : { lastReconciledAt: reconciledAt }),
  };

  const patch = changed(next, prior);
  return patch === null ? [] : [step(updateAccount, { accountId: a.id, ...patch })];
}

/**
 * YNAB's `last_month`: the furthest month assigned in, kept once its assignment is cleared
 * (register YR-36). It only moves forward; the assignments above may already have reached it.
 */
function lastMonthSteps(plan: PlanDetail, stored: PlanState | null): MigrationStep[] {
  if (plan.last_month == null) return [];
  const month = yearMonth(plan.last_month.slice(0, 7));
  const prior = stored?.plan.lastMonth ?? yearMonth((plan.first_month ?? "").slice(0, 7));
  return month > prior ? [step(openMonth, { month })] : [];
}

/**
 * Display settings and flag names, where they differ from the stored plan. A first migration
 * sets the formats when it creates the plan. Flag names live on each YNAB transaction; here
 * they are the plan's, one per colour (YR-28), and a delta only adds or renames them.
 */
function settingsSteps(plan: PlanDetail, stored: PlanState | null): MigrationStep[] {
  const names = flagNamesOf(live(plan.transactions));
  const prior: Partial<Record<string, string>> = stored?.plan.flagNames ?? {};
  const flagNames = Object.fromEntries([...names].filter(([color, name]) => prior[color] !== name));
  const input: Record<string, unknown> = {};
  if (stored !== null && plan.currency_format != null) {
    const format = plan.currency_format;
    if (
      format.iso_code !== stored.plan.currency ||
      format.decimal_digits !== stored.plan.currencyDecimals
    ) {
      // Amounts are counted in the plan's currency unit (FR-002): a new one is a new plan.
      throw new MigrationRefused("the YNAB plan's currency changed since it was migrated");
    }
    if (!same(currencyFormatOf(format), stored.plan.currencyFormat))
      input["currencyFormat"] = currencyFormatOf(format);
  }
  const dateFormat = plan.date_format?.format;
  if (stored !== null && dateFormat !== undefined && dateFormat !== stored.plan.dateFormat)
    input["dateFormat"] = dateFormat;
  if (Object.keys(flagNames).length > 0) input["flagNames"] = flagNames;
  return Object.keys(input).length === 0 ? [] : [step(updatePlanSettings, input)];
}

/** YNAB's "" and null both mean no flag. */
const flagOf = <C extends string>(color: C | "" | null | undefined): C | null =>
  color === "" || color == null ? null : color;

/** YNAB's "" and null both mean no text. */
const textOf = (text: string | null | undefined): string | null =>
  text == null || text === "" ? null : text;

/** Present only when set: YNAB sends null and "" for "none". */
const given = <K extends string, V>(key: K, value: V | null | undefined) =>
  (value == null || value === "" ? {} : { [key]: value }) as Partial<Record<K, V>>;

/**
 * A known entry whose account, sign or other account YNAB changed: the edits on which the
 * Action writes a debt type afresh, on a transfer side or an ordinary loan entry (YR-38, lab
 * L-55 and session 8), so the edit gives YNAB's, which wins. A transfer ending alone is no
 * move, as in the Action; YNAB names no other account on a split part's pair, so only one it
 * names counts.
 */
const sideMoves = (
  t: TransactionSummaryBase,
  k: { accountId: string; amount: number; transferAccountId: string | null },
): boolean =>
  t.account_id !== k.accountId ||
  t.amount < 0 !== k.amount < 0 ||
  (t.transfer_account_id != null && t.transfer_account_id !== k.transferAccountId);

/** JSON values compared by content, whatever their key order. */
function canonical(value: unknown): string {
  // An absent field is undefined, which JSON.stringify returns as undefined, not a string.
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** The fields of `next` whose value differs from `prior`'s, or null when none does. */
function changed<T extends Record<string, unknown>>(
  next: T,
  prior: Readonly<Record<string, unknown>>,
): Partial<T> | null {
  const entries = Object.entries(next).filter(([key, value]) => !same(value, prior[key]));
  return entries.length === 0 ? null : (Object.fromEntries(entries) as Partial<T>);
}

/**
 * Transactions in YNAB's order. A transfer is recorded once, from the first side met, carrying
 * its budget side's category; that Action creates the other side, whose own fields then follow
 * as an update, after every record. A split part's transfer creates its pair the same way. A
 * stored transaction gets only the fields that differ. A deleted one is deleted with what it
 * owns, so the other side of a deleted transfer, and a split part's pair, need no step of their
 * own: YNAB deletes a part's pair only by changing or deleting its split.
 */
/**
 * YNAB stores memo and flag per side (YR-32, YR-33): its API edits a flag on one side (lab L-53)
 * and a real plan held pairs that differ. Every edit the migration makes writes them on its row
 * only, also one that changes other fields: the pair row an edit rebuilds would otherwise take
 * this side's memo and flag (whole-branch review of T051, F1).
 */
const sideOnly = { sideOnly: true } as const;

function transactionSteps(
  transactions: readonly TransactionSummaryBase[],
  allParts: readonly SubTransactionBase[],
  known: Known,
  now: string,
  transferPayees: ReadonlyMap<string, string | null>,
): { writes: MigrationStep[]; deletes: MigrationStep[] } {
  /**
   * YNAB gives a transfer, and a split's transfer part, the other account's transfer payee
   * (every one of 269 in a real plan, 2026-12-12); the plan derives it from the account, so it
   * is not carried. Any other payee on a transfer has not been seen and refuses the run.
   */
  const payeeOf = (leg: {
    readonly id: string;
    readonly payee_id?: string | null;
    readonly transfer_account_id?: string | null;
  }): string | null => {
    const payee = leg.payee_id ?? null;
    if (leg.transfer_account_id == null || payee === null) return payee;
    if (payee === transferPayees.get(leg.transfer_account_id)) return null;
    throw new MigrationRefused(
      `the YNAB transfer ${leg.id} has a payee other than its account's transfer payee`,
    );
  };
  const current = live(transactions);
  const parts = live(allParts);
  const byId = new Map(current.map((t) => [t.id, t]));
  const partsOf = (t: TransactionSummaryBase) => parts.filter((p) => p.transaction_id === t.id);
  // A split part's other side changes only through its split, so it takes only its own state:
  // the split may be in this read, or only in the stored plan when a delta brings the side alone.
  const created = new Set([
    ...parts.flatMap((p) => p.transfer_transaction_id ?? []),
    ...known.parts.flatMap((p) => p.transferTransactionId ?? []),
  ]);
  const records: MigrationStep[] = [];
  const edits: MigrationStep[] = [];
  // updateTransaction removes a transfer's old other side when the transfer becomes ordinary
  // or moves to another account; YNAB's delta also sends that side deleted.
  const gone = new Set<string>();
  // Stored transactions first: an edited transfer then claims its new other side, whatever
  // the order YNAB sent them in (it is not documented).
  const storedFirst = [
    ...current.filter((t) => known.transactions.has(t.id)),
    ...current.filter((t) => !known.transactions.has(t.id)),
  ];
  for (const t of storedFirst) {
    if (created.has(t.id)) continue;
    const pair =
      t.transfer_transaction_id == null ? undefined : byId.get(t.transfer_transaction_id);
    if (pair !== undefined) created.add(pair.id);
    const k = known.transactions.get(t.id);
    const storedPair =
      k?.transferTransactionId == null
        ? undefined
        : known.transactions.get(k.transferTransactionId);
    const split = partsOf(t);
    // A transfer carries its budget side's category, whichever side YNAB sent.
    const category =
      split.length > 0
        ? null
        : (t.category_id ?? pair?.category_id ?? storedPair?.categoryId ?? null);
    const subtransactions = split.map((p) => ({
      subtransactionId: p.id,
      amount: p.amount,
      ...given("categoryId", p.category_id),
      ...given("payeeId", payeeOf(p)),
      ...given("memo", p.memo),
      ...given("transferAccountId", p.transfer_account_id),
      ...given("transferTransactionId", p.transfer_transaction_id),
    }));
    if (k === undefined) {
      records.push(
        step(recordTransaction, {
          transactionId: t.id,
          accountId: t.account_id,
          date: isoDate(t.date),
          amount: t.amount,
          ...given("payeeId", payeeOf(t)),
          // YNAB's category, none included: an absent one would take the payee's default (R6).
          categoryId: category,
          ...given("transferAccountId", t.transfer_account_id),
          ...given("transferTransactionId", t.transfer_transaction_id),
          ...given("memo", t.memo),
          cleared: t.cleared,
          approved: t.approved,
          ...given("flagColor", flagOf(t.flag_color)),
          // YNAB's, none included: a transfer side otherwise takes the Action's (YR-38).
          debtTransactionType: t.debt_transaction_type ?? null,
          ...(split.length === 0 ? {} : { subtransactions }),
        }),
      );
      continue;
    }
    const prior = {
      ...k,
      categoryId:
        k.transferAccountId === null
          ? k.categoryId
          : (k.categoryId ?? storedPair?.categoryId ?? null),
    };
    const patch: Record<string, unknown> =
      changed(
        {
          date: t.date,
          amount: t.amount,
          // A transfer's payee follows its other account: the Action sets it.
          ...(t.transfer_account_id == null ? { payeeId: t.payee_id ?? null } : {}),
          categoryId: category,
          transferAccountId: t.transfer_account_id ?? null,
          transferTransactionId: t.transfer_transaction_id ?? null,
          memo: textOf(t.memo),
          cleared: t.cleared,
          approved: t.approved,
          flagColor: flagOf(t.flag_color),
          debtTransactionType: t.debt_transaction_type ?? null,
        },
        prior,
      ) ?? {};
    const partView = (p: {
      id: string;
      amount: number;
      categoryId: string | null;
      payeeId: string | null;
      memo: string | null;
      transferAccountId: string | null;
    }) => [
      p.id,
      p.amount,
      p.categoryId,
      p.transferAccountId === null ? p.payeeId : null,
      p.memo,
      p.transferAccountId,
    ];
    const byPartId = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]));
    const nextParts = split
      .map((p) =>
        partView({
          id: p.id,
          amount: p.amount,
          categoryId: p.category_id ?? null,
          payeeId: p.payee_id ?? null,
          memo: textOf(p.memo),
          transferAccountId: p.transfer_account_id ?? null,
        }),
      )
      .sort(byPartId);
    const priorParts = known.parts
      .filter((p) => p.transactionId === t.id)
      .map((p) => partView({ ...p, amount: Number(p.amount) }))
      .sort(byPartId);
    // An empty list makes a split whole again (updateTransaction).
    if (!same(nextParts, priorParts)) patch["subtransactions"] = subtransactions;
    if (sideMoves(t, k)) patch["debtTransactionType"] = t.debt_transaction_type ?? null;
    if ("transferTransactionId" in patch && k.transferTransactionId !== null)
      gone.add(k.transferTransactionId);
    if (Object.keys(patch).length > 0)
      edits.push(step(updateTransaction, { transactionId: t.id, ...patch, ...sideOnly }));
  }
  const ownEdits = current
    .filter((t) => created.has(t.id))
    .flatMap((t) => {
      const own = {
        memo: textOf(t.memo),
        cleared: t.cleared,
        approved: t.approved,
        flagColor: flagOf(t.flag_color),
        debtTransactionType: t.debt_transaction_type ?? null,
      };
      const k = known.transactions.get(t.id);
      if (k === undefined) {
        const fields = {
          // An empty memo too: recordTransaction gave this side the other side's (F2).
          memo: own.memo,
          cleared: t.cleared,
          approved: t.approved,
          flagColor: own.flagColor,
          debtTransactionType: own.debtTransactionType,
        };
        return [step(updateTransaction, { transactionId: t.id, ...fields, ...sideOnly })];
      }
      const patch = sideMoves(t, k)
        ? { ...changed(own, k), debtTransactionType: own.debtTransactionType }
        : changed(own, k);
      return patch === null
        ? []
        : [step(updateTransaction, { transactionId: t.id, ...patch, ...sideOnly })];
    });
  const partPairs = new Set(known.parts.flatMap((p) => p.transferTransactionId ?? []));
  const deletes: MigrationStep[] = [];
  // A matched import folds into its match (recordMatchedPartner) and keeps its id unblocked.
  const folded = foldedImports(transactions);
  for (const t of transactions) {
    const k = known.transactions.get(t.id);
    if (!t.deleted || k === undefined || gone.has(t.id) || partPairs.has(t.id) || folded.has(t.id))
      continue;
    // A deleted import never imports again: its id is blocked at the run's time (R3).
    deletes.push(step(deleteTransaction, { transactionId: t.id, blockedAt: now }));
    if (k.transferTransactionId !== null) gone.add(k.transferTransactionId);
  }
  return { writes: [...records, ...edits, ...ownEdits], deletes };
}

/**
 * YNAB's Credit Card Interest category, which it makes in its own group the first time a card
 * transaction uses it (Lab L-110): the one internal category besides its two fixed ones.
 */
function interestCategorySteps(categories: readonly Category[], known: Known): MigrationStep[] {
  const interest = interestCategoriesOf(categories);
  if (interest.length > 1)
    throw new MigrationRefused(
      `YNAB holds ${String(interest.length)} internal categories besides its fixed two; one, Credit Card Interest, has been seen`,
    );
  return interest
    .filter((c) => !known.categories.has(c.id))
    .map((c) => step(recordInterestCategory, { categoryId: c.id, name: c.name, hidden: c.hidden }));
}

/** YNAB's internal categories besides its fixed two: Credit Card Interest, as far as seen. */
export function interestCategoriesOf(categories: readonly Category[]): Category[] {
  const fixed: readonly string[] = [ynabNames.readyToAssign, ynabNames.uncategorized];
  return live(categories).filter((c) => c.internal && !fixed.includes(c.name));
}

interface Lined {
  readonly category_id?: string | null;
}

/**
 * A YNAB plan with one Credit Card Interest category, as this app holds it: a Fresh Start left
 * the Lab plan two (seen 2026-12-22, register YR-97). The category the stored plan
 * holds stays, else the first by id, as with YNAB's own payees; every line and every month's
 * figures of the others join it. `line` does the same for a row read apart from the plan, and
 * `moves` for its money moves, without those between the categories joined.
 */
function withOneInterestCategory(
  plan: PlanDetail,
  stored: PlanFacts | null,
): {
  readonly plan: PlanDetail;
  readonly line: <T extends Lined>(row: T) => T;
  readonly moves: (rows: readonly MoneyMovement[]) => readonly MoneyMovement[];
} {
  const ids = interestCategoriesOf(plan.categories ?? [])
    .filter((c) => c.name === ynabNames.interest)
    .map((c) => c.id)
    .sort();
  const held = stored?.categories.find((c) => c.kind === "creditCardInterest")?.id;
  const kept = ids.find((id) => id === held) ?? ids[0];
  const others = new Set(ids.filter((id) => id !== kept));
  if (kept === undefined || others.size === 0)
    return { plan, line: (row) => row, moves: (rows) => rows };
  const joined = (id: string) => (others.has(id) ? kept : id);
  const line = <T extends Lined>(row: T): T =>
    row.category_id == null ? row : { ...row, category_id: joined(row.category_id) };
  const moves = (rows: readonly MoneyMovement[]) =>
    rows
      .map((m) => ({
        ...m,
        from_category_id: m.from_category_id == null ? null : joined(m.from_category_id),
        to_category_id: m.to_category_id == null ? null : joined(m.to_category_id),
      }))
      .filter((m) => m.from_category_id === null || m.from_category_id !== m.to_category_id);
  const lines = (
    key:
      "transactions" | "subtransactions" | "scheduled_transactions" | "scheduled_subtransactions",
  ) => {
    const rows: readonly Lined[] | undefined = plan[key];
    return rows === undefined ? {} : { [key]: rows.map(line) };
  };
  return {
    line,
    moves,
    plan: {
      ...plan,
      categories: (plan.categories ?? []).filter((c) => !others.has(c.id)),
      ...lines("transactions"),
      ...lines("subtransactions"),
      ...lines("scheduled_transactions"),
      ...lines("scheduled_subtransactions"),
      ...(plan.months === undefined
        ? {}
        : {
            months: plan.months.map((m) => {
              const extra = m.categories.filter((c) => others.has(c.id) && !c.deleted);
              const total = (of: "budgeted" | "activity" | "balance", own: number) =>
                extra.reduce((sum, c) => sum + c[of], own);
              return {
                ...m,
                categories: m.categories
                  .filter((c) => !others.has(c.id))
                  .map((c) =>
                    c.id === kept
                      ? {
                          ...c,
                          budgeted: total("budgeted", c.budgeted),
                          activity: total("activity", c.activity),
                          balance: total("balance", c.balance),
                        }
                      : c,
                  ),
              };
            }),
          }),
    },
  };
}

interface Holders {
  /** The accounts the plan holds once its creations are applied. */
  readonly accounts: ReadonlySet<string>;
  readonly payees: ReadonlyMap<string, string>;
  readonly names: ReadonlyMap<string, string>;
}

/**
 * The imports a member matched in YNAB since the last run: a row the delta holds live names one
 * as its match, and the delta holds that one deleted or not at all (YNAB's whole read leaves a
 * partner out, YR-86). The plan's live copy folds into the match instead of being deleted.
 */
function foldedImports(transactions: readonly TransactionSummaryBase[]): ReadonlySet<string> {
  const live = new Set(transactions.filter((t) => !t.deleted).map((t) => t.id));
  return new Set(
    transactions.flatMap((t) =>
      t.deleted || t.matched_transaction_id == null || live.has(t.matched_transaction_id)
        ? []
        : [t.matched_transaction_id],
    ),
  );
}

/**
 * What YNAB holds of its imports (research R13, YR-86): each transaction's import fields; each
 * match's partner, which only the transaction history returns; the import ids of deleted imports,
 * which never import again; and the IS rules the corrected imports imply.
 */
function importSteps(
  planId: string,
  transactions: readonly TransactionSummaryBase[],
  history: readonly TransactionSummaryBase[],
  known: Known,
  holders: Holders,
  now: string,
): MigrationStep[] {
  const fieldsOf = (t: TransactionSummaryBase) => ({
    importId: t.import_id ?? null,
    importPayeeName: textOf(t.import_payee_name),
    importPayeeNameOriginal: textOf(t.import_payee_name_original),
    matchedTransactionId: t.matched_transaction_id ?? null,
  });
  // The plan's live transactions once this run is applied: a delta carries only what changed.
  const liveRows = new Map<
    string,
    { accountId: string; date: string; payeeId: string | null } & ReturnType<typeof fieldsOf>
  >();
  for (const k of known.transactions.values())
    liveRows.set(k.id, {
      accountId: k.accountId,
      date: String(k.date),
      payeeId: k.payeeId,
      importId: k.importId,
      importPayeeName: k.importPayeeName,
      importPayeeNameOriginal: k.importPayeeNameOriginal,
      matchedTransactionId: k.matchedTransactionId,
    });
  const fieldWrites: MigrationStep[] = [];
  // An import matched in YNAB since the last run is no longer live: its match holds it. Its own
  // fields are cleared first, as the store keeps one import id per account at every step; its
  // partner, recorded below, keeps them.
  // Only an import history returns as the partner folds: without one the run is refused
  // (import.duplicate) rather than count the import twice.
  const returned = new Set(
    history.flatMap((h) => (h.matched_transaction_id == null ? [] : [h.id])),
  );
  for (const folded of foldedImports(transactions)) {
    if (!returned.has(folded)) continue;
    const k = known.transactions.get(folded);
    if (k !== undefined && changed(notImported, k) !== null)
      fieldWrites.push(step(recordImportFields, { transactionId: folded, ...notImported }));
    liveRows.delete(folded);
  }
  for (const t of transactions) {
    if (t.deleted) {
      liveRows.delete(t.id);
      continue;
    }
    const fields = fieldsOf(t);
    liveRows.set(t.id, {
      accountId: t.account_id,
      date: t.date,
      payeeId: t.payee_id ?? null,
      ...fields,
    });
    const k = known.transactions.get(t.id);
    const prior = k ?? notImported;
    if (changed(fields, prior) !== null)
      fieldWrites.push(step(recordImportFields, { transactionId: t.id, ...fields }));
  }

  const partners = history
    .filter((h) => {
      const liveId = h.matched_transaction_id;
      return (
        liveId != null &&
        !liveRows.has(h.id) &&
        liveRows.get(liveId)?.matchedTransactionId === h.id &&
        !known.partners.has(h.id)
      );
    })
    .map((h) =>
      step(recordMatchedPartner, {
        partnerId: h.id,
        transactionId: h.matched_transaction_id ?? "",
        fields: {
          date: isoDate(h.date),
          amount: money(h.amount),
          // A payee YNAB no longer lists, even deleted (6 of 38 partners, observed 2026-12-21),
          // is none: an unmatch re-creates the import, which keeps its imported name (YR-86).
          payeeId: h.payee_id != null && holders.names.has(h.payee_id) ? h.payee_id : null,
          categoryId: h.category_id ?? null,
          memo: textOf(h.memo),
          cleared: h.cleared,
          approved: h.approved,
          flagColor: flagOf(h.flag_color),
          importId: h.import_id ?? null,
          importPayeeName: textOf(h.import_payee_name),
          importPayeeNameOriginal: textOf(h.import_payee_name_original),
        },
      }),
    );

  // A deleted row the plan holds live is deleted by this run, which blocks its id itself. A
  // match's partner is not blocked: its match keeps the id, even when its live row does not show
  // it (an API match, YR-77).
  const held = new Set([...liveRows.values()].map((r) => `${r.accountId} ${r.importId ?? ""}`));
  const partnerIds = new Set([...liveRows.values()].flatMap((r) => r.matchedTransactionId ?? []));
  const blocked = new Map<string, { accountId: string; importId: string }>();
  for (const h of history) {
    const importId = h.import_id;
    const key = `${h.account_id} ${importId ?? ""}`;
    if (
      !h.deleted ||
      importId == null ||
      partnerIds.has(h.id) ||
      known.transactions.has(h.id) ||
      !holders.accounts.has(h.account_id) ||
      held.has(key) ||
      known.blocked.has(key)
    )
      continue;
    blocked.set(key, { accountId: h.account_id, importId });
  }

  return [
    // A write that clears an import id first: an unmatch hands the id back to the import.
    ...fieldWrites.filter((s) => (s.input as { importId: string | null }).importId === null),
    ...fieldWrites.filter((s) => (s.input as { importId: string | null }).importId !== null),
    ...partners,
    ...(blocked.size === 0
      ? []
      : [step(recordBlockedImportIds, { blocked: [...blocked.values()], blockedAt: now })]),
    ...impliedRuleSteps(planId, [...liveRows.entries()], known, holders),
  ];
}

/**
 * The IS rule each corrected import implies: a member who changes an imported payee makes YNAB
 * create one from the imported text ([RENAME]). YNAB's API publishes no rule, so they are read
 * from the data: an import whose payee's name is not its imported text, the latest by date
 * winning (R13). A matched transaction kept the payee entered before its import arrived, so it
 * implies none.
 */
function impliedRuleSteps(
  planId: string,
  rows: readonly (readonly [
    string,
    {
      readonly date: string;
      readonly payeeId: string | null;
      readonly importPayeeName: string | null;
      readonly matchedTransactionId: string | null;
    },
  ])[],
  known: Known,
  holders: Holders,
): MigrationStep[] {
  const latest = new Map<string, { id: string; date: string; text: string; payeeId: string }>();
  for (const [id, r] of rows) {
    const text = r.importPayeeName;
    const payeeId = r.payeeId;
    if (text === null || payeeId === null || r.matchedTransactionId !== null) continue;
    const name = holders.names.get(payeeId);
    if (holders.payees.get(payeeId) !== "standard" || name === undefined) continue;
    const key = foldText(text);
    if (foldText(name) === key) continue;
    const prior = latest.get(key);
    // Two corrections on one date: the greater id, so every run picks the same one.
    if (prior === undefined || r.date > prior.date || (r.date === prior.date && id > prior.id))
      latest.set(key, { id, date: r.date, text, payeeId });
  }
  return [...latest.entries()].flatMap(([key, rule]) => {
    const ruleId = derivedId(`${planId}/ynab-rename:${key}`);
    const k = known.rules.get(ruleId);
    return k?.payeeId === rule.payeeId && k.operand === rule.text
      ? []
      : [
          step(setPayeeRenameRule, {
            id: ruleId,
            payeeId: rule.payeeId,
            operator: "is" as const,
            operand: rule.text,
          }),
        ];
  });
}

/** One name per flag colour; two names for one colour refuse the run (YR-28). */
function flagNamesOf(transactions: readonly TransactionSummaryBase[]): Map<string, string> {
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
  return names;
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
    ...given("loanDetails", loanDetailsOf(account)),
  };
}

/** A loan's dated series (FR-005); other accounts have none. */
function loanDetailsOf(account: Account) {
  return loanAccountTypes.includes(account.type)
    ? {
        interestRates: dated(account.debt_interest_rates, (rate) => rate),
        minimumPayments: dated(account.debt_minimum_payments, money),
        escrowAmounts: dated(account.debt_escrow_amounts, money),
      }
    : null;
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

/** YNAB's goal types (API contract; research R2's table). */
export const targetKinds = {
  NEED: "neededForSpending",
  TB: "targetBalance",
  TBD: "targetBalanceByDate",
  MF: "monthlySavings",
  DEBT: "debtPayment",
} as const;

/**
 * The target YNAB holds on a category, as setTarget's input, or null where it holds none
 * (FR-023, research R11). YNAB's starter target has no creation date and no amount, and YNAB
 * publishes no figure for it (Lab plan, 2026-12-20; L-96): it counts as no target. A spending
 * target without a rollover choice, which both real plans hold, refills up to (the analysis's
 * level-A reading, doc 03 §6).
 */
function targetInputOf(c: CategoryBase) {
  if (c.goal_type == null || c.goal_creation_month == null) return null;
  const kind = targetKinds[c.goal_type];
  // The plan read sends the date as `goal_target_month`, the whole date despite the name, and
  // no `goal_target_date` (live Lab read, 2026-12-20); the SDK calls the former deprecated, so
  // the latter is taken first should YNAB start sending it.
  const dueDate = c.goal_target_date ?? c.goal_target_month;
  return {
    categoryId: c.id,
    kind,
    amount: c.goal_target ?? 0,
    ...given("cadence", c.goal_cadence),
    ...given("cadenceFrequency", c.goal_cadence_frequency),
    ...given("day", c.goal_day),
    ...given("dueDate", dueDate == null ? null : isoDate(dueDate)),
    ...(kind === "neededForSpending" ? { wholeAmount: c.goal_needs_whole_amount ?? false } : {}),
    month: yearMonth(c.goal_creation_month.slice(0, 7)),
    createdOn: isoDate(c.goal_creation_month),
  };
}

/** Whether the stored target is the one YNAB holds, field by field. */
function sameTarget(input: NonNullable<ReturnType<typeof targetInputOf>>, t: RowOf<"Target">) {
  return (
    t.kind === input.kind &&
    t.amount === input.amount &&
    t.cadence === (input.cadence ?? null) &&
    t.cadenceFrequency === (input.cadenceFrequency ?? null) &&
    t.day === (input.day ?? null) &&
    t.dueDate === (input.dueDate ?? null) &&
    t.wholeAmount === (input.wholeAmount ?? false) &&
    t.createdOn === input.createdOn
  );
}

/**
 * Targets and snoozes where they differ from the stored plan (FR-023, research R11): the
 * category's one target, and a snooze for each month whose category budget holds one. YNAB
 * keeps a snooze on the month (client `monthlySubcategoryBudgets[].goalSnoozedAt`), so the
 * months carry it, not the category: the archived real plan's 13 snoozes are all there
 * (2026-12-20). What a delta read does not carry stays as stored.
 */
function targetSteps(
  categories: readonly CategoryBase[],
  months: readonly { month: string; categories: readonly Category[] }[],
  known: Known,
): MigrationStep[] {
  const read = new Map(categories.map((c) => [c.id, targetInputOf(c)]));
  const holds = (id: string) => (read.has(id) ? read.get(id) != null : known.targets.has(id));
  const sets = [...read.values()].flatMap((input) => {
    if (input === null) return [];
    const stored = known.targets.get(input.categoryId);
    return stored !== undefined && sameTarget(input, stored) ? [] : [step(setTarget, input)];
  });
  const snoozes = months.flatMap((m) => {
    const month = yearMonth(m.month.slice(0, 7));
    return live(m.categories).flatMap((c) => {
      // A category with no target has nothing to snooze; removing a target clears its snoozes.
      if (!holds(c.id)) return [];
      const stored = known.snoozes.has(`${c.id}/${month}`);
      if (c.goal_snoozed_at != null && !stored)
        return [
          step(snoozeTarget, {
            categoryId: c.id,
            month,
            snoozed: true as const,
            snoozedAt: c.goal_snoozed_at,
          }),
        ];
      if (c.goal_snoozed_at == null && stored)
        return [step(snoozeTarget, { categoryId: c.id, month, snoozed: false as const })];
      return [];
    });
  });
  const removals = [...read]
    .filter(([id, input]) => input === null && known.targets.has(id))
    .map(([id]) => step(removeTarget, { categoryId: id }));
  return [...sets, ...snoozes, ...removals];
}

type SchedulePart = RowOf<"ScheduledSubtransaction">;

/** A schedule's or a part's lines as the Actions take them: a transfer's payee is derived. */
const scheduleLines = (line: {
  payeeId: string | null;
  categoryId: string | null;
  transferAccountId: string | null;
  memo: string | null;
}) => ({
  ...(line.transferAccountId === null ? given("payeeId", line.payeeId) : {}),
  ...given("categoryId", line.categoryId),
  ...given("transferAccountId", line.transferAccountId),
  ...given("memo", line.memo),
});

const partOf = (p: ScheduledSubTransactionBase): SchedulePart => ({
  id: p.id,
  scheduledTransactionId: p.scheduled_transaction_id,
  amount: money(p.amount),
  categoryId: p.category_id ?? null,
  transferAccountId: p.transfer_account_id ?? null,
  payeeId: p.payee_id ?? null,
  memo: textOf(p.memo),
});

const partInput = (p: SchedulePart) => ({
  subtransactionId: p.id,
  amount: p.amount,
  ...scheduleLines(p),
});

/** Whether two parts hold the same lines; a transfer's payee is derived, so not compared. */
const samePart = (a: SchedulePart, b: SchedulePart) =>
  a.amount === b.amount &&
  a.categoryId === b.categoryId &&
  a.transferAccountId === b.transferAccountId &&
  a.memo === b.memo &&
  (a.transferAccountId !== null || a.payeeId === b.payeeId);

/**
 * Schedules and their parts where they differ from the stored plan (FR-023, research R11),
 * with YNAB's ids and dates as given: its anchor (`date_first`) and next date (`date_next`).
 * The plan read carries both lists, so no other request is needed. A part a delta read
 * carries replaces the stored one, and the parts it leaves out stay: a schedule is written
 * whole, with its parts merged.
 */
function scheduleStepsOf(
  scheduled: readonly ScheduledTransactionSummary[],
  scheduledParts: readonly ScheduledSubTransactionBase[],
  known: Known,
): { writes: MigrationStep[]; deletes: MigrationStep[] } {
  const readParts = new Map<string, ScheduledSubTransactionBase[]>();
  for (const p of scheduledParts) {
    readParts.set(p.scheduled_transaction_id, [
      ...(readParts.get(p.scheduled_transaction_id) ?? []),
      p,
    ]);
  }
  const partsOf = (scheduleId: string): SchedulePart[] => {
    const read = readParts.get(scheduleId) ?? [];
    const byId = new Map(
      known.scheduleParts
        .filter((p) => p.scheduledTransactionId === scheduleId)
        .map((p) => [p.id, p]),
    );
    for (const p of read) {
      if (p.deleted) byId.delete(p.id);
      else byId.set(p.id, partOf(p));
    }
    return [...byId.values()];
  };
  // A schedule a delta read leaves out, though it carries one of its parts, is the stored one.
  const unread = [...readParts.keys()].filter((id) => !scheduled.some((s) => s.id === id));
  const all = [
    ...scheduled.map((s) => ({
      id: s.id,
      deleted: s.deleted,
      accountId: s.account_id,
      frequency: s.frequency,
      dateFirst: isoDate(s.date_first),
      dateNext: isoDate(s.date_next),
      amount: money(s.amount),
      payeeId: s.payee_id ?? null,
      categoryId: s.category_id ?? null,
      transferAccountId: s.transfer_account_id ?? null,
      memo: textOf(s.memo),
      flagColor: flagOf(s.flag_color),
    })),
    ...unread.flatMap((id) => {
      const held = known.schedules.get(id);
      return held === undefined ? [] : [{ ...held, deleted: false }];
    }),
  ];
  const writes = all.flatMap((s) => {
    if (s.deleted) return [];
    const held = known.schedules.get(s.id);
    const parts = partsOf(s.id);
    const input = {
      scheduledTransactionId: s.id,
      accountId: s.accountId,
      frequency: s.frequency,
      date: s.dateNext,
      ...(s.dateFirst === s.dateNext && held === undefined ? {} : { dateFirst: s.dateFirst }),
      amount: s.amount,
      ...scheduleLines(s),
      ...given("flagColor", s.flagColor),
    };
    if (held === undefined) {
      return [
        step(createScheduledTransaction, {
          ...input,
          ...(parts.length > 0 ? { subtransactions: parts.map(partInput) } : {}),
        }),
      ];
    }
    const before = known.scheduleParts.filter((p) => p.scheduledTransactionId === s.id);
    const unchanged =
      held.accountId === s.accountId &&
      held.frequency === s.frequency &&
      held.dateFirst === s.dateFirst &&
      held.dateNext === s.dateNext &&
      held.amount === s.amount &&
      held.categoryId === s.categoryId &&
      held.transferAccountId === s.transferAccountId &&
      held.memo === s.memo &&
      held.flagColor === s.flagColor &&
      (s.transferAccountId !== null || held.payeeId === s.payeeId) &&
      parts.length === before.length &&
      parts.every((p) => before.some((b) => b.id === p.id && samePart(p, b)));
    if (unchanged) return [];
    // An edit gives every field, so what YNAB cleared is cleared here too.
    return [
      step(updateScheduledTransaction, {
        payeeId: null,
        categoryId: null,
        transferAccountId: null,
        memo: null,
        flagColor: null,
        ...input,
        subtransactions: parts.length > 0 ? parts.map(partInput) : null,
      }),
    ];
  });
  const deletes = all
    .filter((s) => s.deleted && known.schedules.has(s.id))
    .map((s) => step(deleteScheduledTransaction, { scheduledTransactionId: s.id }));
  return { writes, deletes };
}
