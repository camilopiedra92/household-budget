import { CsvError, parse } from "csv-parse/browser/esm/sync";
import { add, neg, ZERO, type Money } from "../money/money.ts";
import { parseAmount, type AmountFormat } from "../money/parse.ts";
import { isoDate, InvalidDate, type IsoDate } from "../time/time.ts";
import {
  refuse,
  undecodableLines,
  type BadLine,
  type StatementParse,
  type StatementRow,
} from "./statement.ts";

/**
 * Which column holds what, as YNAB's CSV import asks (FR-001; "File-Based Import: A Guide",
 * https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo). Columns count from 0. One
 * signed column may be both `outflow` and `inflow`; separate columns hold unsigned amounts.
 * At least one column holds an amount. `amountFormat` is the plan's own, so amounts are read,
 * never guessed.
 */
export type CsvMapping = CsvColumns &
  (
    | { readonly outflow: number; readonly inflow?: number }
    | { readonly outflow?: number; readonly inflow: number }
  );

interface CsvColumns {
  readonly date: number;
  readonly payee?: number;
  readonly memo?: number;
  readonly header: boolean;
  readonly swapInflowOutflow: boolean;
  /** `YYYY` or `YY`, `MM` and `DD` in their order, with the file's separators between them. */
  readonly dateFormat: string;
  readonly amountFormat: AmountFormat;
}

/** A date written as `format` says; one-digit months and days are read too. */
function csvDate(text: string, format: string): IsoDate | null {
  const order: string[] = [];
  const pattern = format
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/YYYY|YY|MM|DD/g, (token) => {
      order.push(token);
      return token === "YYYY" ? "(\\d{4})" : token === "YY" ? "(\\d{2})" : "(\\d{1,2})";
    });
  const match = new RegExp(`^${pattern}$`).exec(text.trim());
  if (match === null) return null;
  const part = (token: string): string =>
    match[order.findIndex((t) => t.startsWith(token)) + 1] ?? "";
  const year = part("Y");
  try {
    return isoDate(
      `${year.length === 2 ? `20${year}` : year}-${part("M").padStart(2, "0")}-${part("D").padStart(2, "0")}`,
    );
  } catch (error) {
    if (error instanceof InvalidDate) return null;
    throw error;
  }
}

/** csv-parse puts the line it stopped at on its errors, untyped. */
const lineOfError = (error: CsvError): number =>
  typeof error["lines"] === "number" ? error["lines"] : 1;

/**
 * Reads a CSV file through `csv-parse`'s browser build, which carries its own Buffer, so the same
 * code runs on the device and the server (research R2, constitution IV). UTF-8, a byte-order mark
 * tolerated (R15).
 */
export function parseCsv(bytes: Uint8Array, mapping: CsvMapping): StatementParse {
  const bad: BadLine[] = undecodableLines(bytes, "utf-8");
  if (bad.length > 0) return refuse(bad);
  // A record starts on the line after the previous one ended, past the empty lines skipped since:
  // csv-parse only says where each record ends, and a quoted newline makes a record span lines.
  const starts: number[] = [];
  let ended = 0;
  let empty = 0;
  let records: string[][];
  try {
    records = parse(new TextDecoder("utf-8").decode(bytes), {
      skip_empty_lines: true,
      relax_column_count: true,
      on_record: (record, { lines, empty_lines }) => {
        starts.push(ended + 1 + empty_lines - empty);
        ended = lines;
        empty = empty_lines;
        return record;
      },
    });
  } catch (error) {
    if (!(error instanceof CsvError)) throw error;
    return refuse([{ line: lineOfError(error), reason: error.message }]);
  }
  const width =
    1 +
    Math.max(
      ...[mapping.date, mapping.payee, mapping.memo, mapping.outflow, mapping.inflow].map(
        (c) => c ?? 0,
      ),
    );
  const rows: StatementRow[] = [];
  for (const [index, record] of records.entries()) {
    if (index === 0 && mapping.header) continue;
    const line = starts[index] ?? 0;
    const cell = (column: number | undefined): string =>
      column === undefined ? "" : (record[column] ?? "").trim();
    let unreadable = record.length < width;
    const amount = (column: number | undefined): Money => {
      const text = cell(column);
      const parsed = text === "" ? null : parseAmount(text, mapping.amountFormat);
      if (parsed?.ok === false) unreadable = true;
      return parsed?.ok === true ? parsed.value : ZERO;
    };
    const signed =
      mapping.outflow === mapping.inflow
        ? amount(mapping.inflow)
        : add(amount(mapping.inflow), neg(amount(mapping.outflow)));
    const date = csvDate(cell(mapping.date), mapping.dateFormat);
    const memo = cell(mapping.memo);
    if (date === null || unreadable) {
      bad.push({ line, reason: "a row it cannot read" });
      continue;
    }
    rows.push({
      date,
      amount: mapping.swapInflowOutflow ? neg(signed) : signed,
      payeeText: cell(mapping.payee),
      ...(memo === "" ? {} : { memo }),
    });
  }
  return bad.length > 0 ? refuse(bad) : { ok: true, rows };
}
