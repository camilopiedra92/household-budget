import {
  objectTypes,
  runAction,
  stateOf,
  type FactChange,
  type ObjectTypeName,
  type PlanState,
} from "@ynab-v2/domain";
import type { MigrationStep } from "./map.ts";

/**
 * Test support: applies a migration's steps through the real Actions to an in-memory plan, so
 * map and diff tests see what the domain accepts without a database. Row keys follow the
 * ontology; the store's own constraints are proven by the PGlite tests (T043).
 */

const collections = {
  Account: "accounts",
  CategoryGroup: "categoryGroups",
  Category: "categories",
  Payee: "payees",
  Transaction: "transactions",
  Subtransaction: "subtransactions",
  Assignment: "assignments",
  MoneyMovement: "moneyMovements",
  MoneyMovementGroup: "moneyMovementGroups",
  MonthNote: "monthNotes",
  PlanMember: "members",
} as const satisfies Partial<Record<ObjectTypeName, keyof PlanState>>;

type Row = Record<string, unknown>;

const sameKey = (type: ObjectTypeName, a: Row, b: Row): boolean =>
  objectTypes[type].key.every((field) => a[field] === b[field]);

function applyChange(state: PlanState, change: FactChange): PlanState {
  if (change.type === "Plan") {
    if (change.op === "delete") throw new Error("a plan is not deleted here");
    return { ...state, plan: { ...state.plan, ...change.row } };
  }
  if (change.type === "MigrationSource") {
    if (change.op === "delete") throw new Error("a migration source is not deleted");
    return {
      ...state,
      migrationSource: { ...state.migrationSource, ...change.row } as PlanState["migrationSource"],
    };
  }
  if (change.type === "Person" || change.type === "Operation") {
    throw new Error(`${change.type} is not part of a plan's state`);
  }
  const name = collections[change.type];
  const rows = state[name] as unknown as Row[];
  const key = change.op === "delete" ? change.key : change.row;
  const index = rows.findIndex((r) => sameKey(change.type, r, key));
  const next = [...rows];
  if (change.op === "insert") {
    if (index !== -1) throw new Error(`${change.type} inserted twice`);
    next.push(change.row);
  } else if (index === -1) {
    throw new Error(`${change.type} ${change.op} of a missing row`);
  } else if (change.op === "update") {
    next[index] = { ...next[index], ...change.row };
  } else {
    next.splice(index, 1);
  }
  return { ...state, [name]: next };
}

/** Runs each step as `actor`, throwing on the first refusal with its code and message. */
export function applySteps(
  steps: readonly MigrationStep[],
  actor: string,
  today: string,
  start: PlanState | null = null,
): PlanState {
  let state = start;
  for (const { action, input } of steps) {
    const result = runAction(action as never, state as never, input);
    if (!result.ok) {
      throw new Error(`${action.name} refused: ${result.error.code} ${result.error.message}`);
    }
    if (state === null) {
      const plan = result.changes.find((c) => c.type === "Plan");
      if (plan?.op !== "insert") throw new Error("the first step must create the plan");
      const empty = {
        plan: plan.row,
        accounts: [],
        categoryGroups: [],
        categories: [],
        payees: [],
        transactions: [],
        subtransactions: [],
        assignments: [],
      } as unknown as Parameters<typeof stateOf>[0];
      state = stateOf(empty, today, actor);
      for (const change of result.changes.filter((c) => c.type !== "Plan")) {
        state = applyChange(state, change);
      }
      continue;
    }
    for (const change of result.changes) state = applyChange(state, change);
  }
  if (state === null) throw new Error("no steps");
  return state;
}
