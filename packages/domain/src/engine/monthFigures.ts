import { add, neg, sub, ZERO, type Money } from "../money/money.ts";
import { creditAccountTypes, isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import { addMonths, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { categoryFlows } from "./activity.ts";
import { atStep } from "./atStep.ts";
import { CardLedger } from "./creditCards.ts";

/**
 * The budgeting engine's month figures (research R8). Pure: every input is a fact or `today`.
 * Each rule cites its source: a YNAB support article, or its docs/ynab-reference.md row.
 */

export interface CategoryMonth {
  /** A card payment category: its activity is the card's funded spending and payments (H4). */
  readonly payment: boolean;
  /** Last month's available carried in: only a positive one carries (H1, YR-1). */
  readonly cashLeftOver: Money;
  readonly assigned: Money;
  readonly activity: Money;
  readonly available: Money;
  /** The part of a negative available that is cash overspending (H2/H3, YR-35). */
  readonly cashOverspending: Money;
  /** The part that is credit overspending: unfunded card spending that became debt. */
  readonly creditOverspending: Money;
  /**
   * The activity on credit accounts, YNAB's `credit_outflows` (analysis dataset, 351 of 351
   * category months; research R13); the rest of the activity is `cash_outflows`. Zero for a
   * card payment category, whose activity is its own line.
   */
  readonly creditSpending: Money;
  /** A card payment category's payments: minus the month's transfers into the card; else zero. */
  readonly paymentsMade: Money;
  /**
   * The part of paymentsMade that came from other cards: in Payments Made, but no cash, so not
   * taken from Funded Spending (Lab L-118, YR-73). Zero for any other category.
   */
  readonly paymentsFromCards: Money;
}

/** A card payment category's payments that are not from another card: the plan's own cash. */
export const cashPayments = (c: CategoryMonth): Money =>
  sub(c.paymentsMade, c.paymentsFromCards, "cash payments");

/**
 * A card payment category's Funded Spending: its activity less the payments that are not from
 * another card (Lab L-118, YR-73; the client's `fundedSpendingThisMonth`).
 */
export const fundedSpending = (c: CategoryMonth): Money =>
  sub(c.activity, cashPayments(c), "funded spending");

export interface MonthResult {
  readonly month: YearMonth;
  readonly categories: ReadonlyMap<string, CategoryMonth>;
  /** H5's running total before money assigned to later months is set aside. */
  readonly availableToBudget: Money;
  /** What YNAB shows as Ready to Assign for the month (H5). */
  readonly readyToAssign: Money;
  /** H5's terms, in YNAB's client names (YR-7, research R13): the previous month's availableToBudget. */
  readonly leftOver: Money;
  /** The previous month's cash overspending, which this month's Ready to Assign covers. */
  readonly cashOverspendingBefore: Money;
  /**
   * The month's income filed to Ready to Assign, a card's beyond its debt included: YNAB's Ready
   * to Assign inflows (`immediate_income`; Lab L-101, L-118, YR-13, YR-73). With
   * inflowFromDebtAccounts it is H5's income.
   */
  readonly readyToAssignInflows: Money;
  /**
   * What the month's transfers on cards add to Ready to Assign, on YNAB's own line (Lab L-118,
   * YR-73): new debt moved into a budget account, a payment beyond a card's debt.
   */
  readonly inflowFromDebtAccounts: Money;
  readonly assigned: Money;
  /** The part of availableToBudget set aside for later months' assignments (`fundedInFuture`). */
  readonly assignedInFuture: Money;
}

export interface Figures {
  readonly months: readonly MonthResult[];
}

const later = (a: YearMonth, b: YearMonth): YearMonth => (a > b ? a : b);
const earlier = (a: YearMonth, b: YearMonth): YearMonth => (a < b ? a : b);

/**
 * The facts as seen from a month past the plan's last: that month opened, as viewing or
 * assigning in it opens it (register YR-36), so every figure reaches it.
 */
export function openedThrough(facts: PlanFacts, month: YearMonth): PlanFacts {
  return month > facts.plan.lastMonth
    ? { ...facts, plan: { ...facts.plan, lastMonth: month } }
    : facts;
}

/**
 * Range (research R8): from the earliest of the plan's first month, first transaction and
 * first assignment, to the month after the later of today's month and the plan's last month,
 * the furthest month anyone has assigned in (register YR-36, Lab L-46 to L-48, 2026-12-12).
 */
export function monthRange(facts: PlanFacts, today: IsoDate): YearMonth[] {
  let first = facts.plan.firstMonth;
  const last = addMonths(later(monthOf(today), facts.plan.lastMonth), 1);
  for (const t of facts.transactions) first = earlier(first, monthOf(t.date));
  for (const a of facts.assignments) first = earlier(first, a.month);
  const months: YearMonth[] = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) months.push(m);
  return months;
}

const key = (month: YearMonth, category: string): string => `${month}|${category}`;

export function monthFigures(stored: PlanFacts, today: IsoDate): Figures {
  const facts = atStep(stored);
  const months = monthRange(facts, today);
  const assigned = new Map<string, Money>();
  for (const a of facts.assignments) assigned.set(key(a.month, a.categoryId), a.amount);

  const flows = categoryFlows(facts);
  const activity = new Map<string, Money>();
  // Category activity on credit accounts is YNAB's `credit_outflows` (research R13, YR-56).
  const credit = new Set(
    facts.accounts.filter((a) => creditAccountTypes.includes(a.type)).map((a) => a.id),
  );
  const creditActivity = new Map<string, Money>();
  for (const flow of flows) {
    if (credit.has(flow.accountId)) {
      const c = key(monthOf(flow.date), flow.categoryId);
      creditActivity.set(
        c,
        add(creditActivity.get(c) ?? ZERO, flow.amount, `category ${flow.categoryId}`),
      );
    }
    const k = key(monthOf(flow.date), flow.categoryId);
    activity.set(k, add(activity.get(k) ?? ZERO, flow.amount, `category ${flow.categoryId}`));
  }
  const cards = new CardLedger(facts, flows);
  const readyToAssignId = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  if (readyToAssignId === undefined) throw new Error("the plan has no Ready to Assign category");
  // A payment category's Payments Made: minus the month's transfers into its card from a budget
  // account, cards included (client `paymentsMadeThisMonth`; Lab L-101, YR-56).
  const onBudget = new Set(facts.accounts.filter((a) => isOnBudget(a.type)).map((a) => a.id));
  const paymentOf = new Map(
    facts.categories
      .filter((c) => c.kind === "creditCardPayment" && c.linkedAccountId !== null)
      .map((c) => [c.linkedAccountId, c.id]),
  );
  const paymentsMade = new Map<string, Money>();
  const paymentsFromCards = new Map<string, Money>();
  // A transfer part of a split on the card counts as the transfer it would be (YR-10, L-50).
  const parents = new Map(facts.transactions.map((t) => [t.id, t]));
  const legs = [
    ...facts.transactions,
    ...facts.subtransactions.flatMap((p) => {
      const parent = parents.get(p.transactionId);
      return parent === undefined ? [] : [{ ...p, accountId: parent.accountId, date: parent.date }];
    }),
  ];
  for (const t of legs) {
    const id = paymentOf.get(t.accountId);
    if (id === undefined || t.amount <= 0) continue;
    if (t.transferAccountId === null || !onBudget.has(t.transferAccountId)) continue;
    const k = key(monthOf(t.date), id);
    paymentsMade.set(k, sub(paymentsMade.get(k) ?? ZERO, t.amount, `payment ${id}`));
    if (paymentOf.has(t.transferAccountId)) {
      paymentsFromCards.set(k, sub(paymentsFromCards.get(k) ?? ZERO, t.amount, `payment ${id}`));
    }
  }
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
    // H1 rollover: only a positive balance carries; overspending resets to zero
    // (https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi; YR-1).
    const rollover = (id: string, extra: Money) => {
      const before = previous.get(id) ?? ZERO;
      const carry = before > 0 ? before : ZERO;
      const monthAssigned = assigned.get(key(month, id)) ?? ZERO;
      const monthActivity = add(activity.get(key(month, id)) ?? ZERO, extra, `category ${id}`);
      const available = add(
        add(carry, monthAssigned, `category ${id}`),
        monthActivity,
        `category ${id}`,
      );
      return { cashLeftOver: carry, assigned: monthAssigned, activity: monthActivity, available };
    };
    const spending = cells.filter((c) => c.kind !== "creditCardPayment");
    const figures = new Map(spending.map((c) => [c.id, rollover(c.id, ZERO)]));
    const card = cards.month(month, (id) => figures.get(id)?.available ?? ZERO);
    for (const category of spending) {
      const f = figures.get(category.id);
      if (f === undefined) throw new Error("computed above");
      // Of a negative available, the card spending that became new debt is credit
      // overspending and the rest is cash; only cash lowers next month's Ready to Assign
      // (https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi; YR-35).
      const creditOverspending = card.creditOverspending.get(category.id) ?? ZERO;
      const cashOverspending =
        f.available < 0 ? sub(neg(f.available), creditOverspending, "overspending") : ZERO;
      overSpent = add(overSpent, cashOverspending, "overspending");
      categories.set(category.id, {
        ...f,
        cashOverspending,
        creditOverspending,
        payment: false,
        creditSpending: creditActivity.get(key(month, category.id)) ?? ZERO,
        paymentsMade: ZERO,
        paymentsFromCards: ZERO,
      });
      previous.set(category.id, f.available);
    }
    for (const category of cells.filter((c) => c.kind === "creditCardPayment")) {
      // Funded card spending, refunds and payments move the payment category (H4, YR-5,
      // YR-35). A negative one is all cash overspending and lowers next month's Ready to
      // Assign, whatever made it so: payments (C-2, Lab L-38, L-39), refunds paying the card's
      // debt (L-73 to L-76) or a negative assignment (L-77).
      const f = rollover(category.id, card.payment.get(category.id) ?? ZERO);
      const cashOverspending = f.available < 0 ? neg(f.available) : ZERO;
      overSpent = add(overSpent, cashOverspending, "overspending");
      categories.set(category.id, {
        ...f,
        cashOverspending,
        creditOverspending: ZERO,
        payment: true,
        creditSpending: ZERO,
        paymentsMade: paymentsMade.get(key(month, category.id)) ?? ZERO,
        paymentsFromCards: paymentsFromCards.get(key(month, category.id)) ?? ZERO,
      });
      previous.set(category.id, f.available);
    }
    // H5 (YR-7): ATB(m) = ATB(m−1) − cash overspending of m−1 + income(m) − assigned(m);
    // income is every amount categorised to Ready to Assign, signed, split parts included (C-3),
    // card debt filed there excepted (L-8, L-31), plus what transfers on cards add, shown on its
    // own line (L-7, L-118).
    const income = add(
      activity.get(key(month, readyToAssignId)) ?? ZERO,
      card.readyToAssign,
      "Ready to Assign",
    );
    const leftOver = availableToBudget;
    const monthAssigned = totalAssigned.get(month) ?? ZERO;
    availableToBudget = sub(
      add(
        add(sub(availableToBudget, overSpentBefore, "Ready to Assign"), income, "Ready to Assign"),
        card.fromDebt,
        "Ready to Assign",
      ),
      monthAssigned,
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
      leftOver,
      cashOverspendingBefore: overSpentBefore,
      readyToAssignInflows: income,
      inflowFromDebtAccounts: card.fromDebt,
      assigned: monthAssigned,
      assignedInFuture: fundedInFuture,
    });
    overSpentBefore = overSpent;
  }
  return { months: results };
}
