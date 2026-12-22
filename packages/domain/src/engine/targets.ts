import { add, neg, sub, sum, ZERO, type Money } from "../money/money.ts";
import { stepOf } from "../money/precision.ts";
import { ceilMonths, ceilToStep, floorPercent } from "../money/rounding.ts";
import { accountBalances } from "./accountBalances.ts";
import { monthFigures, openedThrough } from "./monthFigures.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import {
  addMonths,
  addMonthsToDate,
  lastDayOf,
  monthOf,
  monthsBetween,
  weekdayCount,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";

/**
 * Target figures (FR-009): research R3 ports the level-A rules of the analysis (doc 03 §6,
 * `goals.py`, 165 of 165 month cells) and YNAB's client (`wrapper.pretty.js:140110-140200`).
 */

type Target = RowOf<"Target">;

/** One month of a target (research R3). */
interface TargetMonth {
  /** The month's due date of a dated target, its repeats rolled forward (R3). */
  readonly dueDate: IsoDate | null;
  /** C: months left in the period, this one included; zero or negative once it has passed. */
  readonly monthsLeft: number;
  /**
   * The amount the month aims at (client `goalEffectiveTargetAmount`): a card's debt for its
   * pay-off target, a weekly target's amount per weekday, else the target's amount.
   */
  readonly goal: Money;
  /** What the month asks for to stay on track (not published by YNAB's API). */
  readonly needThisMonth: Money;
  /** YNAB's `goal_overall_funded`. */
  readonly overallFunded: Money;
  /** YNAB's `goal_overall_left`. */
  readonly overallLeft: Money;
  /** YNAB's `goal_under_funded`, as its API publishes it. */
  readonly underfunded: Money;
  /** YNAB's `goal_percentage_complete`: a floored whole percent, 0..100 (R3). */
  readonly percentageComplete: number;
  /** Months to completion (not published by YNAB's API): C, or ⌈left / assigned⌉ undated (R3). */
  readonly expectedCompletion: number;
}

/** A category's target figures for one month, YNAB's API's first (contracts/functions.md, R3). */
export interface TargetFigures extends TargetMonth {
  /**
   * The month as the apps show it, and auto-assign reads it: in a future month, what is left over
   * waits for a refill's period to begin (Lab L-184); snoozed, nothing is underfunded (Lab L-87).
   */
  readonly apps: TargetMonth;
  /** Snoozed for this month (R4). */
  readonly snoozed: boolean;
}

/** What the month needs from its category's figures (monthFigures). */
interface CategoryState {
  readonly assigned: Money;
  readonly available: Money;
}

/** What the next month's figures take from this one (the level-A `GoalSnapshot`). */
interface Previous {
  readonly available: Money;
  readonly funded: Money;
}

// YNAB's goal_cadence values (API contract; data-model Target.cadence).
const NONE = 0;
export const MONTHLY = 1;
export const WEEKLY = 2;
const YEARLY = 13;
const EVERY_TWO_YEARS = 14;

/**
 * Months between a repeating target's due dates, or 0 when it does not repeat (client
 * `monthsInGoalCadence`; the API's older cadences 3..12 repeat every 2..11 months).
 */
function cadenceMonths(target: Target): number {
  const { cadence } = target;
  const frequency = target.cadenceFrequency ?? 1;
  if (cadence === null || cadence === NONE) return 0;
  if (cadence === MONTHLY) return frequency;
  if (cadence === WEEKLY) return 1;
  if (cadence === YEARLY) return 12 * frequency;
  if (cadence === EVERY_TWO_YEARS) return 24;
  return cadence - 1;
}

/**
 * The due date of the month's period (R3): the stored date is the first; a repeating target's
 * is the first plus whole cadence steps until it is not before the month, each step counted
 * from the first date so a month-end day is not lost to a short month.
 */
export function dueDateIn(target: Target, month: YearMonth): IsoDate | null {
  const first = target.dueDate;
  if (first === null) return null;
  const step = cadenceMonths(target);
  const behind = monthsBetween(monthOf(first), month);
  if (step === 0 || behind <= 0) return first;
  return addMonthsToDate(first, Math.ceil(behind / step) * step);
}

/** The last month of the period (R3): the due month of a dated target, else the month itself. */
function periodEnd(target: Target, month: YearMonth, due: IsoDate | null): YearMonth {
  const undated = target.kind === "monthlySavings" || target.kind === "debtPayment" || due === null;
  return undated ? month : monthOf(due);
}

/**
 * The month from which the period's funding adds up (client `calculateCurrentGoalPeriod`,
 * `wrapper.pretty.js:140276`): the month itself for an undated spending target; the creation
 * month for an undated balance target and until a first due date, however many cadence steps
 * away that is; then the month after the last due date.
 */
function periodStart(target: Target, month: YearMonth, due: IsoDate | null): YearMonth {
  const created = monthOf(target.createdOn);
  const step = cadenceMonths(target);
  if (due === null || target.dueDate === null) return step === 0 ? created : month;
  if (step === 0 || month <= monthOf(target.dueDate)) return created;
  return addMonths(monthOf(due), 1 - step);
}

const max0 = (amount: Money): Money => (amount > 0 ? amount : ZERO);

/** A card's debt at a month's end, for a card's pay-off target; null for any other target. */
type CardDebt = ((month: YearMonth) => Money) | null;

/**
 * The amount a month aims at (R3; client `goalEffectiveTargetAmount`): a card's debt at the
 * month's end for its pay-off target (US1-AS7, Lab L-92: `goal_target` 0, the debt targeted);
 * a weekly target's amount once for each of its weekdays in the month (US1-AS3).
 */
function goalOf(target: Target, month: YearMonth, cardDebt: CardDebt): Money {
  if (cardDebt !== null) return cardDebt(month);
  // In its creation month, only the weekdays from the day it was created (client
  // `calculateGoalWeeksInMonth`; Lab L-91).
  const from = monthOf(target.createdOn) === month ? Number(target.createdOn.slice(8, 10)) : 1;
  return perWeekday(target, month, from);
}

/** A target's amount, once for each of its weekdays in the month from a day when weekly. */
function perWeekday(target: Target, month: YearMonth, fromDay: number): Money {
  if (target.cadence !== WEEKLY || target.day === null) return target.amount;
  return sum(
    Array.from({ length: weekdayCount(month, target.day, fromDay) }, () => target.amount),
    `target ${target.categoryId}`,
  );
}

/**
 * What a target that is not a card's pay-off counts in the month's total of targets: its
 * amount, once for each of its weekdays in the whole month when weekly, its creation day
 * ignored (R4; Lab L-96: L-91 W, created on the 12th, counts all four December Mondays).
 */
export const amountIn = (target: Target, month: YearMonth): Money => perWeekday(target, month, 1);

/**
 * One month of a target (R3; `goals.py` `compute_goal`). `previous` is the month before's
 * funding, and what of its available counts where a period starts.
 */
function monthOfTarget(
  target: Target,
  month: YearMonth,
  cell: CategoryState,
  previous: Previous,
  step: number,
  cardDebt: CardDebt,
): TargetMonth {
  const due = dueDateIn(target, month);
  const end = periodEnd(target, month, due);
  // C, not clipped (R3; analysis §14): zero or negative once a due date has passed.
  const monthsLeft = monthsBetween(month, end) + 1;
  const { assigned, available } = cell;
  const goal = goalOf(target, month, cardDebt);
  const context = `target ${target.categoryId}`;

  // Monthly savings and debt payment, a card's monthly amount included, ask the amount each
  // month and count only this month's assignment, whatever the category holds (R3; US1-AS7,
  // US6-AS4; Lab L-92: a card holding 40 with nothing assigned is 30 underfunded).
  if (target.kind === "monthlySavings" || target.kind === "debtPayment") {
    const left = max0(sub(goal, assigned, context));
    return {
      dueDate: due,
      monthsLeft,
      goal,
      needThisMonth: goal,
      overallFunded: assigned,
      overallLeft: left,
      underfunded: left,
      percentageComplete: floorPercent(assigned, goal),
      expectedCompletion: monthsLeft,
    };
  }

  // Funded: what is assigned this month, plus at the period's first month the money left over,
  // and later the previous month's funded, so what the period set aside keeps counting once
  // spent (Lab L-177, L-182, L-183; client `calculateGoals`, `wrapper.pretty.js:140150-140165`;
  // `goals.py` counts what is left instead). "Set aside another" starts a period from nothing
  // (Lab L-93, L-95).
  const setAside = target.kind === "neededForSpending" && target.wholeAmount;
  const starts = month === periodStart(target, month, due);
  const leftover = setAside ? ZERO : max0(previous.available);
  const funded = add(assigned, starts ? leftover : previous.funded, context);
  const balanceKind = target.kind === "targetBalance" || target.kind === "targetBalanceByDate";
  const left = max0(sub(goal, balanceKind ? available : funded, context));
  // Balance targets measure what the category holds, a card's pay-off what is funded against
  // the debt plus it, the others what is funded (R3).
  const percentageComplete =
    cardDebt !== null
      ? floorPercent(funded, add(left, funded, context))
      : floorPercent(balanceKind ? available : funded, goal);
  if (target.kind === "targetBalance") {
    return {
      dueDate: due,
      monthsLeft,
      goal,
      needThisMonth: ZERO,
      overallFunded: funded,
      overallLeft: left,
      underfunded: ZERO,
      percentageComplete,
      // With no pace to project from, 0 (the analysis's level-A rule; both real plans' months
      // to budget, 38 of 38 such cells, 2026-12-20, T043).
      expectedCompletion: left > 0 && assigned > 0 ? ceilMonths(left, assigned) : 0,
    };
  }
  const weighted =
    target.kind === "neededForSpending"
      ? sub(goal, sub(funded, assigned, context), context)
      : add(sub(goal, available, context), assigned, context);
  const need = monthsLeft > 0 ? max0(ceilToStep(weighted, monthsLeft, step)) : ZERO;
  let underfunded: Money;
  if (monthsLeft <= 0) underfunded = ZERO;
  // Money taken back from a target already met asks only for what it lacks now (client
  // `calculateGoals`; Lab L-186, where `goals.py` tests what is available for both kinds).
  else if (assigned < 0 && weighted < 0) {
    underfunded = left;
  } else underfunded = max0(sub(need, assigned, context));
  return {
    dueDate: due,
    monthsLeft,
    goal,
    needThisMonth: need,
    overallFunded: funded,
    overallLeft: left,
    underfunded,
    percentageComplete,
    expectedCompletion: monthsLeft,
  };
}

/**
 * A target's figures for the month, chained from its creation month so funding carries as R3
 * says.
 */
function figuresOf(
  target: Target,
  month: YearMonth,
  current: YearMonth,
  cellOf: (month: YearMonth) => CategoryState,
  step: number,
  cardDebt: CardDebt,
  snoozed: boolean,
): TargetFigures {
  const created = monthOf(target.createdOn);
  /** The chain, with what is left over counting where a period starts in a month `counts` takes. */
  const chain = (counts: (month: YearMonth) => boolean) => {
    let funded = ZERO;
    for (let m = created; ; m = addMonths(m, 1)) {
      const available = counts(m) ? cellOf(addMonths(m, -1)).available : ZERO;
      const result = monthOfTarget(target, m, cellOf(m), { available, funded }, step, cardDebt);
      if (m >= month) return result;
      funded = result.overallFunded;
    }
  };
  const result = chain(() => true);
  // In the apps, what is left over counts for a refill only once its period has begun (client
  // `goalOverallFunded` and `goalTarget`, `wrapper.pretty.js:145373`; US1-AS8, Lab L-184: an
  // undated 100 with 30 left over asks January 100 in the web app and 70 in the API). What a
  // period already running has set aside counts in both (Lab L-182).
  const apps =
    month > current && target.kind === "neededForSpending" ? chain((m) => m <= current) : result;
  // A snooze silences the target's part in the apps only; the API still publishes it (L-87).
  return { ...result, apps: snoozed ? { ...apps, underfunded: ZERO } : apps, snoozed };
}

/**
 * Every target's figures for a month, keyed by category (contracts/functions.md; FR-008 to
 * FR-010, research R3;
 * [Getting started with targets](https://support.ynab.com/en_us/getting-started-with-targets-ryAEP08xC),
 * [Snooze a target](https://support.ynab.com/en_us/snooze-a-target-HyS4E5rZT); register YR-19,
 * YR-42 to YR-44 and YR-51).
 */
export function targetFigures(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
): Map<string, TargetFigures> {
  const months = new Map(
    monthFigures(openedThrough(facts, month), today).months.map((r) => [r.month, r]),
  );
  const step = stepOf(facts.plan.currencyDecimals);
  const cardOf = new Map(
    facts.categories
      .filter((c) => c.kind === "creditCardPayment" && c.linkedAccountId !== null)
      .map((c) => [c.id, c.linkedAccountId]),
  );
  // Each month-end's balances once, however many card targets read them.
  const balancesAt = new Map<YearMonth, ReturnType<typeof accountBalances>>();
  const debtAt = (account: string, m: YearMonth): Money => {
    let balances = balancesAt.get(m);
    if (balances === undefined) {
      balances = accountBalances(facts, lastDayOf(m));
      balancesAt.set(m, balances);
    }
    const total = balances.get(account)?.total ?? ZERO;
    return total < 0 ? neg(total) : ZERO;
  };
  const snoozed = new Set(
    facts.targetSnoozes.filter((s) => s.month === month).map((s) => s.categoryId),
  );
  // A deleted category shows nowhere in YNAB, and its API gives it only in deltas, flagged
  // deleted: its target has no figures.
  const deleted = new Set(facts.categories.filter((c) => c.deleted).map((c) => c.id));
  const result = new Map<string, TargetFigures>();
  for (const target of facts.targets) {
    if (deleted.has(target.categoryId)) continue;
    // Before its creation month a target has no figures: YNAB's API gives null (US1-AS9; Lab
    // 2026-12-12, L-88 R read in December, created in January; register YR-44).
    if (month < monthOf(target.createdOn)) continue;
    const cellOf = (m: YearMonth): CategoryState => {
      const cell = months.get(m)?.categories.get(target.categoryId);
      return { assigned: cell?.assigned ?? ZERO, available: cell?.available ?? ZERO };
    };
    const card = target.kind === "targetBalanceByDate" ? cardOf.get(target.categoryId) : undefined;
    const cardDebt = card == null ? null : (m: YearMonth) => debtAt(card, m);
    result.set(
      target.categoryId,
      figuresOf(
        target,
        month,
        monthOf(today),
        cellOf,
        step,
        cardDebt,
        snoozed.has(target.categoryId),
      ),
    );
  }
  return result;
}
