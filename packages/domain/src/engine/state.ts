import type { PlanFacts, PlanState } from "../ontology/objects.ts";
import { isoDate } from "../time/time.ts";

/** A PlanState for tests: synthetic facts, no history, a fixed today and a person acting. */
export function stateOf(facts: PlanFacts, today = "2026-03-12", actor = "person-1"): PlanState {
  return {
    ...facts,
    moneyMovements: [],
    moneyMovementGroups: [],
    monthNotes: [],
    savedViews: [],
    savedViewCategories: [],
    savedViewPlaces: [],
    presetViewPlaces: [],
    members: [],
    payeeRenameRules: [],
    blockedImportIds: [],
    matchedPartners: [],
    migrationSource: null,
    planDeletion: null,
    today: isoDate(today),
    actor,
  };
}
