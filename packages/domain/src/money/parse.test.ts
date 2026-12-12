import { describe, expect, it } from "vitest";
import { parseAmount, type AmountFormat } from "./parse.ts";

const usd: AmountFormat = { currencySymbol: "$", decimalSeparator: ".", groupSeparator: "," };
const eur: AmountFormat = { currencySymbol: "€", decimalSeparator: ",", groupSeparator: "." };

describe("parseAmount (contracts/migration-cli, CSV amounts)", () => {
  it("parses a symbol-first amount exactly, without floating point", () => {
    expect(parseAmount("$238243.10", usd)).toEqual({ ok: true, value: 238_243_100 });
  });

  it("reads a leading minus before or after the symbol", () => {
    expect(parseAmount("-$5.00", usd)).toEqual({ ok: true, value: -5000 });
    expect(parseAmount("$-5.00", usd)).toEqual({ ok: true, value: -5000 });
  });

  it("drops group separators and honours the format's decimal separator", () => {
    expect(parseAmount("$1,234,567.89", usd)).toEqual({ ok: true, value: 1_234_567_890 });
    expect(parseAmount("1.234,5€", eur)).toEqual({ ok: true, value: 1_234_500 });
  });

  it("returns an error, never a number, for malformed text", () => {
    for (const text of ["", "$", "abc", "$1.2.3", "$1.2345", "$1,2,3x", "--$1"]) {
      expect(parseAmount(text, usd).ok, text).toBe(false);
    }
  });

  it("returns an error for an amount outside the safe range", () => {
    expect(parseAmount("$99999999999999.000", usd).ok).toBe(false);
  });
});
