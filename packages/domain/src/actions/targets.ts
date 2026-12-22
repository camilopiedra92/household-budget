import * as z from "zod";
import { money } from "../money/money.ts";
import { fitsStep } from "../money/precision.ts";
import { f } from "../ontology/fields.ts";
import { loanAccountTypes, targetKinds, type PlanState, type RowOf } from "../ontology/objects.ts";
import { monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";

type Target = RowOf<"Target">;
type Kind = Target["kind"];

const invalid = (message: string): ActionError => ({ code: "target.invalid", message });
const wrongCategory = (message: string): ActionError => ({ code: "target.category", message });

// YNAB's goal_cadence values (API contract; research R2).
const NONE = 0;
const MONTHLY = 1;
const WEEKLY = 2;
const YEARLY = 13;
/** Every 2..11 months (3..12) and every 2 years (14): the API's older cadences, which today's editor no longer writes. */
const isLegacyCadence = (cadence: number) => (cadence >= 3 && cadence <= 12) || cadence === 14;

const setTargetInput = z.object({
  categoryId: f.id().schema,
  kind: z.enum(targetKinds),
  amount: z.number(),
  cadence: z.int().nullish(),
  cadenceFrequency: z.int().nullish(),
  day: z.int().nullish(),
  dueDate: f.date().schema.nullish(),
  /** true "set aside another", false "refill up to"; spending targets only. */
  wholeAmount: z.boolean().nullish(),
  /**
   * The month the person is viewing when they set it, from which a new or reset target takes
   * its creation date (creationDate).
   */
  month: f.month().schema,
  /** YNAB's `goal_creation_month`, a date; only a migration gives it (Lab L-91). */
  createdOn: f.date().schema.optional(),
});
type SetTargetInput = z.infer<typeof setTargetInput>;

/** The loan a category pays, if any (Loan Accounts article; data-model Category.linkedAccountId). */
function paysLoan(state: PlanState, category: RowOf<"Category">): boolean {
  const account = state.accounts.find((a) => a.id === category.linkedAccountId);
  return account !== undefined && loanAccountTypes.includes(account.type);
}

/**
 * Which targets a category may hold (FR-012; research R2's table): none on Ready to Assign or
 * Uncategorized, a card's two targets on its payment category, a debt payment on a loan's.
 */
function checkCategory(state: PlanState, input: SetTargetInput): ActionError | null {
  const missing = checkRef(state.categories, input.categoryId, state.plan.id, "Category");
  if (missing) return missing;
  const category = state.categories.find((c) => c.id === input.categoryId);
  if (category === undefined || category.deleted) {
    return { code: "ref.missing", message: "the category is deleted" };
  }
  if (category.kind === "readyToAssignInflow" || category.kind === "uncategorized") {
    return wrongCategory("Ready to Assign and Uncategorized hold no target");
  }
  if (category.kind === "creditCardPayment") {
    return input.kind === "monthlySavings" || input.kind === "targetBalanceByDate"
      ? null
      : wrongCategory(
          "a card payment category pays a monthly amount or pays the card off by a date",
        );
  }
  const loan = paysLoan(state, category);
  const debt = input.kind === "debtPayment";
  // YNAB links a loan's category to its loan (client `debtAccountId`), but its public API does
  // not publish the link: a migration keeps a debt target where YNAB holds it, unlinked, and any
  // target on a category paired here since (feature 004, FR-004), or a later run would stop.
  if ((debt || loan) && isMigration(state.actor)) return null;
  if (loan !== debt) {
    return wrongCategory("a loan's category holds a debt payment target, and only it does");
  }
  return null;
}

/** A card's pay-off target: its target is the card's debt, so its amount is kept as given (R3). */
const isCardPayOff = (state: PlanState, input: SetTargetInput) =>
  input.kind === "targetBalanceByDate" &&
  state.categories.find((c) => c.id === input.categoryId)?.kind === "creditCardPayment";

function checkAmount(state: PlanState, input: SetTargetInput): ActionError | null {
  if (!Number.isSafeInteger(input.amount)) {
    return {
      code: "amount.unsafe",
      message: "the amount is not a safe integer number of milliunits",
    };
  }
  if (!fitsStep(money(input.amount), state.plan.currencyDecimals)) {
    return { code: "amount.precision", message: "the amount does not fit the plan's precision" };
  }
  // A weekly target sums its amount over up to five weekdays a month (review B3).
  if (input.cadence === WEEKLY && !Number.isSafeInteger(input.amount * 5)) {
    return { code: "amount.unsafe", message: "five weeks of this amount leave the safe range" };
  }
  const floor = isCardPayOff(state, input) ? 0 : 1;
  return input.amount < floor ? invalid("a target needs a positive amount") : null;
}

/**
 * The cadence and frequency as YNAB holds them (R2's table; the real plans and Lab L-91, L-92):
 * monthly savings and debt payment as monthly every month, a repeating spending target's
 * frequency 1 when left out, a target that does not repeat and a balance target with none
 * (review B2; Lab L-93).
 */
function asYnabHolds(input: SetTargetInput): SetTargetInput {
  if (input.kind === "monthlySavings" || input.kind === "debtPayment") {
    return { ...input, cadence: MONTHLY, cadenceFrequency: 1 };
  }
  // A target that does not repeat has no frequency (Lab L-93); every other cadence has one.
  if (input.kind === "neededForSpending" && input.cadence !== NONE)
    return { ...input, cadenceFrequency: input.cadenceFrequency ?? 1 };
  return input;
}

/** A spending target's cadence, day and date, as YNAB's editor writes them (R2's table). */
function checkSpending(input: SetTargetInput, migration: boolean): ActionError | null {
  const { cadence, day } = input;
  const frequency = input.cadenceFrequency ?? 1;
  const dated = input.dueDate != null;
  if (cadence == null) return invalid("a spending target needs a cadence");
  if (input.wholeAmount == null) {
    return invalid("a spending target either sets aside another or refills up to");
  }
  if (cadence < NONE || cadence > 14) return invalid("the cadence is out of range (0..14)");
  // A migration keeps what YNAB holds (contracts/actions.md); a person gets only what the editor writes.
  if (isLegacyCadence(cadence) && !migration) {
    return invalid("YNAB's editor no longer offers this cadence");
  }
  if (cadence === WEEKLY) {
    if (frequency !== 1) return invalid("a weekly target repeats every week");
    if (dated) return invalid("a weekly target has no date");
    return day == null || day < 0 || day > 6
      ? invalid("a weekly target needs a weekday 0..6")
      : null;
  }
  if (day != null && (cadence !== MONTHLY || dated)) {
    return invalid("only a weekly or an undated monthly target has a day");
  }
  if (day != null && (day < 1 || day > 31)) return invalid("the day of the month is out of range");
  if (cadence === MONTHLY && (frequency < 1 || frequency > 11)) {
    return invalid("a monthly cadence repeats every 1 to 11 months");
  }
  if (cadence === MONTHLY && frequency > 1 && !dated) {
    return invalid("a target repeating every few months needs a date");
  }
  if (cadence === YEARLY && (frequency < 1 || frequency > 2)) {
    return invalid("a yearly cadence repeats every 1 or 2 years");
  }
  if (cadence === YEARLY && !dated && !migration) return invalid("a yearly target needs a date");
  // YNAB holds frequency 1 with every cadence but the custom repeats (R2's table; the real
  // plans and Lab L-91, L-92): anything else is a row the ontology refuses (review B1).
  if (cadence === NONE && input.cadenceFrequency != null) {
    return invalid("a target that does not repeat has no frequency");
  }
  if (frequency < 1) return invalid("a frequency is at least 1");
  if (cadence === NONE && !dated) return invalid("a target that does not repeat needs a date");
  return null;
}

function checkOtherKind(input: SetTargetInput): ActionError | null {
  const { kind, cadence, day } = input;
  const dated = input.dueDate != null;
  if (input.wholeAmount === true) return invalid("only a spending target sets aside another");
  if (kind === "targetBalance" || kind === "targetBalanceByDate") {
    if (cadence != null || input.cadenceFrequency != null || day != null) {
      return invalid("a balance target has no cadence or day");
    }
    if (kind === "targetBalance" && dated)
      return invalid("a balance target with a date is by date");
    if (kind === "targetBalanceByDate" && !dated)
      return invalid("a balance-by-date target needs a date");
    return null;
  }
  if (dated) return invalid("a monthly savings or debt payment target has no date");
  if (cadence != null && cadence !== MONTHLY) return invalid("this target repeats monthly");
  if (input.cadenceFrequency != null && input.cadenceFrequency !== 1) {
    return invalid("this target repeats every month");
  }
  if (kind === "monthlySavings" && day != null)
    return invalid("a monthly savings target has no day");
  if (day != null && (day < 1 || day > 31)) return invalid("the day of the month is out of range");
  return null;
}

/**
 * The creation date a change leaves, as YNAB's client decides it (`determineNewGoalCreatedOn`
 * and `shouldUseOriginalGoalCreatedOn`, `wrapper.pretty.js:148648-148667`; Lab L-85, L-91;
 * register YR-44). A kept edit keeps the original date; otherwise the target takes the viewed
 * month's first day, or today for a weekly target set in the current month. It assumes the
 * client's `isCompatibleWithNewTargetConfig`, true for every target today's editor writes.
 */
function creationDate(state: PlanState, prior: Target | undefined, next: SetTargetInput): IsoDate {
  const migration = isMigration(state.actor);
  if (migration) return next.createdOn ?? firstDayOf(next.month);
  const fresh =
    next.cadence === WEEKLY && next.month === monthOf(state.today)
      ? state.today
      : firstDayOf(next.month);
  if (prior === undefined || next.month < monthOf(prior.createdOn)) return fresh;
  const bothSpending = prior.kind === "neededForSpending" && next.kind === "neededForSpending";
  const staysDated = prior.dueDate !== null && next.dueDate != null;
  const staysWeekly = prior.cadence === WEEKLY && next.cadence === WEEKLY;
  const sameUndated =
    (prior.kind === "neededForSpending" || prior.kind === "monthlySavings") &&
    next.kind === "neededForSpending" &&
    prior.dueDate === null &&
    next.dueDate == null &&
    prior.cadence === next.cadence &&
    prior.amount === next.amount;
  return (bothSpending && (staysDated || staysWeekly)) || sameUndated ? prior.createdOn : fresh;
}

const firstDayOf = (month: YearMonth): IsoDate => `${month}-01` as IsoDate;

const sameTarget = (a: Target, b: Target) =>
  (Object.keys(a) as (keyof Target)[]).every((key) => a[key] === b[key]);

/** Sets the category's one target, replacing any (FR-008, research R2). */
export const setTarget = defineAction<PlanState, SetTargetInput>({
  name: "setTarget",
  input: setTargetInput,
  preconditions: (state, input) => {
    const migration = isMigration(state.actor);
    if (input.createdOn !== undefined && !migration) {
      return migrationOnly("gives a target's creation date");
    }
    return (
      checkCategory(state, input) ??
      (input.kind === "neededForSpending"
        ? checkSpending(input, migration)
        : checkOtherKind(input)) ??
      checkAmount(state, input)
    );
  },
  apply: (state, raw) => {
    const prior = state.targets.find((t) => t.categoryId === raw.categoryId);
    const input = asYnabHolds(raw);
    const row: Target = {
      categoryId: input.categoryId,
      planId: state.plan.id,
      kind: input.kind satisfies Kind,
      amount: money(input.amount),
      cadence: input.cadence ?? null,
      cadenceFrequency: input.cadenceFrequency ?? null,
      day: input.day ?? null,
      dueDate: input.dueDate ?? null,
      wholeAmount: input.wholeAmount ?? false,
      createdOn: creationDate(state, prior, input),
    };
    if (prior !== undefined && sameTarget(prior, row)) return [];
    return [{ op: prior === undefined ? "insert" : "update", type: "Target", row }];
  },
});

const removeTargetInput = z.object({ categoryId: f.id().schema });
type RemoveTargetInput = z.infer<typeof removeTargetInput>;

/** Removes the category's target and its snoozes (contracts/actions.md). */
export const removeTarget = defineAction<PlanState, RemoveTargetInput>({
  name: "removeTarget",
  input: removeTargetInput,
  preconditions: (state, input) =>
    state.targets.some((t) => t.categoryId === input.categoryId && t.planId === state.plan.id)
      ? null
      : { code: "ref.missing", message: `no Target on category ${input.categoryId}` },
  apply: (state, input): FactChange[] => [
    { op: "delete", type: "Target", key: { categoryId: input.categoryId } },
    ...state.targetSnoozes
      .filter((s) => s.categoryId === input.categoryId)
      .map((s): FactChange => ({
        op: "delete",
        type: "TargetSnooze",
        key: { categoryId: s.categoryId, month: s.month },
      })),
  ],
});

const snoozeTargetInput = z.discriminatedUnion("snoozed", [
  z.object({
    categoryId: f.id().schema,
    /** The month the person is viewing; a migration gives the month of YNAB's `goal_snoozed_at`. */
    month: f.month().schema,
    snoozed: z.literal(true),
    /** YNAB's `goal_snoozed_at`, stamped by the client as `movedAt` is. */
    snoozedAt: f.timestamp().schema,
  }),
  z.object({ categoryId: f.id().schema, month: f.month().schema, snoozed: z.literal(false) }),
]);
type SnoozeTargetInput = z.infer<typeof snoozeTargetInput>;

const cannotSnooze = (message: string): ActionError => ({ code: "target.snooze", message });

/**
 * Snoozes a target for one month, or wakes it (FR-010; research R4; Snooze a Target article;
 * Lab L-87). A person snoozes only the current month, a migration any month YNAB holds; never a
 * card's target, and only a target valid that month (it exists and was created by then).
 */
export const snoozeTarget = defineAction<PlanState, SnoozeTargetInput>({
  name: "snoozeTarget",
  input: snoozeTargetInput,
  preconditions: (state, input) => {
    if (!isMigration(state.actor) && input.month !== monthOf(state.today)) {
      return cannotSnooze(`only the current month can be snoozed, not ${input.month}`);
    }
    const category = state.categories.find((c) => c.id === input.categoryId);
    if (category?.kind === "creditCardPayment") {
      return cannotSnooze("a credit card payment target cannot be snoozed");
    }
    const held = state.targets.find(
      (t) => t.categoryId === input.categoryId && t.planId === state.plan.id,
    );
    const notValid = cannotSnooze(
      `category ${input.categoryId} has no target valid in ${input.month}`,
    );
    if (held === undefined) return notValid;
    // An edit resets YNAB's creation date but keeps earlier months' snoozes (real plan,
    // 2026-12-20): a migration carries them as YNAB holds them.
    if (!isMigration(state.actor) && monthOf(held.createdOn) > input.month) return notValid;
    return null;
  },
  apply: (state, input): FactChange[] => {
    const key = { categoryId: input.categoryId, month: input.month };
    const existing = state.targetSnoozes.some(
      (s) => s.categoryId === input.categoryId && s.month === input.month,
    );
    if (!input.snoozed) return existing ? [{ op: "delete", type: "TargetSnooze", key }] : [];
    // A snooze already there keeps its first time: replaying or snoozing twice writes nothing.
    if (existing) return [];
    const row = { planId: state.plan.id, ...key, snoozedAt: input.snoozedAt };
    return [{ op: "insert", type: "TargetSnooze", row }];
  },
});

const setExpectedIncomeInput = z.object({
  month: f.month().schema,
  amount: f.nonNegativeMoney().schema,
});
type SetExpectedIncomeInput = z.infer<typeof setExpectedIncomeInput>;

/**
 * Records the household's expected income for a month, 0 removing it (FR-011; research R4).
 * It is a note beside Cost to Be Me and never enters Ready to Assign.
 */
export const setExpectedIncome = defineAction<PlanState, SetExpectedIncomeInput>({
  name: "setExpectedIncome",
  input: setExpectedIncomeInput,
  preconditions: (state, input) =>
    fitsStep(money(input.amount), state.plan.currencyDecimals)
      ? null
      : { code: "amount.precision", message: "the amount does not fit the plan's precision" },
  apply: (state, input): FactChange[] => {
    const key = { planId: state.plan.id, month: input.month };
    const existing = state.expectedIncomes.find(
      (e) => e.planId === state.plan.id && e.month === input.month,
    );
    if (input.amount === 0) {
      return existing === undefined ? [] : [{ op: "delete", type: "ExpectedIncome", key }];
    }
    if (existing?.amount === input.amount) return [];
    const row = { ...key, amount: money(input.amount) };
    return [{ op: existing === undefined ? "insert" : "update", type: "ExpectedIncome", row }];
  },
});
