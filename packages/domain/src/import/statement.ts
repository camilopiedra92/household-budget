import type { ActionError } from "../actions/errors.ts";
import { neg, type Money } from "../money/money.ts";
import type { IsoDate } from "../time/time.ts";

/** One row of a bank statement, as every parser and `importTransactions` share it (contracts/functions.md). */
export interface StatementRow {
  readonly date: IsoDate;
  readonly amount: Money;
  readonly payeeText: string;
  readonly memo?: string;
  /** `YNAB:<milliunits>:<date>:<occurrence>` for a file's row (R3); the API's own for an API row. */
  readonly importId?: string;
}

/**
 * The OFX and QIF file options YNAB's import dialog offers (FR-001; "File-Based Import: A Guide",
 * https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo).
 */
export interface FileOptions {
  readonly importMemos: boolean;
  readonly swapPayeeMemo: boolean;
  readonly swapInflowOutflow: boolean;
}

/** One line a parser could not read, numbered from 1, and why. */
export interface BadLine {
  readonly line: number;
  readonly reason: string;
}

/** Every row of the file, or `import.format` listing every bad line: never part of a file (R15). */
export type StatementParse =
  | { readonly ok: true; readonly rows: readonly StatementRow[] }
  | { readonly ok: false; readonly error: ActionError & { readonly details: readonly BadLine[] } };

/**
 * A file row as the import dialog's options make it: payee and memo swapped first, so that with
 * memos off the bank's name is what is dropped when swapped; then the sign flipped ([FBI]).
 */
export function withOptions(
  row: {
    readonly date: IsoDate;
    readonly amount: Money;
    readonly name: string;
    readonly memo?: string;
  },
  options: FileOptions,
): StatementRow {
  const payeeText = options.swapPayeeMemo ? (row.memo ?? "") : row.name;
  const memo = options.swapPayeeMemo ? row.name : row.memo;
  return {
    date: row.date,
    amount: options.swapInflowOutflow ? neg(row.amount) : row.amount,
    payeeText,
    ...(options.importMemos && memo !== undefined ? { memo } : {}),
  };
}

/** Each line that does not decode in `label`, so a refusal names them all (R15). */
export function undecodableLines(bytes: Uint8Array, label: string): BadLine[] {
  const decoder = new TextDecoder(label, { fatal: true });
  const bad: BadLine[] = [];
  let start = 0;
  let line = 1;
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x0a) continue;
    try {
      decoder.decode(bytes.subarray(start, i));
    } catch {
      bad.push({ line, reason: `bytes invalid in ${label}` });
    }
    start = i + 1;
    line++;
  }
  return bad;
}

export const refuse = (lines: readonly BadLine[]): StatementParse => ({
  ok: false,
  error: { code: "import.format", message: "the file has lines it cannot read", details: lines },
});
