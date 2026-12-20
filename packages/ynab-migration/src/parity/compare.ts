import {
  accountBalances,
  categoryAverages,
  isoDate,
  monthFigures,
  stepOf,
  targetFigures,
  upcoming,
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
  readonly ynab: number | string | null;
  /** null when the engine has no such cell, account or target. */
  readonly ours: number | string | null;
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
    ynab: number | string | null,
    ours: number | string | null,
  ) => {
    if (ours !== ynab) mismatches.push({ figure, month, id, ynab, ours });
  };
  // Each month's target, upcoming and average figures once, however many cells read them.
  const step = stepOf(facts.plan.currencyDecimals);
  const perMonth = new Map<YearMonth, ReturnType<typeof engineMonth>>();
  const engineMonth = (month: YearMonth) => ({
    targets: targetFigures(facts, today, month),
    upcoming: upcoming(facts, today, month),
    averages: categoryAverages(figures, month, step),
  });
  const ofMonth = (month: YearMonth) => {
    let found = perMonth.get(month);
    if (found === undefined) {
      found = engineMonth(month);
      perMonth.set(month, found);
    }
    return found;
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
    const u = cell.unpublished;
    if (u !== null) {
      const engine = ofMonth(cell.month);
      const target = engine.targets.get(cell.categoryId);
      const next = engine.upcoming.get(cell.categoryId);
      const averages = engine.averages.get(cell.categoryId);
      const at = (figure: string, ynab: number | string | null, ours: number | string | null) => {
        check(figure, cell.month, cell.categoryId, ynab, ours);
      };
      // The payload writes a need of 0 where the category has no target or is before its
      // creation month (the analysis's dataset: 198 of 198 such cells), where the API writes
      // null and the engine has no figures.
      at("need this month", u.need, target?.needThisMonth ?? 0);
      at("expected completion", u.expectedCompletion, target?.expectedCompletion ?? null);
      at("average assigned", u.averageAssigned, averages?.averageAssigned ?? null);
      at("average spent", u.averageSpent, averages?.averageSpent ?? null);
      at("upcoming amount", u.upcoming.amount, next?.amount ?? 0);
      at("upcoming count", u.upcoming.count, next?.count ?? 0);
      at("upcoming first date", u.upcoming.firstDate, next?.firstDate ?? null);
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
