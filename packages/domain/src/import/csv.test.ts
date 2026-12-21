import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseCsv, type CsvMapping } from "./csv.ts";

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const signed: CsvMapping = {
  date: 0,
  payee: 1,
  memo: 2,
  outflow: 3,
  inflow: 3,
  header: true,
  swapInflowOutflow: false,
  dateFormat: "MM/DD/YYYY",
  amountFormat: { currencySymbol: "$", decimalSeparator: ".", groupSeparator: "," },
};
const rows = (bytes: Uint8Array, mapping: CsvMapping) => {
  const result = parseCsv(bytes, mapping);
  return result.ok ? result.rows : result.error;
};

describe("parseCsv", () => {
  it("reads one signed column mapped to both inflow and outflow (US1-AS11)", () => {
    const file =
      'Date,Description,Note,Amount\n12/05/2026,RENT CO,december,"-$1,294.23"\n12/06/2026,REFUND,,40.00\n';
    expect(rows(utf8(file), signed)).toEqual([
      { date: "2026-12-05", amount: -1_294_230, payeeText: "RENT CO", memo: "december" },
      { date: "2026-12-06", amount: 40_000, payeeText: "REFUND" },
    ]);
  });

  it("reads separate outflow and inflow columns of unsigned amounts", () => {
    const file = "12/07/2026,GROCER,,25.10,\n12/08/2026,SALARY,,,2000.00\n";
    expect(rows(utf8(file), { ...signed, outflow: 3, inflow: 4, header: false })).toEqual([
      { date: "2026-12-07", amount: -25_100, payeeText: "GROCER" },
      { date: "2026-12-08", amount: 2_000_000, payeeText: "SALARY" },
    ]);
  });

  it("reads a minus-signed outflow as an inflow, as YNAB does (Lab L-123, review F7)", () => {
    const file = "12/21/2026,CSV NEGATIVE OUT,,-4.44,\n";
    expect(rows(utf8(file), { ...signed, outflow: 3, inflow: 4, header: false })).toEqual([
      { date: "2026-12-21", amount: 4_440, payeeText: "CSV NEGATIVE OUT" },
    ]);
  });

  it("reads the first row as a transaction when there is no header row", () => {
    const file = "12/09/2026,KIOSK,,-1.50\n";
    expect(rows(utf8(file), { ...signed, header: false })).toEqual([
      { date: "2026-12-09", amount: -1_500, payeeText: "KIOSK" },
    ]);
    expect(rows(utf8(file), signed)).toEqual([]);
  });

  it("swaps inflow and outflow", () => {
    const file = "Date,Payee,Memo,Amount\n12/10/2026,CARD,,-7.00\n";
    expect(rows(utf8(file), { ...signed, swapInflowOutflow: true })).toEqual([
      { date: "2026-12-10", amount: 7_000, payeeText: "CARD" },
    ]);
  });

  it("reads dates in the format given, two-digit years and one-digit days included", () => {
    const file = "Date,Payee,Memo,Amount\n5.12.26,BAKERY,,-3.00\n";
    expect(rows(utf8(file), { ...signed, dateFormat: "DD.MM.YY" })).toEqual([
      { date: "2026-12-05", amount: -3_000, payeeText: "BAKERY" },
    ]);
  });

  it("keeps a quoted field with a comma and a newline whole, and tolerates a byte-order mark", () => {
    const file = '\ufeffDate,Payee,Memo,Amount\n12/11/2026,"SMITH, J","line one\nline two",-8.00\n';
    expect(rows(utf8(file), signed)).toEqual([
      { date: "2026-12-11", amount: -8_000, payeeText: "SMITH, J", memo: "line one\nline two" },
    ]);
  });

  it("refuses a file with bad rows, naming each row's first line", () => {
    const file =
      "Date,Payee,Memo,Amount\n" +
      "12/12/2026,GOOD,,-1.00\n" +
      '13/40/2026,"BAD\nDATE",,-2.00\n' +
      "\n12/13/2026,BAD AMOUNT,,abc\n" +
      "12/14/2026,TOO SHORT\n";
    const result = parseCsv(utf8(file), signed);
    expect(result.ok || result.error.code).toBe("import.format");
    expect(result.ok ? [] : result.error.details.map((bad) => bad.line)).toEqual([3, 6, 7]);
  });

  it("refuses a file whose quote never closes, at the line it opens", () => {
    const result = parseCsv(utf8('Date,Payee,Memo,Amount\n12/15/2026,"OPEN,,-1.00\n'), signed);
    expect(result.ok ? [] : result.error.details.map((bad) => bad.line)).toEqual([2]);
  });

  it("loads csv-parse's browser build where there is no Buffer (research R2)", () => {
    const script =
      'delete globalThis.Buffer; const { parse } = await import("csv-parse/browser/esm/sync");' +
      'process.stdout.write(JSON.stringify(parse("a,b\\n")));';
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: new URL("../..", import.meta.url),
    });
    expect(JSON.parse(output.toString())).toEqual([["a", "b"]]);
  });
});
