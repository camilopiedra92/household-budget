import type { RowOf } from "../ontology/objects.ts";
import { addDays, addMonths, dayIn, monthOf, type IsoDate } from "../time/time.ts";

type Schedule = RowOf<"ScheduledTransaction">;
type Frequency = Schedule["frequency"];

// Research R5 (client `wrapper.pretty.js:144512-144588`; Scheduled Transactions article):
// day steps add days to the previous date; month steps land on the anchor's day, clamped to the
// month's end, so a schedule on the 31st returns to it (register YR-39, Lab L-80); year steps add
// years to the previous date, so 29 February stays on the 28th from its first common year on.
const dayStep: Partial<Record<Frequency, number>> = {
  daily: 1,
  weekly: 7,
  everyOtherWeek: 14,
  every4Weeks: 28,
};
const monthStep: Partial<Record<Frequency, number>> = {
  monthly: 1,
  everyOtherMonth: 2,
  every3Months: 3,
  every4Months: 4,
  twiceAYear: 6,
};
const yearStep: Partial<Record<Frequency, number>> = { yearly: 1, everyOtherYear: 2 };

const dayOf = (date: IsoDate) => Number(date.slice(8, 10));

/**
 * Twice a month (research R5): the anchor's day and 15 days later, or, for an anchor after the
 * 15th, 15 days before it and its day; the later day is clamped to the month's end.
 */
function twiceAMonthAfter(anchor: IsoDate, date: IsoDate): IsoDate {
  const early = dayOf(anchor) > 15 ? dayOf(anchor) - 15 : dayOf(anchor);
  const month = monthOf(date);
  const late = dayIn(month, early + 15);
  // Every occurrence is the early or the late day: the anchor is one of them (L-98).
  if (date < late) return late;
  return dayIn(addMonths(month, 1), early);
}

/** The occurrence that follows one on a schedule's dates, or null for a one-off schedule. */
function following(schedule: Schedule, date: IsoDate): IsoDate | null {
  const { frequency } = schedule;
  const days = dayStep[frequency];
  if (days !== undefined) return addDays(date, days);
  const months = monthStep[frequency];
  if (months !== undefined)
    return dayIn(addMonths(monthOf(date), months), dayOf(schedule.dateFirst));
  const years = yearStep[frequency];
  if (years !== undefined) return dayIn(addMonths(monthOf(date), 12 * years), dayOf(date));
  if (frequency === "twiceAMonth") return twiceAMonthAfter(schedule.dateFirst, date);
  return null;
}

/** The first occurrence after a date, from the schedule's next date on, or none (FR-004). */
export function nextDate(schedule: Schedule, after: IsoDate): IsoDate | null {
  let date: IsoDate | null = schedule.dateNext;
  while (date !== null && date <= after) date = following(schedule, date);
  return date;
}

/** Every occurrence from the schedule's next date on that falls within a range (FR-004). */
export function occurrences(schedule: Schedule, from: IsoDate, to: IsoDate): IsoDate[] {
  const found: IsoDate[] = [];
  for (let date: IsoDate | null = schedule.dateNext; date !== null && date <= to;) {
    if (date >= from) found.push(date);
    date = following(schedule, date);
  }
  return found;
}
