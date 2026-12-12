import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createPerson, migrationActor } from "@ynab-v2/domain";
import {
  applyBatch,
  batchItem,
  findPlanState,
  personExists,
  planStateLoader,
  type BatchItem,
  type Database,
  type Envelope,
} from "@ynab-v2/store";
import { RateLimited, YnabApiError } from "@ynab-v2/ynab-api";
import { MigrationRefused, planToSteps } from "./map.ts";
import type { YnabReader } from "./ynab-client.ts";

/** What the migrate command talks to; tests pass a synthetic YNAB and an in-memory store. */
export interface MigrateIo {
  readonly reader: YnabReader;
  readonly db: Database;
  readonly clock: () => Date;
  readonly newId: () => string;
}

export interface MigrateInput {
  readonly ynabPlanId: string;
  /** The plan's IANA time zone, which YNAB's API does not expose (FR-014). */
  readonly timeZone: string;
  /** The owner's display name, needed only when the owner does not exist yet (R14). */
  readonly ownerName?: string;
}

export interface CommandResult {
  readonly code: 0 | 1 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

const none = () => Promise.resolve(null);
const failed = (code: 1 | 2, stderr: string): CommandResult => ({ code, stdout: "", stderr });

/**
 * Brings a YNAB plan across, or brings a migrated one up to date, as one batch: all of it or
 * nothing (FR-022 to FR-024, contracts/migration-cli.md). The plan keeps YNAB's id, so a later
 * run finds it and asks YNAB only for what changed since the stored server knowledge.
 */
export async function migrate(input: MigrateInput, io: MigrateIo): Promise<CommandResult> {
  const started = io.clock().getTime();
  try {
    const ownerId = await io.reader.userId();
    const actor = migrationActor(ownerId);
    const needsOwner = !(await personExists(io.db, ownerId));
    if (needsOwner && input.ownerName === undefined) {
      return failed(1, "the plan's owner does not exist yet: pass --owner-name <display name>");
    }
    const stored = await findPlanState(io.db, input.ynabPlanId, actor, io.clock);
    const [{ plan, serverKnowledge }, moneyMovements, moneyMovementGroups] = await Promise.all([
      io.reader.plan(input.ynabPlanId, stored?.migrationSource?.serverKnowledge),
      io.reader.moneyMovements(input.ynabPlanId),
      io.reader.moneyMovementGroups(input.ynabPlanId),
    ]);
    const steps = planToSteps(
      { plan, serverKnowledge, moneyMovements, moneyMovementGroups },
      { ownerId, timeZone: input.timeZone, now: io.clock().toISOString() },
      stored,
    );
    const envelope = (planId: string | null, stepInput: unknown): Envelope => ({
      operationId: io.newId(),
      planId,
      actor,
      input: stepInput,
    });
    const load = planStateLoader(io.clock);
    const owner =
      needsOwner && input.ownerName !== undefined
        ? [
            {
              name: createPerson.name,
              item: batchItem(
                createPerson,
                none,
                envelope(null, { personId: ownerId, displayName: input.ownerName }),
              ),
            },
          ]
        : [];
    const items: { name: string; item: BatchItem }[] = [
      ...owner,
      ...steps.map((s) => ({
        name: s.action.name,
        item:
          s.on === "none"
            ? batchItem(s.action, none, envelope(plan.id, s.input))
            : batchItem(s.action, load, envelope(plan.id, s.input)),
      })),
    ];
    const result = await applyBatch(
      io.db,
      items.map((i) => i.item),
    );
    if (!result.ok) {
      const name = items[result.index]?.name ?? "?";
      return failed(
        1,
        `step ${String(result.index + 1)} of ${String(items.length)} (${name}) was refused: ${result.error.code}: ${result.error.message}\nnothing was applied`,
      );
    }
    // The run's own record is bookkeeping, not a fact of the plan: it is not counted.
    const changes = result.results
      .flatMap((r) => (r.ok ? r.changes : []))
      .filter((c) => c.type !== "MigrationSource");
    const count = (op: string) => changes.filter((c) => c.op === op).length;
    const summary = {
      planId: plan.id,
      created: count("insert"),
      updated: count("update"),
      deleted: count("delete"),
      serverKnowledge,
      durationMs: io.clock().getTime() - started,
    };
    return { code: 0, stdout: JSON.stringify(summary), stderr: "" };
  } catch (error) {
    if (error instanceof MigrationRefused) return failed(1, error.message);
    if (error instanceof RateLimited || error instanceof YnabApiError) {
      return failed(2, error.message);
    }
    throw error;
  }
}

/**
 * Saves what the reconciliation compares beside a fresh YNAB export: YNAB's month figures, the
 * plan's server knowledge, which tells later whether YNAB changed since, and its currency
 * format, which parses the CSV amounts (contracts/migration-cli.md). Reads only.
 */
export async function snapshot(
  input: { readonly ynabPlanId: string; readonly outDir: string },
  io: { readonly reader: YnabReader },
): Promise<CommandResult> {
  try {
    const [{ months, serverKnowledge }, currencyFormat] = await Promise.all([
      io.reader.months(input.ynabPlanId),
      io.reader.currencyFormat(input.ynabPlanId),
    ]);
    if (currencyFormat === null) return failed(1, "YNAB sent no currency format for the plan");
    const save = (name: string, value: unknown) =>
      writeFile(path.join(input.outDir, name), `${JSON.stringify(value, null, 2)}\n`);
    await save("months.json", months);
    await save("server-knowledge.json", serverKnowledge);
    await save("currency-format.json", currencyFormat);
    return { code: 0, stdout: `saved 3 files in ${input.outDir}`, stderr: "" };
  } catch (error) {
    if (error instanceof RateLimited || error instanceof YnabApiError) {
      return failed(2, error.message);
    }
    throw error;
  }
}
