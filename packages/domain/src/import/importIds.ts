import type { StatementRow } from "./statement.ts";

/**
 * Gives each row of one file import YNAB's id, `YNAB:<milliunits>:<ISO date>:<occurrence>`, the
 * occurrence counting the rows of the same amount and date in this import from 1 (FR-002,
 * research R3; api.ynab.com's `import_id` field documents the format).
 */
export function assignImportIds(
  rows: readonly StatementRow[],
): readonly (StatementRow & { readonly importId: string })[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = `${String(row.amount)}:${row.date}`;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return { ...row, importId: `YNAB:${key}:${String(occurrence)}` };
  });
}
