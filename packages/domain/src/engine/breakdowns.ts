import { neg, type Money } from "../money/money.ts";
import type { YearMonth } from "../time/time.ts";
import type { Figures } from "./monthFigures.ts";

/**
 * The breakdowns behind Ready to Assign and a category's available (FR-001, FR-002, research
 * R13): views over monthFigures, so their lines add up to its totals by construction.
 */

export interface BreakdownLine {
  /** Signed as it moves the total: a subtraction is negative, as YNAB shows it. */
  readonly amount: Money;
  /** A zero line does not apply: the web app hides it (Lab plan, 2026-12-12; research R13). */
  readonly applies: boolean;
}

export interface ReadyToAssignBreakdown {
  readonly leftOverFromLastMonth: BreakdownLine;
  readonly readyToAssignInflows: BreakdownLine;
  readonly inflowFromDebtAccounts: BreakdownLine;
  readonly cashOverspendingLastMonth: BreakdownLine;
  readonly assignedThisMonth: BreakdownLine;
  readonly assignedInFuture: BreakdownLine;
  readonly readyToAssign: Money;
}

const line = (amount: Money): BreakdownLine => ({ amount, applies: amount !== 0 });

/**
 * Ready to Assign's lines (The Plan Header,
 * https://support.ynab.com/en_us/the-plan-header-BkmiuJ_C9; client `wrapper.pretty.js:154645-154744`;
 * register YR-7, YR-8, YR-13): left over from last month, Ready to Assign inflows and inflow from
 * debt accounts added; last month's cash overspending, assigned this month and assigned in
 * future subtracted.
 */
export function readyToAssignBreakdown(figures: Figures, month: YearMonth): ReadyToAssignBreakdown {
  const m = figures.months.find((r) => r.month === month);
  if (m === undefined) throw new Error(`no figures for ${month}`);
  return {
    leftOverFromLastMonth: line(m.leftOver),
    readyToAssignInflows: line(m.readyToAssignInflows),
    inflowFromDebtAccounts: line(m.debtAccountInflows),
    cashOverspendingLastMonth: line(neg(m.cashOverspendingBefore)),
    assignedThisMonth: line(neg(m.assigned)),
    assignedInFuture: line(neg(m.assignedInFuture)),
    readyToAssign: m.readyToAssign,
  };
}
