import type { RowOf } from "../ontology/objects.ts";
import {
  addDays,
  dayIn,
  daysBetween,
  lastDayOf,
  weekdayOf,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";
import { dueDateIn, MONTHLY, WEEKLY } from "./targets.ts";

/** The weekday a weekly target without a day falls on (client default 6). */
export const SATURDAY = 6;

/** The first day on or after `date` that falls on a weekday (client `nextDayOfWeek`). */
const nextWeekday = (date: IsoDate, weekday: number): IsoDate =>
  addDays(date, (weekday - weekdayOf(date) + 7) % 7);

/**
 * The last day a target's current period needs its money by (client
 * `calculateCurrentGoalPeriod`'s `goalFinishDate`, `wrapper.pretty.js:140275`), counted from
 * `from`: the month's end for monthly savings; a monthly target's day, else the month's end;
 * an undated weekly target's next weekday; a dated one's due date rolled forward, by whole
 * cadences of weeks for a weekly one; an undated one the month's first day. Register YR-19 and
 * YR-45: auto-assign orders by it, as Lab L-90 observed (A and D before B, by date).
 */
export function neededBy(target: RowOf<"Target">, month: YearMonth, from: IsoDate): IsoDate {
  const first = dayIn(month, 1);
  const last = lastDayOf(month);
  const { day, dueDate } = target;
  if (target.kind === "monthlySavings") return last;
  if (target.kind === "debtPayment" || (target.cadence === MONTHLY && dueDate === null))
    return day !== null && dayIn(month, day) < last ? dayIn(month, day) : last;
  if (target.cadence === WEEKLY && dueDate === null) {
    const next = nextWeekday(from, day ?? SATURDAY);
    return next < last ? next : last;
  }
  if (dueDate === null) return first;
  if (target.cadence === WEEKLY && (first > dueDate || from > dueDate)) {
    const next = nextWeekday(from, weekdayOf(dueDate));
    const weeks = Math.floor(Math.abs(daysBetween(dueDate, next)) / 7);
    return addDays(next, 7 * (weeks % (target.cadenceFrequency ?? 1)));
  }
  return dueDateIn(target, month) ?? dueDate;
}
