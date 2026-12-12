import {
  accountBalances,
  isoDate,
  monthFigures,
  type IsoDate,
  type PlanFacts,
  type YearMonth,
} from "@ynab-v2/domain";
import type { Expected } from "./map.ts";

export interface Mismatch {
  readonly figure: string;
  readonly month: YearMonth;
  /** The category or account, or the month for Ready to Assign. */
  readonly id: string;
  readonly ynab: number;
  /** null when the engine has no such cell or account. */
  readonly ours: number | null;
}

export interface ParityResult {
  readonly checked: { readonly cells: number; readonly months: number; readonly accounts: number };
  readonly mismatches: readonly Mismatch[];
}

function lastDay(month: YearMonth): IsoDate {
  const [year, m] = month.split("-").map(Number);
  if (year === undefined || m === undefined) throw new Error(`bad month ${month}`);
  return isoDate(new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10));
}

/** Compares YNAB's figures with the engine's for the same facts (T026b). */
export function compareParity(expected: Expected, facts: PlanFacts, today: IsoDate): ParityResult {
  const figures = monthFigures(facts, today);
  const byMonth = new Map(figures.months.map((m) => [m.month, m]));
  const mismatches: Mismatch[] = [];
  const check = (
    figure: string,
    month: YearMonth,
    id: string,
    ynab: number,
    ours: number | null,
  ) => {
    if (ours !== ynab) mismatches.push({ figure, month, id, ynab, ours });
  };
  for (const cell of expected.cells) {
    const ours = byMonth.get(cell.month)?.categories.get(cell.categoryId);
    check("assigned", cell.month, cell.categoryId, cell.assigned, ours?.assigned ?? null);
    check("activity", cell.month, cell.categoryId, cell.activity, ours?.activity ?? null);
    check("available", cell.month, cell.categoryId, cell.available, ours?.available ?? null);
    if (cell.overspending !== null) {
      const { cash, credit } = cell.overspending;
      check("cash overspending", cell.month, cell.categoryId, cash, ours?.cashOverspending ?? null);
      check(
        "credit overspending",
        cell.month,
        cell.categoryId,
        credit,
        ours?.creditOverspending ?? null,
      );
    }
  }
  for (const m of expected.months) {
    const ours = byMonth.get(m.month)?.availableToBudget ?? null;
    check("available to budget", m.month, m.month, m.availableToBudget, ours);
  }
  for (const a of expected.accounts) {
    const ours = accountBalances(facts, lastDay(a.month)).get(a.accountId)?.total ?? null;
    check("account balance", a.month, a.accountId, a.balance, ours);
  }
  return {
    checked: {
      cells: expected.cells.length,
      months: expected.months.length,
      accounts: expected.accounts.length,
    },
    mismatches,
  };
}
