import { neg, sub, type Money } from "../money/money.ts";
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
  readonly cashOverspendingLastMonth: BreakdownLine;
  readonly assignedThisMonth: BreakdownLine;
  readonly assignedInFuture: BreakdownLine;
  readonly readyToAssign: Money;
}

const line = (amount: Money): BreakdownLine => ({ amount, applies: amount !== 0 });

/**
 * Ready to Assign's lines (The Plan Header,
 * https://support.ynab.com/en_us/the-plan-header-BkmiuJ_C9; client `wrapper.pretty.js:154645-154744`;
 * register YR-7, YR-8, YR-13): left over from last month and Ready to Assign inflows added; last
 * month's cash overspending, assigned this month and assigned in future subtracted. YNAB's line
 * for inflow from debt accounts (`additional_to_be_budgeted`) is not built: YNAB lists a card's
 * income with the Ready to Assign inflows, and no plan fact has been seen to fill that line
 * (Lab L-101, analysis dataset 0 of 11 months; C-16).
 */
export function readyToAssignBreakdown(figures: Figures, month: YearMonth): ReadyToAssignBreakdown {
  const m = figures.months.find((r) => r.month === month);
  if (m === undefined) throw new Error(`no figures for ${month}`);
  return {
    leftOverFromLastMonth: line(m.leftOver),
    readyToAssignInflows: line(m.readyToAssignInflows),
    cashOverspendingLastMonth: line(neg(m.cashOverspendingBefore)),
    assignedThisMonth: line(neg(m.assigned)),
    assignedInFuture: line(neg(m.assignedInFuture)),
    readyToAssign: m.readyToAssign,
  };
}

export type AvailableBreakdown =
  | {
      readonly kind: "spending";
      readonly cashLeftOver: Money;
      readonly assignedThisMonth: Money;
      readonly cashSpending: Money;
      readonly creditSpending: Money;
      readonly available: Money;
    }
  | {
      readonly kind: "payment";
      readonly cashLeftOver: Money;
      readonly assignedThisMonth: Money;
      readonly fundedSpending: Money;
      readonly paymentsMade: Money;
      readonly available: Money;
    };

/**
 * A category's available in its lines (Overspending in YNAB,
 * https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi; client
 * `calculateBalance` at `wrapper.pretty.js:140090-140098`, display at `:150616-150693`; research R13): cash left over from last month, assigned this
 * month, cash spending and credit spending; a card payment category shows its funded spending
 * and payments made in place of the two spending lines (Lab L-101; client
 * `fundedSpendingThisMonth` and `paymentsMadeThisMonth`): payments made are minus the month's
 * transfers into the card, funded spending the rest of its activity (YR-56). No line is hidden.
 */
export function availableBreakdown(
  figures: Figures,
  month: YearMonth,
  categoryId: string,
): AvailableBreakdown {
  const c = figures.months.find((r) => r.month === month)?.categories.get(categoryId);
  if (c === undefined) throw new Error(`no figures for ${categoryId} in ${month}`);
  const common = { cashLeftOver: c.cashLeftOver, assignedThisMonth: c.assigned };
  return c.payment
    ? {
        kind: "payment",
        ...common,
        fundedSpending: sub(c.activity, c.paymentsMade, `category ${categoryId}`),
        paymentsMade: c.paymentsMade,
        available: c.available,
      }
    : {
        kind: "spending",
        ...common,
        cashSpending: sub(c.activity, c.creditSpending, `category ${categoryId}`),
        creditSpending: c.creditSpending,
        available: c.available,
      };
}
