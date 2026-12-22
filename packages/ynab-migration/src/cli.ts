import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createPerson, isoDate, migrationActor } from "@ynab-v2/domain";
import {
  applyBatch,
  batchItem,
  findPlanState,
  loadPlanFacts,
  migratedKnowledge,
  personExists,
  PlanDeleted,
  planStateLoader,
  todayIn,
  type BatchItem,
  type Database,
  type Envelope,
} from "@ynab-v2/store";
import { RateLimited, YnabApiError } from "@ynab-v2/ynab-api";
import { MigrationRefused, planToSteps } from "./map.ts";
import {
  compareExport,
  compareFacts,
  comparePartners,
  comparePublished,
  resendImports,
  type ExportFiles,
} from "./reconcile.ts";
import type { PlanDetail } from "ynab";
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
  readonly code: 0 | 1 | 2 | 3;
  readonly stdout: string;
  readonly stderr: string;
}

const none = () => Promise.resolve(null);

/**
 * YNAB's plan as it stands, with what it deleted since the stored knowledge (research R11).
 * A re-run maps the whole plan, not only the delta: what YNAB has not changed since the last
 * run still reaches the store when the migration has learned to carry it since (the real
 * plans, migrated before targets and schedules were carried, held none of them on
 * 2026-12-20). A whole read leaves deleted entities out (both real plans' reads: none), so
 * the delta's deletions are added to it.
 */
async function currentPlan(
  reader: YnabReader,
  planId: string,
  knowledge: number | undefined,
): Promise<{ plan: PlanDetail; serverKnowledge: number }> {
  if (knowledge === undefined) return reader.plan(planId);
  const [whole, delta] = await Promise.all([reader.plan(planId), reader.plan(planId, knowledge)]);
  if (whole.serverKnowledge !== delta.serverKnowledge)
    throw changedDuringRead(whole.serverKnowledge, delta.serverKnowledge);
  const plan: Record<string, unknown> = { ...whole.plan };
  for (const [key, entries] of Object.entries(delta.plan)) {
    if (!Array.isArray(entries)) continue;
    // At one server knowledge, the whole read holds every entity the delta has not deleted.
    const deleted = (entries as readonly { deleted?: boolean }[]).filter((e) => e.deleted === true);
    if (deleted.length > 0) plan[key] = [...((plan[key] ?? []) as readonly unknown[]), ...deleted];
  }
  return { plan: plan as unknown as PlanDetail, serverKnowledge: whole.serverKnowledge };
}
const changedDuringRead = (first: number, then: number) =>
  new YnabApiError(
    "changed_during_read",
    `YNAB changed while the plan was read (server knowledge ${String(first)}, then ${String(then)}): run again`,
  );
const failed = (code: 1 | 2, stderr: string): CommandResult => ({ code, stdout: "", stderr });

/**
 * Brings a YNAB plan across, or brings a migrated one up to date, as one batch: all of it or
 * nothing (FR-022 to FR-024, contracts/migration-cli.md). The plan keeps YNAB's id, so a later
 * run finds it and applies only what differs from the stored plan.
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
    const [{ plan, serverKnowledge }, moneyMovements, moneyMovementGroups, history] =
      await Promise.all([
        currentPlan(io.reader, input.ynabPlanId, stored?.migrationSource?.serverKnowledge),
        io.reader.moneyMovements(input.ynabPlanId),
        io.reader.moneyMovementGroups(input.ynabPlanId),
        io.reader.everyTransaction(input.ynabPlanId),
      ]);
    // A partner or deletion read at another knowledge would not match the plan it is mapped with.
    if (history.serverKnowledge !== serverKnowledge)
      throw changedDuringRead(serverKnowledge, history.serverKnowledge);
    const steps = planToSteps(
      {
        plan,
        serverKnowledge,
        moneyMovements,
        moneyMovementGroups,
        transactionHistory: history.transactions,
      },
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
    if (error instanceof MigrationRefused || error instanceof PlanDeleted)
      return failed(1, error.message);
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

/**
 * Reads an export folder: YNAB's Plan.csv and Register.csv, whose names carry the export date
 * ("<plan> as of YYYY-MM-DD HH-MM - Plan.csv"), and the three files `ynab-snapshot` saved.
 */
async function readExport(dir: string): Promise<ExportFiles & { readonly knowledge: number }> {
  const entries = await readdir(dir);
  const one = (suffix: string) => {
    const found = entries.filter((e) => e.endsWith(suffix));
    if (found.length !== 1)
      throw new ExportUnreadable(`${dir} holds ${String(found.length)} files ending "${suffix}"`);
    return found[0] ?? "";
  };
  const planFile = one(" - Plan.csv");
  const stamp = / as of (\d{4}-\d{2}-\d{2}) \d{2}-\d{2} - Plan\.csv$/.exec(planFile);
  if (stamp?.[1] === undefined) throw new ExportUnreadable(`${planFile} carries no "as of" date`);
  const text = (name: string) => readFile(path.join(dir, name), "utf8");
  const json = async (name: string): Promise<unknown> => JSON.parse(await text(name)) as unknown;
  const knowledge = await json("server-knowledge.json");
  if (typeof knowledge !== "number")
    throw new ExportUnreadable("server-knowledge.json holds no number");
  return {
    planCsv: await text(planFile),
    registerCsv: await text(one(" - Register.csv")),
    months: (await json("months.json")) as ExportFiles["months"],
    currencyFormat: (await json("currency-format.json")) as ExportFiles["currencyFormat"],
    exportDate: isoDate(stamp[1]),
    knowledge,
  };
}

class ExportUnreadable extends Error {}

/**
 * Compares a migrated plan with YNAB's export of it (T045, FR-025, contracts/migration-cli.md).
 * It reads the whole plan from YNAB: if its server knowledge moved since the export, the export
 * no longer describes the plan and it refuses to judge (exit 3). Otherwise that read is YNAB's
 * plan at the export: every transaction and part is compared with it (research R16), and so are
 * the figures YNAB computed, target figures, Age of Money and balances, and every schedule
 * (FR-024, research R11).
 */
export async function reconcileCommand(
  input: {
    readonly ynabPlanId: string;
    readonly exportDir: string;
    readonly resendImports?: boolean;
  },
  io: { readonly reader: YnabReader; readonly db: Database; readonly clock: () => Date },
): Promise<CommandResult> {
  try {
    const files = await readExport(input.exportDir);
    const [{ plan, serverKnowledge }, history] = await Promise.all([
      io.reader.plan(input.ynabPlanId),
      io.reader.everyTransaction(input.ynabPlanId),
    ]);
    // Before any comparison: it refuses a plan its owner deleted, whatever YNAB answered.
    const migratedAt = await migratedKnowledge(io.db, input.ynabPlanId);
    const moved = [serverKnowledge, history.serverKnowledge].find((k) => k !== files.knowledge);
    if (moved !== undefined)
      return {
        code: 3,
        stdout: "",
        stderr: `YNAB changed since the export (server knowledge ${String(files.knowledge)}, now ${String(moved)}): export the plan again and rerun ynab-snapshot`,
      };
    if (migratedAt === null)
      return failed(1, `plan ${input.ynabPlanId} is not migrated: run pnpm migrate first`);
    // The facts must be YNAB's at the export, or a difference may only be a later edit.
    if (migratedAt !== files.knowledge)
      return failed(
        1,
        `migrated at server knowledge ${String(migratedAt)}, the export at ${String(files.knowledge)}: run pnpm migrate, then reconcile`,
      );
    const facts = await loadPlanFacts(io.db, input.ynabPlanId);
    // The plan as its owner holds it: the resent imports arrive as the owner's would.
    const state = await findPlanState(io.db, input.ynabPlanId, facts.plan.ownerId, io.clock);
    if (state === null) throw new Error(`plan ${input.ynabPlanId} vanished while it was read`);
    // YNAB computed its figures for today in the plan's zone, as the read is live.
    const today = isoDate(todayIn(facts.plan.timeZone, io.clock()));
    const partners = comparePartners(state, plan, history.transactions);
    const resent =
      input.resendImports === true
        ? resendImports(state, plan, history.transactions, () => randomUUID())
        : null;
    const differences = [
      ...compareExport(facts, files),
      ...compareFacts(facts, plan),
      ...comparePublished(facts, plan, today),
      ...partners.differences,
      ...(resent?.differences ?? []),
    ];
    const lines = differences.map((d) => [d.month, d.subject, d.figure, d.ynab, d.ours].join(", "));
    return {
      code: differences.length === 0 ? 0 : 1,
      stdout: [
        ...lines,
        `partners: ${String(partners.unread)} unread`,
        // YNAB's API publishes no rule: the ones the data implies are all a migration carries (R13).
        `rules: ${String(state.payeeRenameRules.length)} implied (YNAB's API publishes no CONTAINS rule, hand-made IS rule or "don't rename" setting: copy them from Manage Payees at cutover)`,
        // Nor these, which the owner settled or made by hand in YNAB (feature 004, R13).
        "by hand at cutover (YNAB's API publishes none of it): pair each loan with its category after the last run, enter the expected income, order and star the accounts, save the views again",
        ...(resent === null ? [] : [`imports resent: ${String(resent.sent)}`]),
        `${String(differences.length)} differences`,
      ].join("\n"),
      stderr: "",
    };
  } catch (error) {
    if (error instanceof ExportUnreadable || error instanceof PlanDeleted)
      return failed(1, error.message);
    if (error instanceof RateLimited || error instanceof YnabApiError)
      return failed(2, error.message);
    throw error;
  }
}
