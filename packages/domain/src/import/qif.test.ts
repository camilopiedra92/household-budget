import { describe, expect, it } from "vitest";
import { parseQif, type QifOptions } from "./qif.ts";

const mdy: QifOptions = {
  importMemos: true,
  swapPayeeMemo: false,
  swapInflowOutflow: false,
  dateOrder: "MDY",
};
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const record = (date: string, amount: string, payee: string, memo?: string): string =>
  `D${date}\nT${amount}\nP${payee}\n${memo === undefined ? "" : `M${memo}\n`}^\n`;

describe("parseQif", () => {
  it("reads month-first dates, a thousands separator and a two-digit year", () => {
    const file = `!Type:Bank\n${record("12/05/2026", "-1,294.23", "RENT CO", "december")}${record("12/6'26", "40.00", "REFUND")}`;
    expect(parseQif(utf8(file), mdy)).toEqual({
      ok: true,
      rows: [
        { date: "2026-12-05", amount: -1_294_230, payeeText: "RENT CO", memo: "december" },
        { date: "2026-12-06", amount: 40_000, payeeText: "REFUND" },
      ],
    });
  });

  it("reads Quicken's own dates: a space-padded day, ' for the 2000s and / for the 1900s, and CR line ends (review F8, F9)", () => {
    const file =
      `!Type:Bank\r${record("1/ 5'21", "-1.00", "A")}${record("12/31/98", "-2.00", "B")}`.replace(
        /\n/g,
        "\r",
      );
    expect(parseQif(utf8(file), mdy)).toEqual({
      ok: true,
      rows: [
        { date: "2021-01-05", amount: -1_000, payeeText: "A" },
        { date: "1998-12-31", amount: -2_000, payeeText: "B" },
      ],
    });
  });

  it("reads day-first dates when told to", () => {
    const file = `!Type:Bank\n${record("05/12/2026", "-3.00", "BAKERY")}`;
    expect(parseQif(utf8(file), { ...mdy, dateOrder: "DMY" })).toEqual({
      ok: true,
      rows: [{ date: "2026-12-05", amount: -3_000, payeeText: "BAKERY" }],
    });
  });

  it("applies the OFX options: memos off, payee and memo swapped, signs swapped (FR-001)", () => {
    const file = utf8(`!Type:Bank\n${record("12/07/2026", "-9.99", "STREAMING", "monthly")}`);
    const rows = (options: QifOptions) => {
      const result = parseQif(file, options);
      return result.ok ? result.rows : [];
    };
    expect(rows({ ...mdy, importMemos: false })).toEqual([
      { date: "2026-12-07", amount: -9_990, payeeText: "STREAMING" },
    ]);
    expect(rows({ ...mdy, swapPayeeMemo: true })).toEqual([
      { date: "2026-12-07", amount: -9_990, payeeText: "monthly", memo: "STREAMING" },
    ]);
    expect(rows({ ...mdy, swapInflowOutflow: true })).toEqual([
      { date: "2026-12-07", amount: 9_990, payeeText: "STREAMING", memo: "monthly" },
    ]);
  });

  it("refuses a file with malformed records, listing every bad line", () => {
    const text =
      `!Type:Bank\n${record("12/08/2026", "-1.00", "GOOD")}` +
      `D13/40/2026\nT-2.00\nPBAD DATE\n^\n` +
      `D12/09/2026\nTabc\nPBAD AMOUNT\n^\n` +
      `PNO DATE OR AMOUNT\n^\n` +
      `D12/10/2026\nT-3.00\nPNOT ENDED\n`;
    const result = parseQif(utf8(text), mdy);
    const lineOf = (marker: string): number =>
      text.split("\n").findIndex((line) => line.includes(marker)) + 1;
    expect(result.ok || result.error.code).toBe("import.format");
    expect(result.ok ? [] : result.error.details.map((bad) => bad.line)).toEqual([
      lineOf("D13/40/2026"),
      lineOf("Tabc"),
      lineOf("PNO DATE") + 1,
      lineOf("PNO DATE") + 1,
      lineOf("PNOT ENDED"),
    ]);
  });
});
