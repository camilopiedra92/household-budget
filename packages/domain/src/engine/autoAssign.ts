import { add, neg, remainder, sub, sum, wholeMultiples, ZERO, type Money } from "../money/money.ts";
import { roundHalfAwayToStep } from "../money/rounding.ts";
import { stepOf } from "../money/precision.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import {
  addDays,
  addMonths,
  dayIn,
  monthOf,
  weekdayCount,
  weekdayOf,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";
import { accountBalances } from "./accountBalances.ts";
import { categoryFlows } from "./activity.ts";
import { neededBy, SATURDAY } from "./neededBy.ts";
import { categoryAverages, type CategoryAverages } from "./averages.ts";
import { monthFigures, type CategoryMonth, openedThrough } from "./monthFigures.ts";
import { upcoming } from "./schedules.ts";
import { targetFigures, WEEKLY, type TargetFigures } from "./targets.ts";

/**
 * The options YNAB's auto-assign offers (Auto-Assign: a guide; Lab L-102 read which the web
 * app shows).
 */
export const autoAssignOptions = [
  "underfunded",
  "assignedLastMonth",
  "spentLastMonth",
  "averageAssigned",
  "averageSpent",
  "paidLastMonth",
  "averagePaid",
  "reduceOverfunding",
  "resetAvailable",
  "resetAssigned",
] as const;
export type AutoAssignOption = (typeof autoAssignOptions)[number];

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
  /** What the underfunded option leaves underfunded in scope; zero for the other options. */
  readonly underfundedLeft: Money;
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
  option: Exclude<AutoAssignOption, "underfunded">,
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

/** What every option reads of the plan, computed once per proposal. */
interface Context {
  readonly facts: PlanFacts;
  readonly today: IsoDate;
  readonly month: YearMonth;
  readonly cells: ReadonlyMap<string, CategoryMonth>;
  readonly before: ReadonlyMap<string, CategoryMonth> | undefined;
  readonly readyToAssign: Money;
  /** The plan's currency step in milliunits. */
  readonly step: number;
  readonly targets: ReadonlyMap<string, RowOf<"Target">>;
  readonly goals: ReadonlyMap<string, TargetFigures>;
  readonly coming: ReturnType<typeof upcoming>;
  readonly balances: ReturnType<typeof accountBalances>;
}

/** A card payment category's card balance now, or null for any other category. */
function cardBalance(ctx: Context, category: RowOf<"Category">): Money | null {
  if (category.kind !== "creditCardPayment" || category.linkedAccountId === null) return null;
  return ctx.balances.get(category.linkedAccountId)?.total ?? ZERO;
}

/**
 * What a card payment category lacks this month (client `CreditCardPaymentCategory`,
 * `wrapper.pretty.js:139949`, and `underfundedAmount`, `:145205`): the debt its available does
 * not cover, less the month's uncategorized card spending and the card spending no category
 * funded, which assigning to the payment category would not settle.
 */
function cardUnderfunded(ctx: Context, category: RowOf<"Category">, cell: CategoryMonth): Money {
  const balance = cardBalance(ctx, category) ?? ZERO;
  if (balance >= 0) return ZERO;
  const covered = add(balance, cell.available, "card underfunded");
  const uncovered = covered < 0 ? neg(covered) : ZERO;
  const uncategorizedId = ctx.facts.categories.find((c) => c.kind === "uncategorized")?.id;
  const readyToAssignId = ctx.facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  let uncategorized = ZERO;
  let spending = ZERO;
  for (const flow of categoryFlows(ctx.facts)) {
    if (flow.accountId !== category.linkedAccountId || monthOf(flow.date) !== ctx.month) continue;
    if (flow.categoryId === uncategorizedId) uncategorized = add(uncategorized, flow.amount);
    else if (flow.categoryId !== readyToAssignId) spending = add(spending, flow.amount);
  }
  // The payment category's activity is its funded spending plus its payments (H4).
  const funded = sub(cell.activity, cell.paymentsMade, "card underfunded");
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
function totalUnderfunded(ctx: Context, category: RowOf<"Category">, cell: CategoryMonth): Money {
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
    part = cardUnderfunded(ctx, category, cell);
  else part = goal?.appsUnderfunded ?? ZERO;
  const coming = ctx.coming.get(category.id)?.amount ?? ZERO;
  const after = add(add(cell.available, part), coming, "underfunded");
  return after < 0 ? add(part, neg(after), "underfunded") : part;
}

/** One entry of the underfunded order: a category, or one week of a weekly target. */
interface Entry {
  readonly category: RowOf<"Category">;
  /** One of a weekly target's weeks that a cadence of several weeks only partly covers. */
  readonly partial: boolean;
  readonly overspent: boolean;
  readonly card: boolean;
  readonly neededBy: IsoDate | null;
  readonly order: readonly [number, number];
}

/**
 * The underfunded proposal (FR-014; client `qK`, `wrapper.pretty.js:188740-188835`; Lab L-90,
 * YR-45). Over the whole month the entries are funded in YNAB's order until Ready to Assign is
 * spent, the last one partly; a selection funds each category in full.
 */
function underfundedProposal(
  ctx: Context,
  categories: readonly RowOf<"Category">[],
  scope: AutoAssignScope,
): AutoAssignProposal {
  const need = new Map<string, Money>();
  const entries: Entry[] = [];
  const reference = monthOf(ctx.today) === ctx.month ? ctx.today : dayIn(ctx.month, 1);
  const groups = new Map(ctx.facts.categoryGroups.map((g) => [g.id, g.sortOrder]));
  for (const category of categories) {
    const cell = ctx.cells.get(category.id);
    if (cell === undefined) continue;
    const total = totalUnderfunded(ctx, category, cell);
    if (total <= 0) continue;
    need.set(category.id, total);
    const target = ctx.targets.get(category.id);
    const goal = ctx.goals.get(category.id);
    const weekly = target?.cadence === WEEKLY;
    // A weekly target set this month counts its weeks from today (Lab L-91).
    const from =
      weekly && target.dueDate === null && monthOf(target.createdOn) === ctx.month
        ? reference
        : dayIn(ctx.month, 1);
    let dated: IsoDate | null = null;
    let finishesInMonth = false;
    if (target !== undefined) {
      const finish = neededBy(target, ctx.month, from);
      finishesInMonth = monthOf(finish) === ctx.month;
      if (finish >= dayIn(ctx.month, 1)) {
        dated = finish;
        // Weeks already funded move a weekly target's date on; only a weekly target has weeks
        // (client `qK`), and a card's pay-off target may have no amount to divide by.
        if (weekly) {
          const weeks = wholeMultiples(goal?.overallFunded ?? ZERO, target.amount);
          if (weeks >= 1) dated = addDays(finish, 7 * (target.cadenceFrequency ?? 1) * weeks);
        }
      }
    }
    const first = ctx.coming.get(category.id)?.firstDate ?? null;
    const base = {
      category,
      overspent: cell.available < 0,
      card: category.kind === "creditCardPayment",
      order: [groups.get(category.groupId) ?? 0, category.sortOrder] as const,
    };
    const needed = dated === null ? first : first === null || dated < first ? dated : first;
    entries.push({ ...base, partial: false, neededBy: needed });
    // Each later week is an entry of its own, dated by its weekday: when the finish date, before
    // the weeks held move it on, is in the month, one per weekday left in the first entry's
    // month from its date (client `qK`'s `g` and `daysOfWeekInMonth`).
    if (weekly && finishesInMonth && dated !== null && needed !== null) {
      const weekday =
        target.day ?? (target.dueDate === null ? SATURDAY : weekdayOf(target.dueDate));
      const count = weekdayCount(monthOf(needed), weekday, Number(needed.slice(8, 10)));
      const later = Math.max(0, count - 1);
      const cadence = target.cadenceFrequency ?? 1;
      for (let week = 1; week <= later;) {
        const partial = (later - week + 1) % cadence > 0;
        const step = partial ? 1 : cadence;
        entries.push({ ...base, partial, neededBy: addDays(dated, 7 * step * week) });
        week += step;
      }
    }
  }
  const funded = new Map<string, Money>();
  if (scope.kind === "month") {
    entries.sort(compareEntries(ctx));
    let left = ctx.readyToAssign;
    for (const entry of entries) {
      const id = entry.category.id;
      const already = funded.get(id) ?? ZERO;
      let wanted = sub(need.get(id) ?? ZERO, already);
      const target = ctx.targets.get(id);
      // A weekly entry asks one week's amount at most (a partly covered week its share of the
      // cadence), less on the first what the target holds past whole weeks. YNAB's client
      // divides unrounded; the share is rounded half away from zero to the plan's step, so
      // every assignment fits the currency (constitution I, register C-19).
      if (target?.cadence === WEEKLY && wanted > 0) {
        const share = roundHalfAwayToStep(target.amount, target.cadenceFrequency ?? 1, ctx.step);
        let cap = entry.partial ? share : target.amount;
        const held = ctx.goals.get(id)?.overallFunded ?? ZERO;
        if (already === 0 && held > 0) cap = sub(cap, remainder(held, target.amount));
        if (cap < wanted) wanted = cap;
      }
      const give = wanted < left ? wanted : left;
      if (give <= 0) continue;
      funded.set(id, add(already, give));
      left = sub(left, give, "ready to assign");
    }
  } else for (const [id, total] of need) funded.set(id, total);
  const changes: AutoAssignChange[] = [];
  for (const id of new Set(
    entries.filter((e) => funded.has(e.category.id)).map((e) => e.category.id),
  )) {
    const delta = funded.get(id) ?? ZERO;
    const assigned = add(ctx.cells.get(id)?.assigned ?? ZERO, delta, "auto-assign");
    changes.push({ categoryId: id, assigned, delta });
  }
  const underfundedLeft = sub(
    sum(need.values(), "underfunded"),
    sum(funded.values(), "underfunded"),
    "underfunded",
  );
  return { changes, underfundedLeft };
}

/**
 * YNAB's underfunded order (client `qK`'s sort; spec Clarifications; Lab L-90): overspent
 * first, other categories before card payment categories, needed in this month first, in the
 * plan's first month what was needed before today last, then by date (undated last), then
 * the plan's category order.
 */
function compareEntries(ctx: Context): (a: Entry, b: Entry) => number {
  const firstMonth = ctx.month === ctx.facts.plan.firstMonth;
  const reference = monthOf(ctx.today) === ctx.month ? ctx.today : dayIn(ctx.month, 1);
  const keys: ((e: Entry) => boolean | string | number)[] = [
    (e) => !e.overspent,
    (e) => e.card,
    (e) => e.neededBy === null || monthOf(e.neededBy) !== ctx.month,
    (e) => !firstMonth || (e.neededBy !== null && e.neededBy < reference),
    (e) => e.neededBy === null,
    (e) => e.neededBy ?? "",
    (e) => e.order[0],
    (e) => e.order[1],
  ];
  return (a, b) => {
    for (const key of keys) {
      const x = key(a);
      const y = key(b);
      if (x < y) return -1;
      if (x > y) return 1;
    }
    return 0;
  };
}

/**
 * What an option would assign in a month (FR-013, FR-014, research R7): every category in
 * scope whose assigned amount it changes, the underfunded option in its funding order and the
 * others in the plan's order.
 */
/**
 * The options auto-assign offers for a scope (client `VK`, `wrapper.pretty.js:188664`): one card
 * payment category is offered its payments in place of its spending; any other scope, the
 * spending. The client's "upcoming" and "target" options for one category are not ours
 * (research R7).
 */
export function autoAssignOffers(
  facts: PlanFacts,
  scope: AutoAssignScope,
): readonly AutoAssignOption[] {
  const categories = inScope(facts, scope);
  const oneCard = categories.length === 1 && categories[0]?.kind === "creditCardPayment";
  return autoAssignOptions.filter((option) =>
    option === "paidLastMonth" || option === "averagePaid"
      ? oneCard
      : option === "spentLastMonth" || option === "averageSpent"
        ? !oneCard
        : true,
  );
}

export function autoAssignProposal(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
  option: AutoAssignOption,
  scope: AutoAssignScope,
): AutoAssignProposal {
  // A month past the plan's last proposes as its figures show it (YR-36, review 6).
  const figures = monthFigures(openedThrough(facts, month), today);
  const result = figures.months.find((m) => m.month === month);
  const ctx: Context = {
    facts,
    today,
    month,
    cells: result?.categories ?? new Map(),
    before: figures.months.find((m) => m.month === addMonths(month, -1))?.categories,
    readyToAssign: result?.readyToAssign ?? ZERO,
    step: stepOf(facts.plan.currencyDecimals),
    targets: new Map(facts.targets.map((t) => [t.categoryId, t])),
    goals: targetFigures(facts, today, month),
    coming: upcoming(facts, today, month),
    balances: accountBalances(facts, today),
  };
  const categories = inScope(facts, scope);
  if (option === "underfunded") return underfundedProposal(ctx, categories, scope);
  const averages = categoryAverages(figures, month, ctx.step);
  const changes: AutoAssignChange[] = [];
  for (const category of categories) {
    const cell = ctx.cells.get(category.id);
    const avg = averages.get(category.id);
    if (cell === undefined || avg === undefined) continue;
    const overfunded = () => {
      const balance = cardBalance(ctx, category);
      return overfundingOf({
        cell,
        before: ctx.before?.get(category.id),
        target: ctx.targets.get(category.id),
        figures: ctx.goals.get(category.id),
        cardDebt: balance === null ? null : balance < 0 ? neg(balance) : ZERO,
        upcoming: ctx.coming.get(category.id)?.amount ?? ZERO,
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
  return { changes, underfundedLeft: ZERO };
}
