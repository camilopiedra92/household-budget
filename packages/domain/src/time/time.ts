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
