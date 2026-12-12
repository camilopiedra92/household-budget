import * as z from "zod";
import { f } from "../ontology/fields.ts";
import type { PlanState } from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";

const runInput = z.object({
  ynabPlanId: f.id().schema,
  /** The `server_knowledge` this run applied: the next run's delta starts there. */
  serverKnowledge: z.int().min(0),
  /** When the run was applied, supplied by the caller: the domain reads no clock. */
  ranAt: f.timestamp().schema,
});

/**
 * Records where a migrated plan came from and how far it has read (data-model
 * MigrationSource). Last in a run's batch, so a refused run leaves it unchanged.
 */
export const recordMigrationRun = defineAction<PlanState, z.infer<typeof runInput>>({
  name: "recordMigrationRun",
  input: runInput,
  preconditions: (state) =>
    isMigration(state.actor) ? null : migrationOnly("records where a plan was migrated from"),
  apply: (state, input): FactChange[] => [
    {
      op: state.migrationSource === null ? "insert" : "update",
      type: "MigrationSource",
      row: {
        planId: state.plan.id,
        ynabPlanId: input.ynabPlanId,
        serverKnowledge: input.serverKnowledge,
        lastRunAt: input.ranAt,
      },
    },
  ],
});
