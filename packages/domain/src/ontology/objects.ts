import * as z from "zod";
import type { IsoDate } from "../time/time.ts";
import { f, optional, type FieldSpec } from "./fields.ts";

/**
 * The persisted Object Types of data-model.md, declared once (constitution III). Storage
 * tables (packages/store) and Action validation derive from these declarations. Only facts
 * appear here; derived figures are Functions (constitution II).
 */
/** A uniqueness rule, optionally limited to rows whose fields hold the listed values. */
export interface UniqueRule<F> {
  readonly fields: readonly (keyof F & string)[];
  readonly when?: Partial<Record<keyof F & string, readonly (string | boolean)[]>>;
}

export interface ObjectType<F extends Record<string, FieldSpec<unknown>>> {
  readonly name: string;
  readonly fields: F;
  /** Primary key columns. */
  readonly key: readonly (keyof F & string)[];
  readonly unique: readonly UniqueRule<F>[];
}

const objectType = <F extends Record<string, FieldSpec<unknown>>>(
  name: string,
  fields: F,
  options: { key?: readonly (keyof F & string)[]; unique?: readonly UniqueRule<F>[] } = {},
): ObjectType<F> => ({ name, fields, key: options.key ?? ["id"], unique: options.unique ?? [] });

export const accountTypes = [
  "checking",
  "savings",
  "cash",
  "creditCard",
  "lineOfCredit",
  "otherAsset",
  "otherLiability",
  "mortgage",
  "autoLoan",
  "studentLoan",
  "personalLoan",
  "medicalDebt",
  "otherDebt",
] as const;
export type AccountType = (typeof accountTypes)[number];

const budgetAccountTypes: readonly AccountType[] = [
  "checking",
  "savings",
  "cash",
  "creditCard",
  "lineOfCredit",
];
/** Credit spending happens on these; every other budget account spends cash (FR-006). */
export const creditAccountTypes: readonly AccountType[] = ["creditCard", "lineOfCredit"];
export const loanAccountTypes: readonly AccountType[] = [
  "mortgage",
  "autoLoan",
  "studentLoan",
  "personalLoan",
  "medicalDebt",
  "otherDebt",
];

/** Budget accounts are on the plan; tracking and loan accounts are not (FR-005). */
export const isOnBudget = (type: AccountType): boolean => budgetAccountTypes.includes(type);

export const flagColors = ["red", "orange", "yellow", "green", "blue", "purple"] as const;

export const moneyMovementSources = [
  "manual_assign",
  "manual_movement",
  "category_deletion",
  "migration",
  "auto_assign_underfunded",
  "auto_assign_goal_target",
  "auto_assign_due_date",
  "auto_assign_upcoming",
  "auto_assign_assigned_last_month",
  "auto_assign_spent_last_month",
  "auto_assign_paid_last_month",
  "auto_assign_average_assigned",
  "auto_assign_average_spent",
  "auto_assign_average_paid",
  "auto_assign_set_to_zero",
  "auto_assign_remove_surplus",
  "auto_assign_reset",
] as const;

/** YNAB's 13 scheduled-transaction frequencies, by the API's names (data-model ScheduledTransaction). */
export const scheduleFrequencies = [
  "never",
  "daily",
  "weekly",
  "everyOtherWeek",
  "twiceAMonth",
  "every4Weeks",
  "monthly",
  "everyOtherMonth",
  "every3Months",
  "every4Months",
  "twiceAYear",
  "yearly",
  "everyOtherYear",
] as const;

/** A payee's categorisation setting, as Manage Payees offers it (R6, L-109). */
export const payeeCategorizations = ["history", "chosen", "off"] as const;

/**
 * A payee's role: YNAB's own Starting Balance, Reconciliation Balance Adjustment and Manual
 * Balance Adjustment payees, the last for closing an account with a balance (research R8).
 */
export const payeeKinds = [
  "standard",
  "startingBalance",
  "reconciliationAdjustment",
  "manualBalanceAdjustment",
] as const;
export type PayeeKind = (typeof payeeKinds)[number];

/** The preset views a plan can reorder, as a new plan lists them (register YR-94, Lab L-150). */
export const movablePresets = ["underfunded", "overfunded", "moneyAvailable", "snoozed"] as const;

/** YNAB's goal_type NEED, TB, TBD, MF and DEBT (data-model Target, research R2). */
export const targetKinds = [
  "neededForSpending",
  "targetBalance",
  "targetBalanceByDate",
  "monthlySavings",
  "debtPayment",
] as const;

/**
 * The file import settings YNAB's dialog remembers per account ("Remember setting for this
 * account", "File-Based Import: A Guide", https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo;
 * research R15): for CSV, the columns and date format (the amount format is the plan's own); for
 * OFX, QFX and QIF, the options; QIF adds its date order. One set per format, the last used.
 */
const column = z.number().int().min(0);
const fileOptions = z.object({
  importMemos: z.boolean(),
  swapPayeeMemo: z.boolean(),
  swapInflowOutflow: z.boolean(),
});
export const importFormatSettings = {
  csv: z
    .object({
      date: column,
      payee: column.optional(),
      memo: column.optional(),
      outflow: column.optional(),
      inflow: column.optional(),
      header: z.boolean(),
      swapInflowOutflow: z.boolean(),
      dateFormat: z.string().min(1),
    })
    .refine((m) => m.outflow !== undefined || m.inflow !== undefined, {
      error: "a column holds the amount",
    }),
  ofx: fileOptions,
  qif: fileOptions.extend({ dateOrder: z.enum(["MDY", "DMY"]) }),
} as const;
const importSettings = z.object({
  csv: importFormatSettings.csv.optional(),
  ofx: importFormatSettings.ofx.optional(),
  qif: importFormatSettings.qif.optional(),
});

const currencyFormat = z.object({
  isoCode: z.string().min(1),
  decimalSeparator: z.string(),
  groupSeparator: z.string(),
  currencySymbol: z.string(),
  symbolFirst: z.boolean(),
  displaySymbol: z.boolean(),
});

/** A value that changes over time, keyed by the date it takes effect (YNAB's loan fields). */
const datedSeries = <T>(value: z.ZodType<T>): z.ZodType<Record<IsoDate, T>> =>
  z.record(f.date().schema, value);

const loanDetails = z.object({
  interestRates: datedSeries(z.int()),
  minimumPayments: datedSeries(f.money().schema),
  escrowAmounts: datedSeries(f.money().schema),
});

export const clearedStates = ["uncleared", "cleared", "reconciled"] as const;

/** YNAB's `import_id`: at most 36 characters, unique per account (api.ynab.com). */
const importIdField = optional({ ...f.text(), schema: z.string().min(1).max(36) });

/** An imported row as it was when matched, re-created when unmatched (data-model MatchedPartner). */
const matchedFields = z.object({
  date: f.date().schema,
  amount: f.money().schema,
  payeeId: optional(f.ref("Payee")).schema,
  categoryId: optional(f.ref("Category")).schema,
  memo: optional(f.text()).schema,
  cleared: f.enum(clearedStates).schema,
  approved: f.bool().schema,
  flagColor: optional(f.enum(flagColors)).schema,
  importId: importIdField.schema,
  importPayeeName: optional(f.text()).schema,
  importPayeeNameOriginal: optional(f.text()).schema,
});

/** What a match changed on the live transaction, restored when unmatched (FR-005, L-107). */
const enteredBefore = z.object({
  amount: f.money().schema,
  cleared: f.enum(clearedStates).schema,
  approved: f.bool().schema,
});

export const objectTypes = {
  Person: objectType("Person", { id: f.id(), displayName: f.text() }),
  Plan: objectType("Plan", {
    id: f.id(),
    name: f.text(),
    ownerId: f.ref("Person"),
    currency: f.text(),
    currencyDecimals: { ...f.int(), schema: z.int().min(0).max(3) },
    currencyFormat: f.json(currencyFormat),
    dateFormat: f.text(),
    flagNames: f.json(z.partialRecord(z.enum(flagColors), z.string().min(1))),
    timeZone: f.text(),
    firstMonth: f.month(),
    /** The furthest month anyone has assigned in, kept when that assignment is cleared (YNAB's `last_month`, register YR-36). */
    lastMonth: f.month(),
  }),
  PlanMember: objectType(
    "PlanMember",
    { planId: f.ref("Plan"), personId: f.ref("Person") },
    {
      key: ["planId", "personId"],
    },
  ),
  /**
   * A plan its owner deleted: while the row exists only restorePlan runs, and no fact is lost
   * (feature 004, FR-011; research R8). Not a field of Plan, whose rows the operation log holds.
   */
  PlanDeletion: objectType(
    "PlanDeletion",
    { planId: f.ref("Plan"), deletedAt: f.timestamp() },
    { key: ["planId"] },
  ),
  Account: objectType(
    "Account",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      name: f.text(),
      type: f.enum(accountTypes),
      closed: f.bool(),
      note: optional(f.text()),
      lastReconciledAt: optional(f.timestamp()),
      loanDetails: optional(f.json(loanDetails)),
      /** The last file mapping and options used for this account (research R15). */
      importSettings: optional(f.json(importSettings)),
    },
    {
      // data-model Account.name: unique among open accounts in the plan.
      unique: [{ fields: ["planId", "name"], when: { closed: [false] } }],
    },
  ),
  /**
   * Where an account stands among its section's, and among the starred when it is (feature 004,
   * FR-014, FR-015; YR-93, L-141). A type of its own so that moving accounts changes no Account row,
   * which an undo of a rename compares whole (research R6). A tie falls to the account's id.
   */
  AccountPlace: objectType(
    "AccountPlace",
    {
      accountId: f.ref("Account"),
      planId: f.ref("Plan"),
      sortOrder: f.int(),
      /** Only on an open cash or credit account: closing removes it. */
      starOrder: optional(f.int()),
    },
    { key: ["accountId"] },
  ),
  CategoryGroup: objectType("CategoryGroup", {
    id: f.id(),
    planId: f.ref("Plan"),
    name: f.text(),
    hidden: f.bool(),
    sortOrder: f.int(),
    kind: f.enum(["standard", "internal", "creditCardPayments"]),
    /** A deleted group stays as a tombstone: its deleted categories still point at it (YR-30). */
    deleted: f.bool(),
  }),
  Category: objectType(
    "Category",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      groupId: f.ref("CategoryGroup"),
      name: f.text(),
      hidden: f.bool(),
      sortOrder: f.int(),
      /**
       * `creditCardInterest`: YNAB's undeletable Credit Card Interest category, one per plan, created
       * the first time a card transaction uses it (research R15; Lab L-110).
       */
      kind: f.enum([
        "standard",
        "readyToAssignInflow",
        "uncategorized",
        "creditCardPayment",
        "creditCardInterest",
      ]),
      linkedAccountId: optional(f.ref("Account")),
      note: optional(f.text()),
      /**
       * A deleted category is kept as a tombstone so its money-movement history stays intact,
       * as YNAB does (docs/ynab-reference.md YR-30); it holds no transactions or assignments.
       */
      deleted: f.bool(),
    },
    {
      unique: [
        // data-model Category.kind: one Ready to Assign inflow, one Uncategorized and at most one
        // Credit Card Interest per plan (L-110).
        {
          fields: ["planId", "kind"],
          when: { kind: ["readyToAssignInflow", "uncategorized", "creditCardInterest"] },
        },
        // Exactly one payment category per credit card or line of credit (feature 001, FR-006), and
        // at most one live category paired with a loan (feature 004, research R3; YR-89).
        {
          fields: ["linkedAccountId"],
          when: { kind: ["creditCardPayment", "standard"], deleted: [false] },
        },
      ],
    },
  ),
  /** A set of categories a member chose and named, seen by the whole plan (feature 004, US6; YR-94). */
  SavedView: objectType(
    "SavedView",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      name: f.text(),
      /** The name as names are compared (`foldText`), so an undo cannot make two alike (R7). */
      nameKey: f.text(),
    },
    { unique: [{ fields: ["planId", "nameKey"] }] },
  ),
  SavedViewCategory: objectType(
    "SavedViewCategory",
    { viewId: f.ref("SavedView"), categoryId: f.ref("Category"), planId: f.ref("Plan") },
    { key: ["viewId", "categoryId"] },
  ),
  /**
   * A saved view's place, in one order with PresetViewPlace: a tie falls to the presets, then to
   * the lower id. Apart from its view, so that a move never stops the undo of a rename (R7).
   */
  SavedViewPlace: objectType(
    "SavedViewPlace",
    { viewId: f.ref("SavedView"), planId: f.ref("Plan"), sortOrder: f.int() },
    { key: ["viewId"] },
  ),
  /** Where the plan lists each preset view that can move: All and Overspent stay first (L-150). */
  PresetViewPlace: objectType(
    "PresetViewPlace",
    { planId: f.ref("Plan"), preset: f.enum(movablePresets), sortOrder: f.int() },
    { key: ["planId", "preset"] },
  ),
  Target: objectType(
    "Target",
    {
      categoryId: f.ref("Category"),
      planId: f.ref("Plan"),
      kind: f.enum(targetKinds),
      amount: f.money(),
      /** YNAB's goal_cadence 0..14 (research R2); none for the balance and pay-off kinds. */
      cadence: optional({ ...f.int(), schema: z.int().min(0).max(14) }),
      cadenceFrequency: optional({ ...f.int(), schema: z.int().min(1) }),
      /** A weekday 0..6 for weekly, a day of month 1..31 otherwise; the cadence decides (setTarget). */
      day: optional({ ...f.int(), schema: z.int().min(0).max(31) }),
      dueDate: optional(f.date()),
      wholeAmount: f.bool(),
      /** YNAB's `goal_creation_month`, a date: the viewed month's first day, or today for a weekly target set in the current month (Lab L-91). */
      createdOn: f.date(),
    },
    { key: ["categoryId"] },
  ),
  TargetSnooze: objectType(
    "TargetSnooze",
    {
      planId: f.ref("Plan"),
      categoryId: f.ref("Category"),
      month: f.month(),
      snoozedAt: f.timestamp(),
    },
    { key: ["categoryId", "month"] },
  ),
  ExpectedIncome: objectType(
    "ExpectedIncome",
    // One figure for the plan, whatever the month (feature 004, FR-007; YR-87, Lab L-136), which
    // never enters Ready to Assign (FR-011, research R4).
    { planId: f.ref("Plan"), amount: f.nonNegativeMoney() },
    { key: ["planId"] },
  ),
  Payee: objectType(
    "Payee",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      name: f.text(),
      transferAccountId: optional(f.ref("Account")),
      hidden: f.bool(),
      /**
       * The role of one of YNAB's own payees, which its client finds by an internal name
       * (`getPayeeByInternalName`, research R10): the starting balance a reconciliation amends,
       * and the reconciliation adjustment's payee. Any other payee is standard.
       */
      kind: f.enum(payeeKinds),
      /** False marks "don't rename as": imports of its name keep it, and no rule is made (R5). */
      renameOnImport: f.bool(),
      /**
       * How a new transaction of the payee is categorised (R6, L-109): `history` follows the
       * category last entered or edited with it, `chosen` keeps the member's, `off` gives none.
       */
      categorization: f.enum(payeeCategorizations),
      /** The category `history` last wrote or `chosen` holds; a fact, as entry order is (R6). */
      defaultCategoryId: optional(f.ref("Category")),
    },
    {
      // One of each of YNAB's own payees per plan.
      unique: [
        {
          fields: ["planId", "kind"],
          when: {
            kind: ["startingBalance", "reconciliationAdjustment", "manualBalanceAdjustment"],
          },
        },
      ],
    },
  ),
  PayeeRenameRule: objectType(
    "PayeeRenameRule",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      payeeId: f.ref("Payee"),
      operator: f.enum(["is", "contains"]),
      operand: f.text(),
      /** The operand as rules compare it (lower-cased, `foldText`), so the store's uniqueness agrees (R15). */
      operandKey: f.text(),
    },
    { unique: [{ fields: ["payeeId", "operator", "operandKey"] }] },
  ),
  Transaction: objectType(
    "Transaction",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      accountId: f.ref("Account"),
      date: f.date(),
      amount: f.money(),
      payeeId: optional(f.ref("Payee")),
      categoryId: optional(f.ref("Category")),
      transferAccountId: optional(f.ref("Account")),
      transferTransactionId: optional(f.ref("Transaction")),
      memo: optional(f.text()),
      cleared: f.enum(clearedStates),
      approved: f.bool(),
      debtTransactionType: optional(
        f.enum([
          "payment",
          "refund",
          "fee",
          "interest",
          "escrow",
          "balanceAdjustment",
          "credit",
          "charge",
        ]),
      ),
      flagColor: optional(f.enum(flagColors)),
      importId: importIdField,
      /** The payee text as imported, before renaming rules (YNAB's `import_payee_name`). */
      importPayeeName: optional(f.text()),
      /** The statement's original text (YNAB's `import_payee_name_original`). */
      importPayeeNameOriginal: optional(f.text()),
      /** The import this transaction was matched with (YNAB's `matched_transaction_id`, R4). */
      matchedTransactionId: optional(f.id()),
    },
    { unique: [{ fields: ["accountId", "importId"] }] },
  ),
  /** An import id that a rejection or deletion keeps from being imported again (R3). */
  BlockedImportId: objectType(
    "BlockedImportId",
    {
      planId: f.ref("Plan"),
      accountId: f.ref("Account"),
      importId: { ...f.text(), schema: z.string().min(1).max(36) },
      blockedAt: f.timestamp(),
    },
    { key: ["accountId", "importId"] },
  ),
  /** The imported row a match folded into a live transaction, kept so unmatching restores it (R4). */
  MatchedPartner: objectType(
    "MatchedPartner",
    {
      id: f.id(),
      planId: f.ref("Plan"),
      transactionId: f.ref("Transaction"),
      fields: f.json(matchedFields),
      /** Null for a migrated match: YNAB's API does not publish it (R13, YR-86). */
      enteredBefore: optional(f.json(enteredBefore)),
    },
    { unique: [{ fields: ["transactionId"] }] },
  ),
  Subtransaction: objectType("Subtransaction", {
    id: f.id(),
    transactionId: f.ref("Transaction"),
    amount: f.money(),
    categoryId: optional(f.ref("Category")),
    transferAccountId: optional(f.ref("Account")),
    transferTransactionId: optional(f.ref("Transaction")),
    payeeId: optional(f.ref("Payee")),
    memo: optional(f.text()),
  }),
  ScheduledTransaction: objectType("ScheduledTransaction", {
    id: f.id(),
    planId: f.ref("Plan"),
    accountId: f.ref("Account"),
    frequency: f.enum(scheduleFrequencies),
    /** The anchor whose day drives every later date (research R5). */
    dateFirst: f.date(),
    /** The next occurrence not yet entered (research R6). */
    dateNext: f.date(),
    amount: f.money(),
    payeeId: optional(f.ref("Payee")),
    categoryId: optional(f.ref("Category")),
    transferAccountId: optional(f.ref("Account")),
    memo: optional(f.text()),
    flagColor: optional(f.enum(flagColors)),
  }),
  ScheduledSubtransaction: objectType("ScheduledSubtransaction", {
    id: f.id(),
    scheduledTransactionId: f.ref("ScheduledTransaction"),
    amount: f.money(),
    categoryId: optional(f.ref("Category")),
    transferAccountId: optional(f.ref("Account")),
    payeeId: optional(f.ref("Payee")),
    memo: optional(f.text()),
  }),
  Assignment: objectType(
    "Assignment",
    { planId: f.ref("Plan"), categoryId: f.ref("Category"), month: f.month(), amount: f.money() },
    { key: ["planId", "categoryId", "month"] },
  ),
  MoneyMovementGroup: objectType("MoneyMovementGroup", {
    id: f.id(),
    planId: f.ref("Plan"),
    month: f.month(),
    note: optional(f.text()),
    createdAt: f.timestamp(),
    performedBy: optional(f.text()),
  }),
  MoneyMovement: objectType("MoneyMovement", {
    id: f.id(),
    planId: f.ref("Plan"),
    month: f.month(),
    fromCategoryId: optional(f.ref("Category")),
    toCategoryId: optional(f.ref("Category")),
    amount: f.positiveMoney(),
    movedAt: f.timestamp(),
    note: optional(f.text()),
    groupId: optional(f.ref("MoneyMovementGroup")),
    performedBy: optional(f.text()),
    source: f.enum(moneyMovementSources),
    /**
     * The category's assigned amount for the month once this movement applied, recorded by an
     * auto-assign and its undo so an undo can see the category has not changed since (research
     * R7); none on any other movement.
     */
    assignedAfter: optional(f.money()),
  }),
  MonthNote: objectType(
    "MonthNote",
    { planId: f.ref("Plan"), month: f.month(), note: f.text() },
    {
      key: ["planId", "month"],
    },
  ),
  Operation: objectType(
    "Operation",
    {
      id: f.id(),
      /** None for an Action on no plan, such as createPerson. */
      planId: optional(f.ref("Plan")),
      action: f.text(),
      actor: f.text(),
      input: f.json(z.unknown()),
      changes: f.json(z.unknown()),
      appliedAt: f.timestamp(),
      /** Shared by the Operations of one bulk step, so they undo as one (R9, R10). */
      groupId: optional(f.id()),
      /** The operation or group this Operation reversed (R10). */
      undoes: optional(f.id()),
      /**
       * Its place among the plan's Operations, 1 up, assigned under the plan's lock: the order an
       * undo takes a group back in, which appliedAt's clock cannot give within one batch (R10).
       * None for an Action on no plan, and for Operations recorded before it existed.
       */
      sequence: optional(f.int()),
    },
    { unique: [{ fields: ["planId", "sequence"] }] },
  ),
  MigrationSource: objectType(
    "MigrationSource",
    {
      planId: f.ref("Plan"),
      ynabPlanId: f.id(),
      serverKnowledge: f.int(),
      lastRunAt: f.timestamp(),
    },
    { key: ["planId"] },
  ),
} as const;

export type ObjectTypeName = keyof typeof objectTypes;

/** The import fields of a transaction no import created (data-model Transaction). */
export const notImported = {
  importId: null,
  importPayeeName: null,
  importPayeeNameOriginal: null,
  matchedTransactionId: null,
} as const;

/** The whole-row validator of an Object Type, derived from its field declarations. */
export function schemaOf(name: ObjectTypeName): z.ZodObject {
  const fields: Record<string, FieldSpec<unknown>> = objectTypes[name].fields;
  return z.object(
    Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, spec.schema])),
  );
}

/** The ontology seen without its per-type field names: what derivations (storage) iterate. */
export interface AnyObjectType {
  readonly name: string;
  readonly fields: Readonly<Record<string, FieldSpec<unknown>>>;
  readonly key: readonly string[];
  readonly unique: readonly {
    readonly fields: readonly string[];
    readonly when?: Readonly<Partial<Record<string, readonly (string | boolean)[]>>>;
  }[];
}

/** Every Object Type, in declaration order: a referenced type always precedes its referrers. */
export const ontology: readonly AnyObjectType[] = Object.values(objectTypes);

type Fields<N extends ObjectTypeName> = (typeof objectTypes)[N]["fields"];
/** The TypeScript shape of one stored row of an Object Type, derived from its fields. */
export type RowOf<N extends ObjectTypeName> = {
  readonly [K in keyof Fields<N>]: Fields<N>[K] extends FieldSpec<infer T> ? T : never;
};

/** Every fact of one plan: the budgeting engine's input (data-model, research R8). */
export interface PlanFacts {
  readonly plan: RowOf<"Plan">;
  readonly accounts: readonly RowOf<"Account">[];
  /** One for each account (data-model AccountPlace). */
  readonly accountPlaces: readonly RowOf<"AccountPlace">[];
  readonly categoryGroups: readonly RowOf<"CategoryGroup">[];
  readonly categories: readonly RowOf<"Category">[];
  readonly payees: readonly RowOf<"Payee">[];
  readonly transactions: readonly RowOf<"Transaction">[];
  readonly subtransactions: readonly RowOf<"Subtransaction">[];
  readonly assignments: readonly RowOf<"Assignment">[];
  readonly targets: readonly RowOf<"Target">[];
  readonly targetSnoozes: readonly RowOf<"TargetSnooze">[];
  readonly expectedIncomes: readonly RowOf<"ExpectedIncome">[];
  readonly scheduledTransactions: readonly RowOf<"ScheduledTransaction">[];
  readonly scheduledSubtransactions: readonly RowOf<"ScheduledSubtransaction">[];
}

/** What a plan-scoped Action's preconditions see: the plan's facts, its history and today. */
export interface PlanState extends PlanFacts {
  readonly moneyMovements: readonly RowOf<"MoneyMovement">[];
  readonly moneyMovementGroups: readonly RowOf<"MoneyMovementGroup">[];
  readonly monthNotes: readonly RowOf<"MonthNote">[];
  /** The views the members saved, their categories and places, and the presets' (feature 004). */
  readonly savedViews: readonly RowOf<"SavedView">[];
  readonly savedViewCategories: readonly RowOf<"SavedViewCategory">[];
  readonly savedViewPlaces: readonly RowOf<"SavedViewPlace">[];
  readonly presetViewPlaces: readonly RowOf<"PresetViewPlace">[];
  /** Where a migrated plan came from, or null for a plan never migrated (data-model MigrationSource). */
  readonly migrationSource: RowOf<"MigrationSource"> | null;
  /** When the owner deleted the plan, or null for a live one (data-model PlanDeletion). */
  readonly planDeletion: RowOf<"PlanDeletion"> | null;
  /** The plan's members besides its owner, who is implicit (data-model PlanMember). */
  readonly members: readonly RowOf<"PlanMember">[];
  /** The payees' renaming rules (data-model PayeeRenameRule). */
  readonly payeeRenameRules: readonly RowOf<"PayeeRenameRule">[];
  /** Import ids a rejection or deletion blocked, per account (data-model BlockedImportId). */
  readonly blockedImportIds: readonly RowOf<"BlockedImportId">[];
  /** Imported rows folded into live transactions by a match (data-model MatchedPartner). */
  readonly matchedPartners: readonly RowOf<"MatchedPartner">[];
  /** Today in the plan's time zone (FR-014), supplied by the caller; the domain reads no clock. */
  readonly today: IsoDate;
  /**
   * Who acts: a person id, or `migration:ynab:<personId>` for a migration. Set by the server
   * from the authenticated caller, never taken from the client (contracts/actions.md).
   */
  readonly actor: string;
}
