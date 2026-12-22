import { applyChanges, runAction, stateOf, type PlanState } from "@ynab-v2/domain";
import type { MigrationStep } from "./map.ts";

/**
 * Test support: applies a migration's steps through the real Actions to an in-memory plan, so
 * map and diff tests see what the domain accepts without a database. Row keys follow the
 * ontology; the store's own constraints are proven by the PGlite tests (T043).
 */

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
        accountPlaces: [],
        categoryGroups: [],
        categories: [],
        payees: [],
        transactions: [],
        subtransactions: [],
        assignments: [],
        targets: [],
        targetSnoozes: [],
        expectedIncomes: [],
        scheduledTransactions: [],
        scheduledSubtransactions: [],
      } as unknown as Parameters<typeof stateOf>[0];
      state = stateOf(empty, today, actor);
      state = applyChanges(
        state,
        result.changes.filter((c) => c.type !== "Plan"),
      );
      continue;
    }
    state = applyChanges(state, result.changes);
  }
  if (state === null) throw new Error("no steps");
  return state;
}
