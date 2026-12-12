import type { PlanFacts, PlanState } from "../ontology/objects.ts";
import { isoDate } from "../time/time.ts";

/** A PlanState for tests: synthetic facts, no history, a fixed today. */
export function stateOf(facts: PlanFacts, today = "2026-03-12"): PlanState {
  return { ...facts, moneyMovements: [], today: isoDate(today) };
}
