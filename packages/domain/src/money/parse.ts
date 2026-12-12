import { money, type Money } from "./money.ts";

/** How a currency writes amounts; YNAB's `currency_format` for migrated plans. */
export interface AmountFormat {
  readonly currencySymbol: string;
  readonly decimalSeparator: string;
  readonly groupSeparator: string;
}

export type ParseResult =
  { readonly ok: true; readonly value: Money } | { readonly ok: false; readonly reason: string };

const fail = (reason: string): ParseResult => ({ ok: false, reason });

/**
 * Reads an amount written in `format` into exact milliunits, with no floating point: the
 * integer and fraction digits are combined as integers. A leading minus may sit before or
 * after the symbol. Anything else is an error, never a guess.
 */
export function parseAmount(text: string, format: AmountFormat): ParseResult {
  let rest = text.trim();
  const minusFirst = rest.startsWith("-");
  if (minusFirst) rest = rest.slice(1);
  if (format.currencySymbol !== "") {
    if (rest.startsWith(format.currencySymbol)) rest = rest.slice(format.currencySymbol.length);
    else if (rest.endsWith(format.currencySymbol)) {
      rest = rest.slice(0, -format.currencySymbol.length);
    }
  }
  const minusAfterSymbol = !minusFirst && rest.startsWith("-");
  if (minusAfterSymbol) rest = rest.slice(1);
  const negative = minusFirst || minusAfterSymbol;
  rest = rest.trim();

  const pieces = rest.split(format.decimalSeparator);
  if (pieces.length > 2) return fail("more than one decimal separator");
  const [integerPart = "", fraction = ""] = pieces;
  const digits =
    format.groupSeparator === "" ? integerPart : integerPart.split(format.groupSeparator).join("");
  if (!/^\d+$/.test(digits)) return fail("integer part is not digits");
  if (!/^\d{0,3}$/.test(fraction)) return fail("more than three decimal places");

  const milliunits = BigInt(digits) * 1000n + BigInt(fraction.padEnd(3, "0"));
  const signed = negative ? -milliunits : milliunits;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < -BigInt(Number.MAX_SAFE_INTEGER)) {
    return fail("outside the safe range");
  }
  return { ok: true, value: money(signed === 0n ? 0 : Number(signed)) };
}
