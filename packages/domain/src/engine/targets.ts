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

/** A category's target figures for one month (contracts/functions.md, research R3). */
export interface TargetFigures {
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
  /** Underfunded as the apps show it: a future month ignores funding from before it (R3). */
  readonly appsUnderfunded: Money;
  /** YNAB's `goal_percentage_complete`: a floored whole percent, 0..100 (R3). */
  readonly percentageComplete: number;
  /** Months to completion (not published by YNAB's API): C, or ⌈left / assigned⌉ undated (R3). */
  readonly expectedCompletion: number;
  /** Snoozed for this month: the apps' underfunded is 0, the API's keeps it (R4, Lab L-87). */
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

/** The period's first month (R3): the month itself, or the creation month once a date has passed. */
function periodStart(target: Target, month: YearMonth, end: YearMonth): YearMonth {
  return end >= month ? month : monthOf(target.createdOn);
}

/**
 * Whether the month begins a new period of the target (Lab L-93): every month for an undated
 * target, else the creation month or a month whose due date differs from the month before's,
 * that is, the month after a due date. A first period runs from creation to the first due date,
 * however many cadence steps that is (review of 66f7e05).
 */
function beginsPeriod(target: Target, month: YearMonth, due: IsoDate | null): boolean {
  if (due === null || month === monthOf(target.createdOn)) return true;
  return dueDateIn(target, addMonths(month, -1)) !== due;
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
 * available and funded; null where no earlier funding may count.
 */
function monthOfTarget(
  target: Target,
  month: YearMonth,
  cell: CategoryState,
  previous: Previous | null,
  step: number,
  cardDebt: CardDebt,
): Omit<TargetFigures, "appsUnderfunded" | "snoozed"> {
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
  // and later the previous month's funded. "Set aside another" ignores the leftover only where a
  // period starts; within a dated period its funding carries (R3; Lab L-93: 50 set aside in
  // December toward a yearly 600 left January 550 over 11 months, 50.00, where goals.py, which
  // never carries for it, asks 54.55).
  let funded = assigned;
  if (previous !== null) {
    const setAside = target.kind === "neededForSpending" && target.wholeAmount;
    let carried: Money;
    if (setAside) carried = beginsPeriod(target, month, due) ? ZERO : previous.funded;
    else
      carried =
        month === periodStart(target, month, end) ? max0(previous.available) : previous.funded;
    funded = add(funded, carried, context);
  }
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
  // An unassigned surplus (assigned < 0 and goal − available + assigned < 0) asks only for
  // what the target lacks (R3; goals.py tests this one expression for both kinds).
  else if (assigned < 0 && add(sub(goal, available, context), assigned, context) < 0) {
    underfunded = max0(
      sub(goal, target.kind === "targetBalanceByDate" ? available : funded, context),
    );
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
 * says. The apps' underfunded ignores funding from before a future month (API contract's note
 * on `goal_under_funded`; US1-AS8).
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
  let previous: Previous = {
    available: cellOf(addMonths(created, -1)).available,
    funded: ZERO,
  };
  let result = monthOfTarget(target, created, cellOf(created), previous, step, cardDebt);
  for (let m = created; m < month;) {
    previous = { available: cellOf(m).available, funded: result.overallFunded };
    m = addMonths(m, 1);
    result = monthOfTarget(target, m, cellOf(m), previous, step, cardDebt);
  }
  // A refill viewed in a future month asks its full amount in the apps (US1-AS8); a "set aside
  // another" keeps what its period has set aside so far (Lab L-93: the web app's January asks
  // 50.00 of the 550 left, as the API does).
  const ignoresEarlier =
    month > current && target.kind === "neededForSpending" && !target.wholeAmount;
  const apps = ignoresEarlier
    ? monthOfTarget(target, month, cellOf(month), null, step, cardDebt)
    : result;
  // A snooze silences the target's part in the apps only; the API still publishes it (L-87).
  return { ...result, appsUnderfunded: snoozed ? ZERO : apps.underfunded, snoozed };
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
