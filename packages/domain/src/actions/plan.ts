import * as z from "zod";
import { f } from "../ontology/fields.ts";
import {
  flagColors,
  movablePresets,
  isOnBudget,
  objectTypes,
  type PlanState,
} from "../ontology/objects.ts";
import { monthOf, type YearMonth } from "../time/time.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { transactionChanges } from "./transactions.ts";

const isCurrency = (code: string): boolean => Intl.supportedValuesOf("currency").includes(code);

const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** The ISO 4217 minor unit, as the platform's CLDR data gives it (USD 2, JPY 0, KWD 3). */
const isoMinorUnit = (currency: string): number =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

const symbolOf = (currency: string): string =>
  new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value ?? currency;

const currencyFormat = z.object({
  isoCode: z.string(),
  decimalSeparator: z.string(),
  groupSeparator: z.string(),
  currencySymbol: z.string(),
  symbolFirst: z.boolean(),
  displaySymbol: z.boolean(),
});

const input = z.object({
  planId: f.id().schema,
  ownerId: f.id().schema,
  name: f.text().schema,
  currency: z.string().refine(isCurrency, "not an ISO 4217 currency"),
  /** Defaults to the currency's ISO 4217 minor unit; the owner may choose fewer (FR-002). */
  currencyDecimals: z.int().min(0).max(3).optional(),
  currencyFormat: currencyFormat.optional(),
  dateFormat: f.text().schema,
  timeZone: z.string().refine(isTimeZone, "not an IANA time zone"),
  firstMonth: f.month().schema,
  internalGroupId: f.id().schema,
  readyToAssignCategoryId: f.id().schema,
  uncategorizedCategoryId: f.id().schema,
});

/**
 * Creates a plan with its internal group and its two system categories (data-model Plan,
 * CategoryGroup.kind, Category.kind). Ids come in the input: the domain draws no randomness.
 */
export const createPlan = defineAction<null, z.infer<typeof input>>({
  name: "createPlan",
  input,
  // Currency, decimals and time zone are checked by the input schema; nothing else to check.
  preconditions: () => null,
  apply: (_state, plan): FactChange[] => [
    {
      op: "insert",
      type: "Plan",
      row: {
        id: plan.planId,
        ownerId: plan.ownerId,
        name: plan.name,
        currency: plan.currency,
        currencyDecimals: plan.currencyDecimals ?? isoMinorUnit(plan.currency),
        currencyFormat: plan.currencyFormat ?? {
          isoCode: plan.currency,
          decimalSeparator: ".",
          groupSeparator: ",",
          currencySymbol: symbolOf(plan.currency),
          symbolFirst: true,
          displaySymbol: true,
        },
        dateFormat: plan.dateFormat,
        flagNames: {},
        timeZone: plan.timeZone,
        firstMonth: plan.firstMonth,
        // Nothing assigned yet: the months open run through the first (YR-36).
        lastMonth: plan.firstMonth,
      },
    },
    {
      op: "insert",
      type: "CategoryGroup",
      row: {
        id: plan.internalGroupId,
        planId: plan.planId,
        name: "Internal Master Category",
        hidden: false,
        sortOrder: 0,
        kind: "internal",
        deleted: false,
      },
    },
    {
      op: "insert",
      type: "Category",
      row: {
        id: plan.readyToAssignCategoryId,
        planId: plan.planId,
        groupId: plan.internalGroupId,
        name: "Inflow: Ready to Assign",
        hidden: false,
        sortOrder: 0,
        kind: "readyToAssignInflow",
        linkedAccountId: null,
        note: null,
        deleted: false,
      },
    },
    {
      op: "insert",
      type: "Category",
      row: {
        id: plan.uncategorizedCategoryId,
        planId: plan.planId,
        groupId: plan.internalGroupId,
        name: "Uncategorized",
        hidden: false,
        sortOrder: 1,
        kind: "uncategorized",
        linkedAccountId: null,
        note: null,
        deleted: false,
      },
    },
    ...movablePresets.map((preset, sortOrder): FactChange => ({
      op: "insert",
      type: "PresetViewPlace",
      row: { planId: plan.planId, preset, sortOrder },
    })),
  ],
});

const settingsInput = z.strictObject({
  currencyFormat: objectTypes.Plan.fields.currencyFormat.schema.optional(),
  dateFormat: z.string().min(1).optional(),
  /** Per colour: a name sets it, null clears it, an absent colour keeps its name (YR-28). */
  flagNames: z.partialRecord(z.enum(flagColors), z.string().min(1).nullable()).optional(),
});
type SettingsInput = z.infer<typeof settingsInput>;

/**
 * Changes the plan's display settings and flag names. The input is strict, so `currency`
 * or `currencyDecimals` is refused: amounts are counted in that unit (FR-002).
 */
export const updatePlanSettings = defineAction<PlanState, SettingsInput>({
  name: "updatePlanSettings",
  input: settingsInput,
  preconditions: () => null,
  apply: (state, input) => {
    const plan = state.plan;
    const merged: Record<string, string | null> = { ...plan.flagNames, ...input.flagNames };
    const flagNames = Object.fromEntries(
      Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== null),
    );
    const next = {
      currencyFormat: input.currencyFormat ?? plan.currencyFormat,
      dateFormat: input.dateFormat ?? plan.dateFormat,
      flagNames,
    };
    // JSON values compare by content; key order follows the input, so sort before comparing.
    const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
    const changed = Object.entries(next).filter(
      ([key, value]) => !same(value, plan[key as keyof typeof next]),
    );
    if (changed.length === 0) return [];
    return [{ op: "update", type: "Plan", row: { id: plan.id, ...Object.fromEntries(changed) } }];
  },
});

/**
 * Carries YNAB's `last_month` into a migrated plan. Only the migration may: in YNAB a month
 * opens only when something is assigned in the month before it (YR-36, Lab L-47).
 */
export const openMonth = defineAction<PlanState, { month: YearMonth }>({
  name: "openMonth",
  input: z.object({ month: f.month().schema }),
  preconditions: (state) =>
    isMigration(state.actor) ? null : migrationOnly("carries YNAB's last month"),
  apply: (state, input) => openThrough(state, input.month),
});

/**
 * Opens the plan's months through `month`; a month once open stays open (register YR-36:
 * YNAB's `last_month` keeps a month whose assignment was cleared, Lab L-48).
 */
export function openThrough(state: PlanState, month: YearMonth): FactChange[] {
  return month > state.plan.lastMonth
    ? [{ op: "update", type: "Plan", row: { id: state.plan.id, lastMonth: month } }]
    : [];
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

/** Sets the note of a month; an empty note removes it (FR-017a). */
export const setMonthNote = defineAction<PlanState, { month: YearMonth; note: string }>({
  name: "setMonthNote",
  input: z.object({ month: f.month().schema, note: z.string() }),
  preconditions: () => null,
  apply: (state, input): FactChange[] => {
    const key = { planId: state.plan.id, month: input.month };
    const prior = state.monthNotes.find((n) => n.month === input.month);
    if (input.note === "")
      return prior === undefined ? [] : [{ op: "delete", type: "MonthNote", key }];
    if (prior?.note === input.note) return [];
    return [
      {
        op: prior === undefined ? "insert" : "update",
        type: "MonthNote",
        row: { ...key, note: input.note },
      },
    ];
  },
});

const memberInput = z.strictObject({ personId: f.id().schema });
type MemberInput = z.infer<typeof memberInput>;

/** Only the owner changes who shares the plan (FR-003, data-model PlanMember). */
const ownerOnly = (state: PlanState) =>
  state.actor === state.plan.ownerId
    ? null
    : { code: "membership.notOwner" as const, message: "only the plan's owner changes membership" };

const isMember = (state: PlanState, personId: string): boolean =>
  personId === state.plan.ownerId || state.members.some((m) => m.personId === personId);

export const addMember = defineAction<PlanState, MemberInput>({
  name: "addMember",
  input: memberInput,
  // The owner is in the plan without a member row, so adding them is refused like a repeat.
  preconditions: (state, input) =>
    ownerOnly(state) ??
    (isMember(state, input.personId) ? { code: "id.taken", message: "already in the plan" } : null),
  apply: (state, input) => [
    { op: "insert", type: "PlanMember", row: { planId: state.plan.id, personId: input.personId } },
  ],
});

export const removeMember = defineAction<PlanState, MemberInput>({
  name: "removeMember",
  input: memberInput,
  preconditions: (state, input) =>
    ownerOnly(state) ??
    (state.members.some((m) => m.personId === input.personId)
      ? null
      : { code: "ref.missing", message: "not a member of the plan" }),
  apply: (state, input) => [
    { op: "delete", type: "PlanMember", key: { planId: state.plan.id, personId: input.personId } },
  ],
});

const planOwnerOnly = (state: PlanState, what: string): ActionError | null =>
  state.actor === state.plan.ownerId
    ? null
    : { code: "plan.notOwner", message: `only the plan's owner ${what}` };

const deletePlanInput = z.strictObject({ at: f.timestamp().schema });

/**
 * Deletes the plan: no one can read or change it until its owner restores it, and every fact stays
 * (feature 004, FR-010, FR-011; register YR-95; research R8). Not undone: restorePlan is its
 * opposite (FR-013).
 */
export const deletePlan = defineAction<PlanState, z.infer<typeof deletePlanInput>>({
  name: "deletePlan",
  input: deletePlanInput,
  preconditions: (state) => planOwnerOnly(state, "deletes it"),
  apply: (state, input) => [
    { op: "insert", type: "PlanDeletion", row: { planId: state.plan.id, deletedAt: input.at } },
  ],
});

const restorePlanInput = z.strictObject({});

/** Brings a deleted plan back as it was: the one Action a deleted plan takes (FR-011, YR-95). */
export const restorePlan = defineAction<PlanState, z.infer<typeof restorePlanInput>>({
  name: "restorePlan",
  input: restorePlanInput,
  onDeletedPlan: true,
  preconditions: (state) =>
    planOwnerOnly(state, "restores it") ??
    (state.planDeletion === null
      ? { code: "input.invalid", message: "the plan is not deleted" }
      : null),
  apply: (state) => [{ op: "delete", type: "PlanDeletion", key: { planId: state.plan.id } }],
});

/**
 * Makes a member the plan's owner, and the former owner a member (feature 004, FR-012; register
 * YR-95; research R9). The owner is implicit in the plan, so never has a member row. Not undone:
 * the new owner may hand it back (FR-013).
 */
export const transferPlanOwnership = defineAction<PlanState, MemberInput>({
  name: "transferPlanOwnership",
  input: memberInput,
  preconditions: (state, input) => {
    const notOwner = planOwnerOnly(state, "hands it over");
    if (notOwner) return notOwner;
    if (!isMember(state, input.personId))
      return { code: "ref.missing", message: "not a member of the plan" };
    return input.personId === state.plan.ownerId
      ? { code: "input.invalid", message: "they own the plan already" }
      : null;
  },
  apply: (state, input) => {
    const planId = state.plan.id;
    return [
      { op: "update", type: "Plan", row: { id: planId, ownerId: input.personId } },
      { op: "delete", type: "PlanMember", key: { planId, personId: input.personId } },
      { op: "insert", type: "PlanMember", row: { planId, personId: state.plan.ownerId } },
    ];
  },
});

const freshStartInput = z.object({
  newPlanId: f.id().schema,
  name: f.text().schema,
  /** A new id for each row `freshStartCarries` lists, keyed by its id in this plan. */
  ids: z.record(z.string(), f.id().schema),
  /** Each open account's Starting Balance, keyed by the account's id in this plan. */
  startingBalanceIds: z.record(z.string(), f.id().schema),
  /** The new plan's Starting Balance payee, used only when this plan has none. */
  startingBalancePayeeId: f.id().schema,
});
type FreshStartInput = z.infer<typeof freshStartInput>;

/**
 * What a Fresh Start needs a new id for: every row it carries that has an id of its own
 * (accounts, groups and categories not deleted, payees, renaming rules, schedules and their
 * parts, saved views), and the open accounts, each of which gets a Starting Balance.
 */
export function freshStartCarries(state: PlanState): {
  readonly rows: readonly string[];
  readonly openAccounts: readonly string[];
} {
  const groups = state.categoryGroups.filter((g) => !g.deleted);
  const live = new Set(groups.map((g) => g.id));
  return {
    rows: [
      ...state.accounts.map((a) => a.id),
      ...groups.map((g) => g.id),
      ...state.categories.filter((c) => !c.deleted && live.has(c.groupId)).map((c) => c.id),
      ...state.payees.map((p) => p.id),
      ...state.payeeRenameRules.map((r) => r.id),
      ...state.scheduledTransactions.map((s) => s.id),
      ...state.scheduledSubtransactions.map((s) => s.id),
      ...state.savedViews.map((v) => v.id),
    ],
    openAccounts: state.accounts.filter((a) => !a.closed).map((a) => a.id),
  };
}

const sameSet = (given: readonly string[], wanted: readonly string[]): boolean => {
  const want = new Set(wanted);
  return given.length === want.size && given.every((id) => want.has(id));
};

/** Every id a row of this plan holds: a new one must be none of them. */
function idsInUse(state: PlanState): Set<string> {
  const rows: readonly (readonly { readonly id: string }[])[] = [
    state.accounts,
    state.categoryGroups,
    state.categories,
    state.payees,
    state.payeeRenameRules,
    state.transactions,
    state.subtransactions,
    state.scheduledTransactions,
    state.scheduledSubtransactions,
    state.moneyMovements,
    state.moneyMovementGroups,
    state.matchedPartners,
    state.savedViews,
  ];
  return new Set([state.plan.id, ...rows.flat().map((r) => r.id)]);
}

/**
 * Makes a Fresh Start (YNAB's [Plan Resets and Fresh Starts],
 * https://support.ynab.com/en_us/plan-resets-and-fresh-starts-HkXYR_c0q; register YR-76, Lab
 * L-116). A new plan, under the name given and today's month, carries the settings, the members,
 * every account (closed ones closed, notes, loan terms, order and stars kept) with a 0.00 Starting Balance today,
 * cleared, for each open one; the groups and categories not deleted, hidden state and notes
 * included; saved views and the order of all views; targets; expected income; payees, a default learned from history
 * forgotten; renaming rules and schedules, a closed account's included; all under new ids. No other
 * transaction, assignment, movement, month note or snooze. This plan keeps its id as
 * "<name> (Archived on YYYY-MM-DD)". Only the owner makes one: YNAB's client offers it only with
 * ownership (`canLoggedInUserFreshStartActiveBudget`, wrapper.pretty.js:161181-161184). It is not
 * undone (FR-018).
 */
export const freshStart = defineAction<PlanState, FreshStartInput>({
  name: "freshStart",
  input: freshStartInput,
  preconditions: (state, input) => {
    const notOwner = planOwnerOnly(state, "makes a Fresh Start");
    if (notOwner) return notOwner;
    const carries = freshStartCarries(state);
    if (!sameSet(Object.keys(input.ids), carries.rows)) {
      return { code: "input.invalid", message: "ids name every row carried, and nothing else" };
    }
    if (!sameSet(Object.keys(input.startingBalanceIds), carries.openAccounts)) {
      return {
        code: "input.invalid",
        message: "startingBalanceIds name every open account, and nothing else",
      };
    }
    const needsPayee = !state.payees.some((p) => p.kind === "startingBalance");
    const fresh = [
      input.newPlanId,
      ...Object.values(input.ids),
      ...Object.values(input.startingBalanceIds),
      ...(needsPayee ? [input.startingBalancePayeeId] : []),
    ];
    const inUse = idsInUse(state);
    if (new Set(fresh).size !== fresh.length || fresh.some((id) => inUse.has(id))) {
      return { code: "id.taken", message: "a new id repeats, or is one this plan holds" };
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    const planId = input.newPlanId;
    const to = (id: string): string => {
      const fresh = input.ids[id];
      if (fresh === undefined) throw new Error("checked by the preconditions");
      return fresh;
    };
    // A reference to a row left behind, such as a deleted category, is dropped.
    const toOrNull = (id: string | null): string | null =>
      id === null ? null : (input.ids[id] ?? null);
    const thisMonth = monthOf(state.today);
    const plan = {
      ...state.plan,
      id: planId,
      name: input.name,
      firstMonth: thisMonth,
      lastMonth: thisMonth,
    };
    const accounts = state.accounts.map((a) => ({
      ...a,
      id: to(a.id),
      planId,
      lastReconciledAt: null,
    }));
    const groups = state.categoryGroups
      .filter((g) => input.ids[g.id] !== undefined)
      .map((g) => ({ ...g, id: to(g.id), planId }));
    const categories = state.categories
      .filter((c) => input.ids[c.id] !== undefined)
      .map((c) => ({
        ...c,
        id: to(c.id),
        planId,
        groupId: to(c.groupId),
        linkedAccountId: toOrNull(c.linkedAccountId),
      }));
    const payees = state.payees.map((p) => ({
      ...p,
      id: to(p.id),
      planId,
      transferAccountId: toOrNull(p.transferAccountId),
      // L-116: "Current default category: Not yet set", there being no history to learn from;
      // a category the member chose is a setting, and stays.
      defaultCategoryId: p.categorization === "chosen" ? toOrNull(p.defaultCategoryId) : null,
    }));
    const startingPayee = payees.find((p) => p.kind === "startingBalance");
    const newPayee: FactChange[] =
      startingPayee === undefined
        ? [
            {
              op: "insert",
              type: "Payee",
              row: {
                id: input.startingBalancePayeeId,
                planId,
                name: "Starting Balance",
                transferAccountId: null,
                hidden: false,
                kind: "startingBalance",
                renameOnImport: true,
                categorization: "history",
                defaultCategoryId: null,
              },
            },
          ]
        : [];
    const fresh: PlanState = {
      ...state,
      plan,
      accounts,
      categoryGroups: groups,
      categories,
      payees,
      transactions: [],
      subtransactions: [],
    };
    const readyToAssign = categories.find((c) => c.kind === "readyToAssignInflow")?.id ?? null;
    const openings = state.accounts
      .filter((a) => !a.closed)
      .flatMap((a) =>
        transactionChanges(fresh, {
          transactionId: input.startingBalanceIds[a.id] ?? to(a.id),
          accountId: to(a.id),
          date: state.today,
          amount: 0,
          payeeId: startingPayee?.id ?? input.startingBalancePayeeId,
          categoryId: isOnBudget(a.type) ? readyToAssign : null,
          cleared: "cleared",
          approved: true,
        }),
      );
    return [
      ...[plan].map((row): FactChange => ({ op: "insert", type: "Plan", row })),
      ...state.members
        .map((m) => ({ planId, personId: m.personId }))
        .map((row): FactChange => ({ op: "insert", type: "PlanMember", row })),
      ...accounts.map((row): FactChange => ({ op: "insert", type: "Account", row })),
      ...state.accountPlaces
        .map((p) => ({ ...p, accountId: to(p.accountId), planId }))
        .map((row): FactChange => ({ op: "insert", type: "AccountPlace", row })),
      ...groups.map((row): FactChange => ({ op: "insert", type: "CategoryGroup", row })),
      ...categories.map((row): FactChange => ({ op: "insert", type: "Category", row })),
      ...state.savedViews
        .map((v) => ({ ...v, id: to(v.id), planId }))
        .map((row): FactChange => ({ op: "insert", type: "SavedView", row })),
      ...state.savedViewPlaces
        .map((p) => ({ ...p, viewId: to(p.viewId), planId }))
        .map((row): FactChange => ({ op: "insert", type: "SavedViewPlace", row })),
      ...state.savedViewCategories
        .map((c) => ({ viewId: to(c.viewId), categoryId: to(c.categoryId), planId }))
        .map((row): FactChange => ({ op: "insert", type: "SavedViewCategory", row })),
      ...state.presetViewPlaces
        .map((p) => ({ ...p, planId }))
        .map((row): FactChange => ({ op: "insert", type: "PresetViewPlace", row })),
      ...payees.map((row): FactChange => ({ op: "insert", type: "Payee", row })),
      ...newPayee,
      ...state.payeeRenameRules
        .map((r) => ({ ...r, id: to(r.id), planId, payeeId: to(r.payeeId) }))
        .map((row): FactChange => ({ op: "insert", type: "PayeeRenameRule", row })),
      ...state.targets
        .filter((t) => input.ids[t.categoryId] !== undefined)
        .map((t) => ({ ...t, categoryId: to(t.categoryId), planId }))
        .map((row): FactChange => ({ op: "insert", type: "Target", row })),
      ...state.expectedIncomes
        .map((e) => ({ ...e, planId }))
        .map((row): FactChange => ({ op: "insert", type: "ExpectedIncome", row })),
      ...state.scheduledTransactions
        .map((s) => ({
          ...s,
          id: to(s.id),
          planId,
          accountId: to(s.accountId),
          payeeId: toOrNull(s.payeeId),
          categoryId: toOrNull(s.categoryId),
          transferAccountId: toOrNull(s.transferAccountId),
        }))
        .map((row): FactChange => ({ op: "insert", type: "ScheduledTransaction", row })),
      ...state.scheduledSubtransactions
        .map((s) => ({
          ...s,
          id: to(s.id),
          scheduledTransactionId: to(s.scheduledTransactionId),
          payeeId: toOrNull(s.payeeId),
          categoryId: toOrNull(s.categoryId),
          transferAccountId: toOrNull(s.transferAccountId),
        }))
        .map((row): FactChange => ({ op: "insert", type: "ScheduledSubtransaction", row })),
      ...openings,
      {
        op: "update",
        type: "Plan",
        row: { id: state.plan.id, name: `${state.plan.name} (Archived on ${state.today})` },
      },
    ];
  },
});
