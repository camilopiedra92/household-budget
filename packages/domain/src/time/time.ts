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

/** Civil date from days since 1970-01-01, the inverse of daysFromCivil (Howard Hinnant). */
function civilFromDays(days: number): IsoDate {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` as IsoDate;
}

/** The date `count` days later (or earlier). */
export function addDays(date: IsoDate, count: number): IsoDate {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return civilFromDays(daysFromCivil(year, month, day) + count);
}

/** A day of a month, clamped to the month's last day (the 31st is the 30th in April). */
export function dayIn(month: YearMonth, day: number): IsoDate {
  const last = daysIn(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
  return `${month}-${pad(Math.min(day, last), 2)}` as IsoDate;
}

/** Days from one date to another, negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const days = (date: IsoDate) => {
    const [year, month, day] = date.split("-").map(Number) as [number, number, number];
    return daysFromCivil(year, month, day);
  };
  return days(to) - days(from);
}

/** A date's weekday, 0 = Sunday … 6 = Saturday, as YNAB's `goal_day` counts them. */
export function weekdayOf(date: IsoDate): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  // 1970-01-01 was a Thursday (4).
  return (((daysFromCivil(year, month, day) + 4) % 7) + 7) % 7;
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
  const firstWeekday = weekdayOf(dayIn(month, 1));
  const offset = (weekday - firstWeekday + 7) % 7;
  const total = Math.floor((daysIn(year, monthNumber) - 1 - offset) / 7) + 1;
  const before = Math.ceil(Math.max(0, fromDay - 1 - offset) / 7);
  return Math.max(0, total - before);
}

const timestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:Z|([+-])(\d{2}):?(\d{2}))$/;
const dayMs = 86_400_000;

/**
 * An ISO 8601 time with an offset, written as UTC with milliseconds and `Z`, the form the store
 * reads back: one instant, one spelling. Digits past the millisecond are dropped, as the platform
 * does. Pure arithmetic, no Date object (constitution IV).
 */
export function utcTimestamp(text: string): string {
  const match = timestampPattern.exec(text);
  if (match === null) throw new Error(`not an ISO 8601 time with an offset: ${text}`);
  const [, y, mo, d, h, mi, sec, fraction, sign, offH, offM] = match;
  const offset =
    sign === undefined ? 0 : (sign === "-" ? -1 : 1) * (Number(offH) * 60 + Number(offM));
  const millis = Number((fraction ?? "").padEnd(3, "0").slice(0, 3));
  const total =
    daysFromCivil(Number(y), Number(mo), Number(d)) * dayMs +
    (Number(h) * 60 + Number(mi) - offset) * 60_000 +
    Number(sec ?? "0") * 1000 +
    millis;
  const days = Math.floor(total / dayMs);
  const rest = total - days * dayMs;
  const time = [
    pad(Math.floor(rest / 3_600_000), 2),
    pad(Math.floor(rest / 60_000) % 60, 2),
    pad(Math.floor(rest / 1000) % 60, 2),
  ].join(":");
  return `${civilFromDays(days)}T${time}.${pad(rest % 1000, 3)}Z`;
}
