import { add, neg, sub, ZERO, type Money } from "../money/money.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { addMonths, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { categoryFlows } from "./activity.ts";
import { atStep } from "./atStep.ts";
import { fundedSpending, type CategoryMonth, type Figures } from "./monthFigures.ts";
import { upcoming } from "./schedules.ts";
import { targetFigures, type TargetFigures } from "./targets.ts";

/** Sorts categories in the plan's order: their group's, then their own. */
export function inPlanOrder(
  facts: PlanFacts,
): (a: RowOf<"Category">, b: RowOf<"Category">) => number {
  const groups = new Map(facts.categoryGroups.map((g) => [g.id, g.sortOrder]));
  return (a, b) =>
    (groups.get(a.groupId) ?? 0) - (groups.get(b.groupId) ?? 0) || a.sortOrder - b.sortOrder;
}

/**
 * The categories a plan shows, in its order: standard and card payment ones, neither they nor
 * their group hidden or deleted. Auto-assign and the views take these (spec edge case of 003;
 * research R7 of 004).
 */
export function shownCategories(facts: PlanFacts): RowOf<"Category">[] {
  const shown = new Set(
    facts.categoryGroups.filter((g) => !g.hidden && !g.deleted).map((g) => g.id),
  );
  return facts.categories
    .filter((c) => c.kind === "standard" || c.kind === "creditCardPayment")
    .filter((c) => !c.hidden && !c.deleted && shown.has(c.groupId))
    .sort(inPlanOrder(facts));
}

/** What the funding rules read of the plan in one month, computed once for every category. */
export interface Funding {
  readonly facts: PlanFacts;
  readonly today: IsoDate;
  readonly month: YearMonth;
  readonly cells: ReadonlyMap<string, CategoryMonth>;
  readonly before: ReadonlyMap<string, CategoryMonth> | undefined;
  readonly targets: ReadonlyMap<string, RowOf<"Target">>;
  readonly goals: ReadonlyMap<string, TargetFigures>;
  readonly coming: ReturnType<typeof upcoming>;
  readonly balances: ReturnType<typeof accountBalances>;
}

/** The month's funding inputs, from figures that reach it (`openedThrough`). */
export function fundingOf(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
  figures: Figures,
): Funding {
  const cellsOf = (m: YearMonth) => figures.months.find((f) => f.month === m)?.categories;
  return {
    facts: atStep(facts),
    today,
    month,
    cells: cellsOf(month) ?? new Map<string, CategoryMonth>(),
    before: cellsOf(addMonths(month, -1)),
    targets: new Map(facts.targets.map((t) => [t.categoryId, t])),
    goals: targetFigures(facts, today, month),
    coming: upcoming(facts, today, month),
    balances: accountBalances(facts, today),
  };
}

/** A card payment category's card balance now, or null for any other category. */
function cardBalance(ctx: Funding, category: RowOf<"Category">): Money | null {
  if (category.kind !== "creditCardPayment" || category.linkedAccountId === null) return null;
  return ctx.balances.get(category.linkedAccountId)?.total ?? ZERO;
}

/**
 * How much of a category's assigned is above what it needs (client
 * `calculateTotalOverFundedAmount`, `wrapper.pretty.js:140384`; Lab L-102): assigned above
 * the target's ask this month; where the target asks nothing this month, what is funded above
 * its goal (a balance target counts last month's available and this month's spending; a card
 * payment category without a target its available above the card's debt). Never so much that
 * the available after upcoming outflows falls below zero.
 */
export function totalOverfunded(
  ctx: Funding,
  category: RowOf<"Category">,
  cell: CategoryMonth,
): Money {
  const target = ctx.targets.get(category.id);
  const figures = ctx.goals.get(category.id)?.apps;
  const balance = cardBalance(ctx, category);
  const cardDebt = balance === null ? null : balance < 0 ? neg(balance) : ZERO;
  const ask = figures?.needThisMonth ?? ZERO;
  let over = ZERO;
  if (ask > 0) {
    if (cell.assigned > ask) over = sub(cell.assigned, ask, "overfunding");
  } else {
    let goal = figures?.goal ?? cardDebt ?? ZERO;
    let funded =
      target === undefined && cardDebt !== null ? cell.available : (figures?.overallFunded ?? ZERO);
    if (target?.kind === "targetBalance" && figures !== undefined) {
      goal = sub(goal, cell.activity, "overfunding");
      funded = add(ctx.before?.get(category.id)?.available ?? ZERO, cell.assigned, "overfunding");
    }
    if (funded > goal) over = sub(funded, goal, "overfunding");
  }
  const coming = ctx.coming.get(category.id)?.amount ?? ZERO;
  const after = sub(add(cell.available, coming, "overfunding"), over, "overfunding");
  if (after >= 0) return over;
  const short = neg(after);
  return short < over ? sub(over, short, "overfunding") : ZERO;
}

/**
 * Which part of a card's uncovered debt counts: `whole`, or `toAssign`, what assigning to its
 * payment category would settle (client `Nf.IncludeAllUnderfunding` and
 * `OnlyUnderfundedAmountToAssign`, `wrapper.pretty.js:150570`; Lab L-151; research R7 of 004).
 */
export type CardDebt = "whole" | "toAssign";

/**
 * What a card payment category lacks this month (client `CreditCardPaymentCategory`,
 * `wrapper.pretty.js:139949`, and `underfundedAmount`, `:145205`): the debt its available does
 * not cover; for `toAssign`, less the month's uncategorized card spending and the card spending no category
 * funded, which assigning to the payment category would not settle.
 */
function cardUnderfunded(
  ctx: Funding,
  category: RowOf<"Category">,
  cell: CategoryMonth,
  debt: CardDebt,
): Money {
  const balance = cardBalance(ctx, category) ?? ZERO;
  if (balance >= 0) return ZERO;
  const covered = add(balance, cell.available, "card underfunded");
  const uncovered = covered < 0 ? neg(covered) : ZERO;
  if (debt === "whole") return uncovered;
  const uncategorizedId = ctx.facts.categories.find((c) => c.kind === "uncategorized")?.id;
  const readyToAssignId = ctx.facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  let uncategorized = ZERO;
  let spending = ZERO;
  for (const flow of categoryFlows(ctx.facts)) {
    if (flow.accountId !== category.linkedAccountId || monthOf(flow.date) !== ctx.month) continue;
    if (flow.categoryId === uncategorizedId) uncategorized = add(uncategorized, flow.amount);
    else if (flow.categoryId !== readyToAssignId) spending = add(spending, flow.amount);
  }
  // Funded Spending, as the client's `overspentAmount` reads it (`fundedSpendingThisMonth`,
  // `wrapper.pretty.js:139895`): activity less the payments that are not from another card,
  // the breakdown's line (Lab L-118, YR-73).
  const funded = fundedSpending(cell);
  const unfunded = add(spending, funded, "card underfunded");
  const overspent = unfunded < 0 ? neg(unfunded) : ZERO;
  const unassigned = uncategorized < 0 ? neg(uncategorized) : ZERO;
  const remaining = sub(sub(uncovered, unassigned), overspent, "card underfunded");
  return remaining > 0 ? remaining : ZERO;
}

/**
 * A category's total underfunded (client `calculateTotalUnderfundedAmount`,
 * `wrapper.pretty.js:140364-140371`; YR-45): its target's underfunded as the apps show it,
 * nothing when snoozed, a card payment category's own figure where its target does not apply
 * from this month on; plus what brings available after upcoming outflows back to zero.
 */
export function totalUnderfunded(
  ctx: Funding,
  category: RowOf<"Category">,
  cell: CategoryMonth,
  debt: CardDebt,
): Money {
  const goal = ctx.goals.get(category.id);
  const target = ctx.targets.get(category.id);
  const card = cardBalance(ctx, category) !== null;
  const payOffDue =
    target?.kind === "targetBalanceByDate" &&
    target.dueDate !== null &&
    monthOf(target.dueDate) === ctx.month;
  let part: Money;
  // A snoozed target's part is already zero in the apps' figure; a card payment category
  // cannot be snoozed (client `canGoalBeSnoozed`).
  if (card && ctx.month >= monthOf(ctx.today) && (goal === undefined || payOffDue))
    part = cardUnderfunded(ctx, category, cell, debt);
  else part = goal?.apps.underfunded ?? ZERO;
  const coming = ctx.coming.get(category.id)?.amount ?? ZERO;
  const after = add(add(cell.available, part), coming, "underfunded");
  return after < 0 ? add(part, neg(after), "underfunded") : part;
}
