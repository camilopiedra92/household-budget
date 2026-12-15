import { add, neg, sub, ZERO, type Money } from "../money/money.ts";
import { stepOf } from "../money/precision.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { addMonths, type IsoDate, type YearMonth } from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { categoryAverages, type CategoryAverages } from "./averages.ts";
import { monthFigures, type CategoryMonth } from "./monthFigures.ts";
import { upcoming } from "./schedules.ts";
import { targetFigures, type TargetFigures } from "./targets.ts";

/**
 * The options YNAB's auto-assign offers (Auto-Assign: a guide; Lab L-102 read which the web
 * app shows).
 */
export type AutoAssignOption =
  | "assignedLastMonth"
  | "spentLastMonth"
  | "averageAssigned"
  | "averageSpent"
  | "paidLastMonth"
  | "averagePaid"
  | "reduceOverfunding"
  | "resetAvailable"
  | "resetAssigned";

/** The whole month, one category group, or the categories a person selected (FR-013). */
export type AutoAssignScope =
  | { readonly kind: "month" }
  | { readonly kind: "group"; readonly groupId: string }
  | { readonly kind: "categories"; readonly categoryIds: readonly string[] };

/** One category's new assigned amount and how much it moves. */
export interface AutoAssignChange {
  readonly categoryId: string;
  readonly assigned: Money;
  readonly delta: Money;
}

export interface AutoAssignProposal {
  readonly changes: readonly AutoAssignChange[];
}

/**
 * The categories the scope covers, in the plan's order: visible ones, in visible groups, not
 * internal (spec edge case: hidden categories are skipped).
 */
function inScope(facts: PlanFacts, scope: AutoAssignScope): RowOf<"Category">[] {
  const groups = new Map(facts.categoryGroups.map((g) => [g.id, g]));
  const selected = scope.kind === "categories" ? new Set(scope.categoryIds) : null;
  return facts.categories
    .filter((c) => c.kind === "standard" || c.kind === "creditCardPayment")
    .filter((c) => !c.hidden && !c.deleted)
    .filter((c) => {
      const group = groups.get(c.groupId);
      return group !== undefined && !group.hidden && !group.deleted;
    })
    .filter((c) => (scope.kind === "group" ? c.groupId === scope.groupId : true))
    .filter((c) => selected === null || selected.has(c.id))
    .sort(
      (a, b) =>
        (groups.get(a.groupId)?.sortOrder ?? 0) - (groups.get(b.groupId)?.sortOrder ?? 0) ||
        a.sortOrder - b.sortOrder,
    );
}

/**
 * The assigned amount an option sets (client `wrapper.pretty.js:188887-188929`): last month's
 * or the average figure, spent and paid ones sign-flipped; less the overfunding; zero; or what empties
 * the available.
 */
function valueOf(
  option: AutoAssignOption,
  cell: CategoryMonth,
  avg: CategoryAverages,
  overfunded: () => Money,
): Money {
  switch (option) {
    case "assignedLastMonth":
      return avg.assignedLastMonth;
    case "spentLastMonth":
      return neg(avg.spentLastMonth);
    case "averageAssigned":
      return avg.averageAssigned;
    case "averageSpent":
      return neg(avg.averageSpent);
    case "paidLastMonth":
      return neg(avg.paidLastMonth);
    case "averagePaid":
      return neg(avg.averagePaid);
    case "reduceOverfunding":
      return sub(cell.assigned, overfunded(), "reduce overfunding");
    case "resetAssigned":
      return ZERO;
    case "resetAvailable":
      return sub(cell.assigned, cell.available, "reset available");
  }
}

/** What a category's month needs to say how far it is overfunded. */
interface OverfundingInputs {
  readonly cell: CategoryMonth;
  readonly before: CategoryMonth | undefined;
  readonly target: RowOf<"Target"> | undefined;
  readonly figures: TargetFigures | undefined;
  /** The card's debt now, for a card payment category; else null. */
  readonly cardDebt: Money | null;
  /** The month's upcoming scheduled amount, signed (YNAB's `upcoming_transactions`). */
  readonly upcoming: Money;
}

/**
 * How much of a category's assigned is above what it needs (client
 * `calculateTotalOverFundedAmount`, `wrapper.pretty.js:140384`; Lab L-102): assigned above
 * the target's ask this month; where the target asks nothing this month, what is funded above
 * its goal (a balance target counts last month's available and this month's spending; a card
 * payment category without a target its available above the card's debt). Never so much that
 * the available after upcoming outflows falls below zero.
 */
function overfundingOf(input: OverfundingInputs): Money {
  const { cell, target, figures, cardDebt } = input;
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
      funded = add(input.before?.available ?? ZERO, cell.assigned, "overfunding");
    }
    if (funded > goal) over = sub(funded, goal, "overfunding");
  }
  const after = sub(add(cell.available, input.upcoming, "overfunding"), over, "overfunding");
  if (after >= 0) return over;
  const short = neg(after);
  return short < over ? sub(over, short, "overfunding") : ZERO;
}

/**
 * What an option would assign in a month (FR-013, research R7): every category in scope whose
 * assigned amount it changes, in the plan's order.
 */
export function autoAssignProposal(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
  option: AutoAssignOption,
  scope: AutoAssignScope,
): AutoAssignProposal {
  const figures = monthFigures(facts, today);
  const cells = figures.months.find((m) => m.month === month)?.categories;
  const before = figures.months.find((m) => m.month === addMonths(month, -1))?.categories;
  const averages = categoryAverages(figures, month, stepOf(facts.plan.currencyDecimals));
  const targets = new Map(facts.targets.map((t) => [t.categoryId, t]));
  const goals = targetFigures(facts, today, month);
  const coming = upcoming(facts, today, month);
  const balances = accountBalances(facts, today);
  const changes: AutoAssignChange[] = [];
  for (const category of inScope(facts, scope)) {
    const cell = cells?.get(category.id);
    const avg = averages.get(category.id);
    if (cell === undefined || avg === undefined) continue;
    const overfunded = () => {
      const card = category.linkedAccountId;
      const balance = card === null ? undefined : balances.get(card)?.total;
      return overfundingOf({
        cell,
        before: before?.get(category.id),
        target: targets.get(category.id),
        figures: goals.get(category.id),
        cardDebt: balance === undefined ? null : balance < 0 ? neg(balance) : ZERO,
        upcoming: coming.get(category.id)?.amount ?? ZERO,
      });
    };
    const assigned = valueOf(option, cell, avg, overfunded);
    if (assigned !== cell.assigned) {
      changes.push({
        categoryId: category.id,
        assigned,
        delta: sub(assigned, cell.assigned, "auto-assign"),
      });
    }
  }
  return { changes };
}
