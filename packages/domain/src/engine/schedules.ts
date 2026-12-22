import { add, neg, ZERO, type Money } from "../money/money.ts";
import { isOnBudget, type PlanFacts, type RowOf } from "../ontology/objects.ts";
import {
  addDays,
  addMonths,
  addMonthsToDate,
  dayIn,
  monthOf,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";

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
 * Twice a month (research R5; register YR-54, Lab L-99): the anchor's day and 15 days later, or,
 * for an anchor after the 15th, 15 days before it and its day; the later day is clamped to the
 * month's end. The analysis's anchor + 15 differs, and YNAB agrees with this rule.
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

export interface Upcoming {
  /** The signed sum of the occurrences' amounts, as YNAB's `upcoming_transactions`. */
  readonly amount: Money;
  readonly count: number;
  readonly firstDate: IsoDate;
}

/**
 * Per category, the occurrences after today that fall in a month (FR-005, research R5): their
 * amount, count and first date, YNAB's `upcoming_transactions`, `_count` and `_first_date`
 * (register YR-23; analysis level A, 1,119 of 1,119). A one-off schedule counts (C-13), and so
 * does one on a hidden category, but not one in a closed account (C-14; both Lab L-100). A split
 * counts each part in its own category; a line with no category counts nowhere. Upcoming
 * occurrences change no other figure.
 */
export function upcoming(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
): ReadonlyMap<string, Upcoming> {
  const first = dayIn(month, 1);
  const from = first > today ? first : addDays(today, 1);
  const to = dayIn(month, 31);
  const onBudget = new Set(facts.accounts.filter((a) => isOnBudget(a.type)).map((a) => a.id));
  const closed = new Set(facts.accounts.filter((a) => a.closed).map((a) => a.id));
  const found = new Map<string, Upcoming>();
  for (const schedule of facts.scheduledTransactions) {
    if (closed.has(schedule.accountId)) continue;
    const parts = facts.scheduledSubtransactions.filter(
      (p) => p.scheduledTransactionId === schedule.id,
    );
    // A line kept on a tracking account carries its budget side's category, and that side moves
    // the opposite amount (FR-015): count what the category will see.
    const budgetSide = onBudget.has(schedule.accountId);
    const lines = (parts.length > 0 ? parts : [schedule]).flatMap(({ categoryId, amount }) =>
      categoryId === null
        ? []
        : [{ category: categoryId, amount: budgetSide ? amount : neg(amount) }],
    );
    for (const date of occurrences(schedule, from, to)) {
      for (const { category, amount } of lines) {
        const held = found.get(category);
        found.set(category, {
          amount: add(held?.amount ?? ZERO, amount),
          count: (held?.count ?? 0) + 1,
          firstDate: held === undefined || date < held.firstDate ? date : held.firstDate,
        });
      }
    }
  }
  return found;
}

export interface Due {
  readonly scheduledTransactionId: string;
  readonly date: IsoDate;
  /** Too overdue to enter (`isTooOverdue`): YNAB skips it and moves the schedule on (FR-006). */
  readonly skip: boolean;
}

/**
 * Whether an occurrence is more than 12 whole months before today, days beyond a whole month not
 * counted: YNAB enters one 12 months and 29 days old (client `fireAllPending`,
 * `wrapper.pretty.js:144603`, whose `monthsApart` is a truncated difference; register YR-55).
 */
export const isTooOverdue = (date: IsoDate, today: IsoDate): boolean =>
  addMonthsToDate(date, 13) <= today;

/**
 * The occurrences on or before today still to enter, oldest first, in open accounts only
 * (FR-006, research R6; Scheduled Transactions article; register YR-55). Each is entered, or skipped, through
 * the Action enterScheduledOccurrence, which moves the schedule's next date on.
 */
export function dueOccurrences(facts: PlanFacts, today: IsoDate): Due[] {
  const open = new Set(facts.accounts.filter((a) => !a.closed).map((a) => a.id));
  return facts.scheduledTransactions
    .filter((schedule) => open.has(schedule.accountId))
    .flatMap((schedule) =>
      occurrences(schedule, schedule.dateNext, today).map((date) => ({
        scheduledTransactionId: schedule.id,
        date,
        skip: isTooOverdue(date, today),
      })),
    )
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
