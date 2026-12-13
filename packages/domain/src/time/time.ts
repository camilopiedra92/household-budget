declare const isoDateBrand: unique symbol;
declare const yearMonthBrand: unique symbol;

/** A calendar date `YYYY-MM-DD` with no time or zone (research R3). Orders lexicographically. */
export type IsoDate = string & { readonly [isoDateBrand]: true };
/** A calendar month `YYYY-MM`. Orders lexicographically. */
export type YearMonth = string & { readonly [yearMonthBrand]: true };

export class InvalidDate extends Error {
  override readonly name = "InvalidDate";
}

const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number): number =>
  month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
const pad = (n: number, width: number): string => String(n).padStart(width, "0");

export function isoDate(text: string): IsoDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const [year, month, day] = match ? match.slice(1).map(Number) : [];
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysIn(year, month)
  ) {
    throw new InvalidDate(`not a calendar date: ${text}`);
  }
  return text as IsoDate;
}

export function yearMonth(text: string): YearMonth {
  const match = /^(\d{4})-(\d{2})$/.exec(text);
  const month = match ? Number(match[2]) : 0;
  if (month < 1 || month > 12) throw new InvalidDate(`not a calendar month: ${text}`);
  return text as YearMonth;
}

export function monthOf(date: IsoDate): YearMonth {
  return date.slice(0, 7) as YearMonth;
}

const index = (month: YearMonth): number =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

export function addMonths(month: YearMonth, count: number): YearMonth {
  const target = index(month) + count;
  return `${pad(Math.floor(target / 12), 4)}-${pad((target % 12) + 1, 2)}` as YearMonth;
}

/** How many months `to` is after `from` (negative when before). */
export function monthsBetween(from: YearMonth, to: YearMonth): number {
  return index(to) - index(from);
}

/** A month's last day: a card's debt at the month's end is its balance then (research R3). */
export function lastDayOf(month: YearMonth): IsoDate {
  return `${month}-${pad(daysIn(Number(month.slice(0, 4)), Number(month.slice(5, 7))), 2)}` as IsoDate;
}

/** The date `count` months later (or earlier), its day clamped to that month's last day. */
export function addMonthsToDate(date: IsoDate, count: number): IsoDate {
  const month = addMonths(monthOf(date), count);
  const year = Number(month.slice(0, 4));
  const day = Math.min(Number(date.slice(8, 10)), daysIn(year, Number(month.slice(5, 7))));
  return `${month}-${pad(day, 2)}` as IsoDate;
}

/** Days from 1970-01-01 to a civil date (Howard Hinnant's days_from_civil), no Date object. */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * How many days of a month fall on a weekday (0 = Sunday … 6 = Saturday), from `fromDay` on,
 * that day included: a weekly target needs its amount once per such day, and in its creation
 * month only from the day it was created (research R3, Lab L-91).
 */
export function weekdayCount(month: YearMonth, weekday: number, fromDay = 1): number {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw new RangeError(`weekday must be 0–6, got ${String(weekday)}`);
  }
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  // 1970-01-01 was a Thursday (4).
  const firstWeekday = (((daysFromCivil(year, monthNumber, 1) + 4) % 7) + 7) % 7;
  const offset = (weekday - firstWeekday + 7) % 7;
  const total = Math.floor((daysIn(year, monthNumber) - 1 - offset) / 7) + 1;
  const before = Math.ceil(Math.max(0, fromDay - 1 - offset) / 7);
  return Math.max(0, total - before);
}
