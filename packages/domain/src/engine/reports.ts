import type { ActionError } from "../actions/errors.ts";
import { allocate } from "../money/allocate.ts";
import { money, neg, sum, ZERO, type Money } from "../money/money.ts";
import { stepOf } from "../money/precision.ts";
import { roundHalfAwayToStep } from "../money/rounding.ts";
import { accountBalances } from "./accountBalances.ts";
import { categoryFlows } from "./activity.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import {
  addMonths,
  lastDayOf,
  monthOf,
  monthsBetween,
  yearMonth,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";

/** The report ranges YNAB's Reflect offers (FR-010; Lab L-121, observed 2026-12-21). */
export type RangePreset =
  "thisMonth" | "last3" | "last6" | "last12" | "yearToDate" | "lastYear" | "allDates";
export type RangeChoice =
  { readonly preset: RangePreset } | { readonly from: YearMonth; readonly to: YearMonth };
export interface MonthRange {
  readonly from: YearMonth;
  readonly to: YearMonth;
}

/**
 * The months a report covers, both ends included. Rolling presets end at the current month; the
 * previous year is its calendar year. No range starts before the plan's first month: one that does
 * starts there, and one wholly before it is that month alone (FR-010; Lab L-121, observed
 * 2026-12-21: "Last Year" in a plan begun in October 2026 showed October 2026 alone).
 */
export function resolveRange(
  choice: RangeChoice,
  firstMonth: YearMonth,
  today: IsoDate,
): MonthRange | ActionError {
  const current = monthOf(today);
  const year = current.slice(0, 4);
  const asked = "preset" in choice ? presetRange(choice.preset, current, year, firstMonth) : choice;
  if (asked.to < asked.from) {
    return { code: "range.invalid", message: "a range that ends before it starts" };
  }
  if (asked.to < firstMonth) return { from: firstMonth, to: firstMonth };
  return { from: asked.from < firstMonth ? firstMonth : asked.from, to: asked.to };
}

function presetRange(
  preset: RangePreset,
  current: YearMonth,
  year: string,
  firstMonth: YearMonth,
): MonthRange {
  switch (preset) {
    case "thisMonth":
      return { from: current, to: current };
    case "last3":
      return { from: addMonths(current, -2), to: current };
    case "last6":
      return { from: addMonths(current, -5), to: current };
    case "last12":
      return { from: addMonths(current, -11), to: current };
    case "yearToDate":
      return { from: yearMonth(`${year}-01`), to: current };
    case "lastYear": {
      const previous = String(Number(year) - 1).padStart(4, "0");
      return { from: yearMonth(`${previous}-01`), to: yearMonth(`${previous}-12`) };
    }
    case "allDates":
      return { from: firstMonth, to: current };
  }
}

export interface ReportFilters {
  readonly accountIds?: readonly string[];
  readonly categoryIds?: readonly string[];
}
export interface ReportLine {
  readonly id: string | null;
  readonly months: readonly Money[];
  readonly average: Money;
  readonly total: Money;
}
export interface ReportGroup {
  readonly groupId: string;
  readonly categories: readonly ReportLine[];
  readonly total: ReportLine;
}
export interface IncomeVsExpense {
  readonly months: readonly YearMonth[];
  readonly income: readonly ReportLine[];
  readonly totalIncome: ReportLine;
  readonly expenses: readonly ReportGroup[];
  readonly uncategorized: ReportLine;
  readonly totalExpenses: ReportLine;
  readonly netIncome: ReportLine;
}

/** One amount a report counts: a category flow with its month, payee and the category it came with. */
interface Counted {
  readonly month: YearMonth;
  readonly categoryId: string;
  readonly payeeId: string | null;
  readonly amount: Money;
}

/**
 * The category flows of cash and credit accounts in the range and filters, less what no report
 * counts: starting balances (the Starting Balance payee, Ready to Assign or no category) and the
 * Credit Card Interest category (L-110, observed 2026-12-20). Transfers between budget accounts
 * reach no category, so no report sees them ([IVE]); one between a budget account and a tracking
 * one counts on the budget side, under its category or Uncategorized (L-121: an uncategorised
 * −500.00 to a loan in Uncategorized Transactions).
 */
function counted(facts: PlanFacts, range: MonthRange, filters: ReportFilters): Counted[] {
  const pieces = new Map<
    string,
    { categoryId: string | null; transferAccountId: string | null; payeeId: string | null }
  >();
  for (const t of facts.transactions) pieces.set(t.id, t);
  for (const p of facts.subtransactions) {
    const parent = facts.transactions.find((t) => t.id === p.transactionId);
    pieces.set(p.id, { ...p, payeeId: p.payeeId ?? parent?.payeeId ?? null });
  }
  const opening = new Set(
    facts.payees.filter((p) => p.kind === "startingBalance").map((p) => p.id),
  );
  const kindOf = new Map(facts.categories.map((c) => [c.id, c.kind]));
  const accounts = filters.accountIds === undefined ? null : new Set(filters.accountIds);
  const categories = filters.categoryIds === undefined ? null : new Set(filters.categoryIds);
  const result: Counted[] = [];
  for (const flow of categoryFlows(facts)) {
    const month = monthOf(flow.date);
    if (month < range.from || month > range.to) continue;
    const piece = pieces.get(flow.pieceId);
    if (piece === undefined) throw new Error(`flow ${flow.pieceId} has no transaction`);
    const kind = kindOf.get(flow.categoryId);
    if (
      piece.payeeId !== null &&
      opening.has(piece.payeeId) &&
      (kind === "readyToAssignInflow" || kind === "uncategorized")
    )
      continue;
    if (kind === "creditCardInterest") continue;
    if (accounts !== null && !accounts.has(flow.accountId)) continue;
    if (categories !== null && !categories.has(flow.categoryId)) continue;
    result.push({
      month,
      categoryId: flow.categoryId,
      payeeId: piece.payeeId,
      amount: flow.amount,
    });
  }
  return result;
}

/** A row of monthly columns, its total, and its average over the range's months to the plan's step. */
function line(
  id: string | null,
  monthList: readonly YearMonth[],
  amounts: readonly Counted[],
  step: number,
): ReportLine {
  const columns = monthList.map((m) =>
    sum(amounts.filter((a) => a.month === m).map((a) => a.amount)),
  );
  const total = sum(columns);
  // L-110: the total over every month in the range, the current month included, to the cent; the
  // half rule is ours (research R7).
  return {
    id,
    months: columns,
    average: roundHalfAwayToStep(total, monthList.length, step),
    total,
  };
}

const byName = <T extends { readonly name: string }>(a: T, b: T): number =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/**
 * Income v Expense ([IVE], https://support.ynab.com/en_us/income-v-expense-Byu1BYWRq; FR-007):
 * income is every Ready to Assign amount, by payee, no payee first then by name; expenses every other
 * amount by group and category in plan order, refunds netted, uncategorised amounts in one row.
 * Amounts keep their sign, as YNAB's export does (L-121): net income is income plus expenses.
 */
export function incomeVsExpense(
  facts: PlanFacts,
  range: MonthRange,
  filters: ReportFilters = {},
): IncomeVsExpense {
  const step = stepOf(facts.plan.currencyDecimals);
  const monthList = monthsOf(range);
  const all = counted(facts, range, filters);
  const kindOf = new Map(facts.categories.map((c) => [c.id, c.kind]));
  const incomeAmounts = all.filter((a) => kindOf.get(a.categoryId) === "readyToAssignInflow");
  const uncategorizedAmounts = all.filter((a) => kindOf.get(a.categoryId) === "uncategorized");
  const expenseAmounts = all.filter(
    (a) =>
      kindOf.get(a.categoryId) !== "readyToAssignInflow" &&
      kindOf.get(a.categoryId) !== "uncategorized",
  );
  const payeeIds = [...new Set(incomeAmounts.map((a) => a.payeeId))];
  const payeeName = new Map(facts.payees.map((p) => [p.id, p.name]));
  const income = payeeIds
    .map((id) => ({ id, name: id === null ? "" : (payeeName.get(id) ?? id) }))
    .sort((a, b) => (a.id === null ? -1 : b.id === null ? 1 : byName(a, b)))
    .map(({ id }) =>
      line(
        id,
        monthList,
        incomeAmounts.filter((a) => a.payeeId === id),
        step,
      ),
    );
  const expenses = groupedLines(facts, monthList, expenseAmounts, step);
  const totalIncome = line(null, monthList, incomeAmounts, step);
  const totalExpenses = line(null, monthList, [...expenseAmounts, ...uncategorizedAmounts], step);
  return {
    months: monthList,
    income,
    totalIncome,
    expenses,
    uncategorized: line(null, monthList, uncategorizedAmounts, step),
    totalExpenses,
    netIncome: line(null, monthList, all, step),
  };
}

/** Lines by group and category, each in the plan's order; only categories with an amount. */
function groupedLines(
  facts: PlanFacts,
  monthList: readonly YearMonth[],
  amounts: readonly Counted[],
  step: number,
): ReportGroup[] {
  const present = new Set(amounts.map((a) => a.categoryId));
  const bySort = <T extends { readonly sortOrder: number }>(a: T, b: T) =>
    a.sortOrder - b.sortOrder;
  return [...facts.categoryGroups].sort(bySort).flatMap((group) => {
    const inGroup = facts.categories
      .filter((c) => c.groupId === group.id && present.has(c.id))
      .sort(bySort);
    if (inGroup.length === 0) return [];
    const ids = new Set(inGroup.map((c) => c.id));
    return [
      {
        groupId: group.id,
        categories: inGroup.map((c) =>
          line(
            c.id,
            monthList,
            amounts.filter((a) => a.categoryId === c.id),
            step,
          ),
        ),
        total: line(
          group.id,
          monthList,
          amounts.filter((a) => ids.has(a.categoryId)),
          step,
        ),
      },
    ];
  });
}

/** Every month of a range, in order. */
function monthsOf(range: MonthRange): YearMonth[] {
  return Array.from({ length: monthsBetween(range.from, range.to) + 1 }, (_, i) =>
    addMonths(range.from, i),
  );
}

export interface SpendingLine extends ReportLine {
  readonly groupId: string | null;
  /** Hundredths of a percent of the spending total; the lines' shares sum to 10,000. */
  readonly share: number;
}
export interface SpendingBreakdown {
  readonly months: readonly YearMonth[];
  readonly spending: readonly SpendingLine[];
  readonly totalSpending: ReportLine;
  readonly positiveInflow: readonly SpendingLine[];
}
export interface SpendingTrends {
  readonly months: readonly YearMonth[];
  readonly groups: readonly ReportGroup[];
  readonly total: ReportLine;
}

/**
 * Spending Breakdown ([SB], https://support.ynab.com/en_us/spending-breakdown-H1H7YxmD0; FR-008):
 * every category with activity in the range, uncategorised amounts included, hidden categories in
 * their groups. Those whose inflows exceed their outflows are listed apart; the rest are ranked by
 * their share of spending, ties in plan order with the uncategorised row first.
 */
export function spendingBreakdown(
  facts: PlanFacts,
  range: MonthRange,
  filters: ReportFilters = {},
): SpendingBreakdown {
  const step = stepOf(facts.plan.currencyDecimals);
  const monthList = monthsOf(range);
  const amounts = spent(facts, range, filters);
  const uncategorized = facts.categories.find((c) => c.kind === "uncategorized")?.id;
  const ordered = [
    ...(amounts.some((a) => a.categoryId === uncategorized) && uncategorized !== undefined
      ? [{ id: uncategorized, groupId: null }]
      : []),
    ...groupedLines(
      facts,
      monthList,
      amounts.filter((a) => a.categoryId !== uncategorized),
      step,
    ).flatMap((g) => g.categories.map((c) => ({ id: c.id, groupId: g.groupId }))),
  ];
  const lines = ordered.map(({ id, groupId }) => ({
    ...line(
      id,
      monthList,
      amounts.filter((a) => a.categoryId === id),
      step,
    ),
    groupId,
  }));
  // A stable sort keeps plan order among equal totals.
  const spending = lines.filter((l) => l.total <= 0).sort((a, b) => a.total - b.total);
  // Shares are hundredths of a percent, split by the largest remainder so they sum to exactly
  // 10,000 (constitution I); allocate's arithmetic is unit-free, its Money type notwithstanding.
  const shares = allocate(
    money(spending.some((l) => l.total < 0) ? 10_000 : 0),
    spending.map((l) => neg(l.total)),
  );
  const spentIds = new Set(spending.map((l) => l.id));
  return {
    months: monthList,
    spending: spending.map((l, i) => ({ ...l, share: shares[i] ?? 0 })),
    totalSpending: line(
      null,
      monthList,
      amounts.filter((a) => spentIds.has(a.categoryId)),
      step,
    ),
    positiveInflow: lines
      .filter((l) => l.total > 0)
      .sort((a, b) => b.total - a.total)
      .map((l) => ({ ...l, share: 0 })),
  };
}

/**
 * Spending Trends ([TRENDS], https://support.ynab.com/en_us/spending-trends-H1inlhzAc; FR-008):
 * each category with activity, by group and month, a month's inflows netted into it; the
 * uncategorised amounts left out (L-110: Trends' total equals the categories' alone).
 */
export function spendingTrends(
  facts: PlanFacts,
  range: MonthRange,
  filters: ReportFilters = {},
): SpendingTrends {
  const step = stepOf(facts.plan.currencyDecimals);
  const monthList = monthsOf(range);
  const kindOf = new Map(facts.categories.map((c) => [c.id, c.kind]));
  const amounts = spent(facts, range, filters).filter(
    (a) => kindOf.get(a.categoryId) !== "uncategorized",
  );
  return {
    months: monthList,
    groups: groupedLines(facts, monthList, amounts, step),
    total: line(null, monthList, amounts, step),
  };
}

/** What the spending reports count: every counted amount but income. */
function spent(facts: PlanFacts, range: MonthRange, filters: ReportFilters): Counted[] {
  const kindOf = new Map(facts.categories.map((c) => [c.id, c.kind]));
  return counted(facts, range, filters).filter(
    (a) => kindOf.get(a.categoryId) !== "readyToAssignInflow",
  );
}

export interface NetWorth {
  readonly months: readonly YearMonth[];
  readonly accounts: readonly { readonly id: string; readonly balances: readonly Money[] }[];
  readonly assets: readonly Money[];
  readonly debts: readonly Money[];
  readonly net: readonly Money[];
}

/**
 * Net Worth ([NW], https://support.ynab.com/en_us/net-worth-BkwQO5WA5; FR-009): every account's
 * balance at each month's last day, or today for the current month, tracking, loan and closed
 * accounts included; an account counts to assets or debts by its balance's sign that month, as L-111
 * observed (an overdrawn checking account among the debts). O(months × transactions); index by date
 * if a range of many years over a large plan is ever slow.
 */
export function netWorth(
  facts: PlanFacts,
  range: MonthRange,
  today: IsoDate,
  filters: Pick<ReportFilters, "accountIds"> = {},
): NetWorth {
  const monthList = monthsOf(range);
  const ids = facts.accounts
    .map((a) => a.id)
    .filter((id) => filters.accountIds === undefined || filters.accountIds.includes(id));
  const columns = monthList.map((m) => {
    const last = lastDayOf(m);
    const balances = accountBalances(facts, last < today ? last : today);
    return ids.map((id) => balances.get(id)?.total ?? ZERO);
  });
  return {
    months: monthList,
    accounts: ids.map((id, row) => ({ id, balances: columns.map((c) => c[row] ?? ZERO) })),
    assets: columns.map((c) => sum(c.filter((b) => b > 0))),
    debts: columns.map((c) => sum(c.filter((b) => b < 0))),
    net: columns.map((c) => sum(c)),
  };
}
