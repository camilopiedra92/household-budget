import { add, neg, sub, ZERO, type Money } from "../money/money.ts";
import { creditAccountTypes, type PlanFacts } from "../ontology/objects.ts";
import { addMonths, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { categoryFlows } from "./activity.ts";

/**
 * The budgeting engine's month figures (research R8). Pure: every input is a fact or `today`.
 * Each rule cites its source: a YNAB support article, or its docs/ynab-reference.md row.
 */

export interface CategoryMonth {
  readonly assigned: Money;
  readonly activity: Money;
  readonly available: Money;
  /** The part of a negative available that is cash overspending (H2). */
  readonly cashOverspending: Money;
}

export interface MonthResult {
  readonly month: YearMonth;
  readonly categories: ReadonlyMap<string, CategoryMonth>;
  /** H5's running total before money assigned to later months is set aside. */
  readonly availableToBudget: Money;
  /** What YNAB shows as Ready to Assign for the month (H5). */
  readonly readyToAssign: Money;
}

/**
 * A figure that depends on a YNAB rule the lab has not settled yet. The engine refuses to
 * guess (constitution VI): it names the open conflict in docs/ynab-reference.md instead.
 */
export class UnsettledRule extends Error {
  override readonly name = "UnsettledRule";
  readonly conflict: string;
  constructor(conflict: string, message: string) {
    super(`${message} (open conflict ${conflict} in docs/ynab-reference.md)`);
    this.conflict = conflict;
  }
}

export interface Figures {
  readonly months: readonly MonthResult[];
}

const later = (a: YearMonth, b: YearMonth): YearMonth => (a > b ? a : b);
const earlier = (a: YearMonth, b: YearMonth): YearMonth => (a < b ? a : b);

/**
 * Range (research R8): from the earliest of the plan's first month, first transaction and
 * first assignment, to the later of the month after today's (YNAB keeps one extra month;
 * the independent analysis, docs/03 §12, unverified) and the last month with a non-zero
 * assignment.
 */
export function monthRange(facts: PlanFacts, today: IsoDate): YearMonth[] {
  let first = facts.plan.firstMonth;
  let last = addMonths(monthOf(today), 1);
  for (const t of facts.transactions) first = earlier(first, monthOf(t.date));
  for (const a of facts.assignments) {
    first = earlier(first, a.month);
    if (a.amount !== 0) last = later(last, a.month);
  }
  const months: YearMonth[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) months.push(m);
  return months;
}

const key = (month: YearMonth, category: string): string => `${month}|${category}`;

export function monthFigures(facts: PlanFacts, today: IsoDate): Figures {
  const months = monthRange(facts, today);
  const assigned = new Map<string, Money>();
  for (const a of facts.assignments) assigned.set(key(a.month, a.categoryId), a.amount);

  const creditAccounts = new Set(
    facts.accounts.filter((a) => creditAccountTypes.includes(a.type)).map((a) => a.id),
  );
  const activity = new Map<string, Money>();
  const hasCardSpending = new Set<string>();
  for (const flow of categoryFlows(facts)) {
    const k = key(monthOf(flow.date), flow.categoryId);
    activity.set(k, add(activity.get(k) ?? ZERO, flow.amount, `category ${flow.categoryId}`));
    if (creditAccounts.has(flow.accountId)) hasCardSpending.add(k);
  }
  const readyToAssignId = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  if (readyToAssignId === undefined) throw new Error("the plan has no Ready to Assign category");
  const totalAssigned = new Map<YearMonth, Money>();
  for (const a of facts.assignments) {
    totalAssigned.set(a.month, add(totalAssigned.get(a.month) ?? ZERO, a.amount, "assigned"));
  }
  const assignedAfter = new Map<YearMonth, Money>();
  let afterward = ZERO;
  for (const month of [...months].reverse()) {
    assignedAfter.set(month, afterward);
    afterward = add(afterward, totalAssigned.get(month) ?? ZERO, "assigned");
  }

  // The Ready to Assign inflow category holds no available amount: its amounts feed Ready to
  // Assign (FR-009, research R8 H1).
  const cells = facts.categories.filter((c) => c.kind !== "readyToAssignInflow" && !c.deleted);
  const previous = new Map<string, Money>();
  const results: MonthResult[] = [];
  let availableToBudget = ZERO;
  let overSpentBefore = ZERO;
  for (const month of months) {
    const categories = new Map<string, CategoryMonth>();
    let overSpent = ZERO;
    for (const category of cells) {
      // H1 rollover: only a positive balance carries; overspending resets to zero
      // (https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi; YR-1).
      const before = previous.get(category.id) ?? ZERO;
      const carry = before > 0 ? before : ZERO;
      const monthAssigned = assigned.get(key(month, category.id)) ?? ZERO;
      const monthActivity = activity.get(key(month, category.id)) ?? ZERO;
      const available = add(
        add(carry, monthAssigned, `category ${category.id}`),
        monthActivity,
        `category ${category.id}`,
      );
      // H2 for categories whose spending this month was all cash: the whole shortfall is cash
      // overspending (https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi).
      // With card spending the cash/credit split depends on the card's running balance, which
      // the lab has not settled (C-10), so the engine refuses to guess.
      let cashOverspending = ZERO;
      if (available < 0) {
        if (hasCardSpending.has(key(month, category.id))) {
          throw new UnsettledRule("C-10", `category ${category.id} in ${month} has card spending`);
        }
        cashOverspending = neg(available);
      }
      // A negative payment category does not reduce Ready to Assign (C-2, Lab L-2).
      if (category.kind !== "creditCardPayment")
        overSpent = add(overSpent, cashOverspending, "overspending");
      categories.set(category.id, {
        assigned: monthAssigned,
        activity: monthActivity,
        available,
        cashOverspending,
      });
      previous.set(category.id, available);
    }
    // H5 (YR-7): ATB(m) = ATB(m−1) − cash overspending of m−1 + income(m) − assigned(m);
    // income is every amount categorised to Ready to Assign, signed, split parts included (C-3).
    const income = activity.get(key(month, readyToAssignId)) ?? ZERO;
    availableToBudget = sub(
      add(sub(availableToBudget, overSpentBefore, "Ready to Assign"), income, "Ready to Assign"),
      totalAssigned.get(month) ?? ZERO,
      "Ready to Assign",
    );
    const future = assignedAfter.get(month) ?? ZERO;
    const fundedInFuture =
      availableToBudget <= 0 || future <= 0
        ? ZERO
        : availableToBudget < future
          ? availableToBudget
          : future;
    results.push({
      month,
      categories,
      availableToBudget,
      readyToAssign: sub(availableToBudget, fundedInFuture, "Ready to Assign"),
    });
    overSpentBefore = overSpent;
  }
  return { months: results };
}
