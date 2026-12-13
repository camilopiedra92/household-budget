import { ZERO, type Money } from "../money/money.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import {
  addMonthsToDate,
  monthOf,
  monthsBetween,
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
  readonly needThisMonth: Money;
}

// YNAB's goal_cadence values (API contract; data-model Target.cadence).
const NONE = 0;
const MONTHLY = 1;
const WEEKLY = 2;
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
function dueDateIn(target: Target, month: YearMonth): IsoDate | null {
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

function figuresOf(target: Target, month: YearMonth): TargetFigures {
  const due = dueDateIn(target, month);
  // C, not clipped (R3; analysis §14): zero or negative once a due date has passed.
  const monthsLeft = monthsBetween(month, periodEnd(target, month, due)) + 1;
  return { dueDate: due, monthsLeft, needThisMonth: ZERO };
}

/** Every target's figures for a month, keyed by category (contracts/functions.md). */
export function targetFigures(
  facts: PlanFacts,
  _today: IsoDate,
  month: YearMonth,
): Map<string, TargetFigures> {
  return new Map(facts.targets.map((t) => [t.categoryId, figuresOf(t, month)]));
}
