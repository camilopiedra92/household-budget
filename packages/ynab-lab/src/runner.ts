import type { LabClient, MonthReading, NewTransaction } from "./client.ts";

/**
 * Runs one lab scenario in the household's YNAB "Lab" plan (research R13): clean the plan,
 * perform the steps, read YNAB's figures twice, compare with the recorded verdict.
 */

export const accountNames = {
  checking: "Lab Checking",
  cardA: "Lab Card A",
  cardB: "Lab Card B",
  cardC: "Lab Card C",
  tracking: "Lab Tracking",
} as const;
export type AccountRef = keyof typeof accountNames;

/** Where a transaction's money goes: a scenario category, Ready to Assign, or nowhere. */
export type CategoryRef = string | { readonly special: "readyToAssign" } | null;

/** Which month a step or reading is in, relative to today's month. */
export type MonthRef = "previous" | "this" | "next";

export type Step =
  | {
      readonly kind: "assign";
      readonly category: string;
      readonly amount: number;
      readonly month?: MonthRef;
    }
  | {
      /** Assigns to a card's payment category (C-2: a negative assignment there). */
      readonly kind: "assign";
      readonly card: AccountRef;
      readonly amount: number;
      readonly month?: MonthRef;
    }
  | {
      readonly kind: "transaction";
      /** Dated today, or on the 15th of the previous month, unless `day` names the day. */
      readonly month?: "previous" | "this";
      /** Day of its month, for two dates in one month (C-10's per-day order). */
      readonly day?: number;
      readonly account: AccountRef;
      readonly amount: number;
      readonly category?: CategoryRef;
      readonly transferTo?: AccountRef;
      readonly approved?: boolean;
      readonly splits?: readonly {
        readonly amount: number;
        readonly category?: CategoryRef;
        readonly transferTo?: AccountRef;
      }[];
    };

type CategoryField = "budgeted" | "activity" | "balance";

export type Reading =
  | {
      readonly label: string;
      readonly kind: "category";
      readonly category: string;
      readonly month: MonthRef;
      readonly field: CategoryField;
    }
  | {
      readonly label: string;
      readonly kind: "paymentCategory";
      readonly card: AccountRef;
      readonly month: MonthRef;
      readonly field: CategoryField;
    }
  | {
      readonly label: string;
      readonly kind: "uncategorized";
      readonly month: MonthRef;
      readonly field: CategoryField;
    }
  | { readonly label: string; readonly kind: "readyToAssignDelta"; readonly month: MonthRef }
  /** How many months past this one the plan's month list reaches. */
  | { readonly label: string; readonly kind: "monthsAhead" };

export interface Scenario {
  readonly id: string;
  readonly question: string;
  /** Scenario-local category names; created as "<id> <name>" in group "Lab scenarios". */
  readonly categories: readonly string[];
  readonly steps: readonly Step[];
  readonly readings: readonly Reading[];
  /** Milliunits per reading label, as recorded in docs/ynab-reference.md, or still pending. */
  readonly expected: "pending" | Readonly<Record<string, number>>;
}

export interface RunOptions {
  readonly planId: string;
  /** Today in the plan's time zone, `YYYY-MM-DD`. */
  readonly today: string;
  /** Pause between the two readings, so YNAB finishes recalculating. */
  readonly pauseMs: number;
}

export type ScenarioResult =
  | {
      readonly id: string;
      readonly status: "matched" | "pending";
      readonly readings: Record<string, number>;
    }
  | {
      readonly id: string;
      readonly status: "failed";
      readonly readings: Record<string, number>;
      readonly mismatches: readonly { label: string; expected: number; actual: number }[];
    }
  | { readonly id: string; readonly status: "blocked"; readonly reason: string }
  | {
      readonly id: string;
      readonly status: "unstable";
      readonly first: Record<string, number>;
      readonly second: Record<string, number>;
    };

const LAB_GROUP = "Lab scenarios";
const MEMO_PREFIX = "lab:";

const firstOfMonth = (date: string): string => `${date.slice(0, 7)}-01`;

/** A step's date: its `day` of that month, else the 15th of the previous month or today. */
function stepDate(base: string, step: { month?: "previous" | "this"; day?: number }): string {
  if (step.day !== undefined) return `${base.slice(0, 7)}-${String(step.day).padStart(2, "0")}`;
  return step.month === "previous" ? `${base.slice(0, 7)}-15` : base;
}
const shiftMonth = (month: string, delta: number): string => {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}-01`;
};
const monthsBetween = (from: string, to: string): number =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7));
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function cleanPlan(
  client: LabClient,
  planId: string,
  months: readonly string[],
): Promise<void> {
  for (const transaction of await client.listTransactions(planId)) {
    if (transaction.memo?.startsWith(MEMO_PREFIX) === true) {
      await client.deleteTransaction(planId, transaction.id);
    }
  }
  for (const month of months) {
    for (const categoryId of await client.assignedCategories(planId, month)) {
      await client.setAssigned(planId, month, categoryId, 0);
    }
  }
}

export async function runScenario(
  client: LabClient,
  scenario: Scenario,
  options: RunOptions,
): Promise<ScenarioResult> {
  const thisMonth = firstOfMonth(options.today);
  const months = {
    previous: shiftMonth(thisMonth, -1),
    this: thisMonth,
    next: shiftMonth(thisMonth, 1),
  } as const;
  const firstMonth = await client.firstMonth(options.planId);
  const usesPrevious =
    scenario.steps.some((s) => s.month === "previous") ||
    scenario.readings.some((r) => "month" in r && r.month === "previous");
  if (usesPrevious && months.previous < firstMonth) {
    return {
      id: scenario.id,
      status: "blocked",
      reason: `needs ${months.previous}, before the plan's first month ${firstMonth}`,
    };
  }
  await cleanPlan(
    client,
    options.planId,
    [months.previous, months.this, months.next].filter((m) => m >= firstMonth),
  );

  const accounts = await client.accounts(options.planId);
  const accountId = (ref: AccountRef): string => {
    const found = accounts.find((a) => a.name === accountNames[ref]);
    if (found === undefined) throw new Error(`the Lab plan has no account "${accountNames[ref]}"`);
    return found.id;
  };
  const onBudget = (ref: AccountRef) =>
    accounts.some((a) => a.name === accountNames[ref] && a.onBudget);
  const listed = await client.categories(options.planId);
  const systemCategory = (name: string, groupName?: string): string => {
    const found = listed.find(
      (c) => c.name === name && (groupName === undefined || c.groupName === groupName),
    );
    if (found === undefined) throw new Error(`the Lab plan has no category "${name}"`);
    return found.id;
  };
  const scenarioCategory = new Map<string, string>();
  for (const name of scenario.categories) {
    scenarioCategory.set(
      name,
      await client.ensureCategory(options.planId, LAB_GROUP, `${scenario.id} ${name}`),
    );
  }
  const categoryId = (ref: CategoryRef | undefined): string | null => {
    if (ref === undefined || ref === null) return null;
    if (typeof ref !== "string") return systemCategory("Inflow: Ready to Assign");
    const id = scenarioCategory.get(ref);
    if (id === undefined) throw new Error(`${scenario.id} uses undeclared category ${ref}`);
    return id;
  };

  const needsBaseline = scenario.readings.some((r) => r.kind === "readyToAssignDelta");
  const baseline: Record<MonthRef, number> = { previous: 0, this: 0, next: 0 };
  if (needsBaseline) {
    for (const ref of ["previous", "this", "next"] as const) {
      if (scenario.readings.some((r) => r.kind === "readyToAssignDelta" && r.month === ref)) {
        baseline[ref] = (await client.month(options.planId, months[ref])).toBeBudgeted;
      }
    }
  }

  const sentCategory = new Map<string, string | null>();
  for (const step of scenario.steps) {
    if (step.kind === "assign") {
      const id =
        "card" in step
          ? systemCategory(accountNames[step.card], "Credit Card Payments")
          : categoryId(step.category);
      if (id === null) throw new Error(`${scenario.id}: assign needs a category`);
      await client.setAssigned(options.planId, months[step.month ?? "this"], id, step.amount);
      continue;
    }
    // A transfer from off budget into a budget account is created from its budget side: only
    // the side created carries the category sent, and YNAB's payee memory picks the other's
    // (L-63, 2026-12-12).
    const to = step.transferTo;
    const side =
      to !== undefined && step.category === undefined && !onBudget(step.account) && onBudget(to)
        ? { ...step, account: to, transferTo: step.account, amount: -step.amount }
        : step;
    // A budget account's outflow or inflow with no category is Uncategorized, unless it is a
    // transfer to another budget account, which carries none (YNAB's own filing).
    const crossesBudget = side.transferTo !== undefined && onBudget(side.transferTo);
    const sent =
      side.category === undefined &&
      side.splits === undefined &&
      onBudget(side.account) &&
      !crossesBudget
        ? systemCategory("Uncategorized")
        : categoryId(side.category);
    const transaction: NewTransaction = {
      accountId: accountId(side.account),
      date: stepDate(step.month === "previous" ? months.previous : options.today, step),
      amount: side.amount,
      categoryId: sent,
      memo: `${MEMO_PREFIX}${scenario.id}`,
      ...(side.transferTo === undefined ? {} : { transferAccountId: accountId(side.transferTo) }),
      ...(step.approved === undefined ? {} : { approved: step.approved }),
      ...(step.splits === undefined
        ? {}
        : {
            subtransactions: step.splits.map((split) => ({
              amount: split.amount,
              categoryId: categoryId(split.category),
              ...(split.transferTo === undefined
                ? {}
                : { transferAccountId: accountId(split.transferTo) }),
            })),
          }),
    };
    const id = await client.createTransaction(options.planId, transaction);
    // YNAB lists an Uncategorized transaction with no category id (lab, 2026-12-12).
    if (step.splits === undefined)
      sentCategory.set(id, sent === systemCategory("Uncategorized") ? null : sent);
  }
  // YNAB files a transaction sent without a category under its payee's last category (L-62,
  // 2026-12-12): a run whose transaction landed elsewhere measured another scenario's data.
  const filed = await client.listTransactions(options.planId);
  if (filed.some((t) => sentCategory.has(t.id) && sentCategory.get(t.id) !== t.categoryId))
    return {
      id: scenario.id,
      status: "blocked",
      reason: `YNAB filed a ${MEMO_PREFIX}${scenario.id} transaction under a category the scenario did not name (payee memory, L-62)`,
    };

  const readAll = async (): Promise<Record<string, number>> => {
    const cache = new Map<MonthRef, MonthReading>();
    const monthReading = async (ref: MonthRef): Promise<MonthReading> => {
      const cached = cache.get(ref);
      if (cached !== undefined) return cached;
      const reading = await client.month(options.planId, months[ref]);
      cache.set(ref, reading);
      return reading;
    };
    const values: Record<string, number> = {};
    for (const reading of scenario.readings) {
      if (reading.kind === "monthsAhead") {
        values[reading.label] = monthsBetween(thisMonth, await client.lastMonth(options.planId));
        continue;
      }
      const monthData = await monthReading(reading.month);
      if (reading.kind === "readyToAssignDelta") {
        values[reading.label] = monthData.toBeBudgeted - baseline[reading.month];
        continue;
      }
      const id =
        reading.kind === "category"
          ? categoryId(reading.category)
          : reading.kind === "paymentCategory"
            ? systemCategory(accountNames[reading.card], "Credit Card Payments")
            : systemCategory("Uncategorized");
      const category = id === null ? undefined : monthData.categories[id];
      values[reading.label] = category?.[reading.field] ?? 0;
    }
    return values;
  };

  const first = await readAll();
  await pause(options.pauseMs);
  const second = await readAll();
  const unstable = Object.keys(first).some((label) => first[label] !== second[label]);
  if (unstable) return { id: scenario.id, status: "unstable", first, second };
  if (scenario.expected === "pending")
    return { id: scenario.id, status: "pending", readings: second };
  const mismatches = Object.entries(scenario.expected)
    .filter(([label, expected]) => second[label] !== expected)
    .map(([label, expected]) => ({ label, expected, actual: second[label] ?? Number.NaN }));
  return mismatches.length === 0
    ? { id: scenario.id, status: "matched", readings: second }
    : { id: scenario.id, status: "failed", readings: second, mismatches };
}
