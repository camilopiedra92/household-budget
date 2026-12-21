import { parseAmount } from "../money/parse.ts";
import { isoDate, InvalidDate, type IsoDate } from "../time/time.ts";
import {
  refuse,
  undecodableLines,
  withOptions,
  type BadLine,
  type FileOptions,
  type StatementParse,
  type StatementRow,
} from "./statement.ts";

/** QIF dates do not say which number is the month, so the person says (research R2). */
export interface QifOptions extends FileOptions {
  readonly dateOrder: "MDY" | "DMY";
}

const withGroups = { currencySymbol: "", decimalSeparator: ".", groupSeparator: "," };

/**
 * A QIF date: two numbers in the given order and a year, separated by "/", "-", "." or Quicken's
 * "'". Quicken pads a one-digit day, month or year with a space ("3/ 1' 8" is 2008-03-01) and writes
 * "'" before a year from 2000 on, so a year after it is 20YY. A two-digit year after another
 * separator follows the POSIX pivot strptime's %y uses: 69 to 99 are 19YY, 00 to 68 20YY
 * (https://pubs.opengroup.org/onlinepubs/9799919799/functions/strptime.html).
 */
function qifDate(text: string, order: QifOptions["dateOrder"]): IsoDate | null {
  const match = /^(\d{1,2})[/.-]\s*(\d{1,2})([/.-]|')\s*(\d{1,2}|\d{4})$/.exec(text.trim());
  if (match === null) return null;
  const [first = "", second = "", separator = "", short = ""] = match.slice(1);
  const century = separator === "'" || Number(short) < 69 ? "20" : "19";
  const year = short.length === 4 ? short : `${century}${short.padStart(2, "0")}`;
  const [month, day] = order === "MDY" ? [first, second] : [second, first];
  try {
    return isoDate(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`);
  } catch (error) {
    if (error instanceof InvalidDate) return null;
    throw error;
  }
}

/**
 * Reads a QIF file's `D`/`T`/`P`/`M` records, each ended by `^` (FR-001, research R2;
 * https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo). QIF declares no encoding:
 * UTF-8, a byte-order mark tolerated (R15).
 */
export function parseQif(bytes: Uint8Array, options: QifOptions): StatementParse {
  const bad: BadLine[] = undecodableLines(bytes, "utf-8");
  if (bad.length > 0) return refuse(bad);
  const lines = new TextDecoder("utf-8").decode(bytes).split(/\r\n|\r|\n/);
  const rows: StatementRow[] = [];
  let fields = new Map<string, { readonly value: string; readonly line: number }>();
  lines.forEach((text, index) => {
    const line = index + 1;
    const code = text.charAt(0);
    if (code === "^") {
      const date = fields.get("D");
      const amount = fields.get("T") ?? fields.get("U");
      const parsedDate = date === undefined ? null : qifDate(date.value, options.dateOrder);
      const parsedAmount = amount === undefined ? null : parseAmount(amount.value, withGroups);
      if (date === undefined) bad.push({ line, reason: "a record with no date" });
      else if (parsedDate === null) bad.push({ line: date.line, reason: "a date it cannot read" });
      if (amount === undefined) bad.push({ line, reason: "a record with no amount" });
      else if (parsedAmount?.ok !== true) {
        bad.push({ line: amount.line, reason: "an amount it cannot read" });
      }
      if (parsedDate !== null && parsedAmount?.ok === true) {
        const memo = fields.get("M")?.value;
        rows.push(
          withOptions(
            {
              date: parsedDate,
              amount: parsedAmount.value,
              name: fields.get("P")?.value ?? "",
              ...(memo === undefined ? {} : { memo }),
            },
            options,
          ),
        );
      }
      fields = new Map();
    } else if (code !== "" && code !== "!") fields.set(code, { value: text.slice(1).trim(), line });
  });
  const unended = Math.max(0, ...[...fields.values()].map((field) => field.line));
  if (unended > 0) bad.push({ line: unended, reason: "a record not ended by ^" });
  bad.sort((a, b) => a.line - b.line);
  return bad.length > 0 ? refuse(bad) : { ok: true, rows };
}
