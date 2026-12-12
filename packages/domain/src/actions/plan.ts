import * as z from "zod";
import { f } from "../ontology/fields.ts";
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
