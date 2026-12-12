import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { flagColors, objectTypes, type PlanState } from "../ontology/objects.ts";
import type { YearMonth } from "../time/time.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";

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
