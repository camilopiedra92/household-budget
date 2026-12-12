import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { createAccount, updateAccount } from "./accounts.ts";
import { runAction } from "./define.ts";
import { recordMigrationRun } from "./migration.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const migration = `migration:ynab:${uuid(1)}`;
const facts = planFacts("2026-12").build();
const ynabPlan = uuid(500);
const run = { ynabPlanId: ynabPlan, serverKnowledge: 42, ranAt: "2026-12-12T15:00:00.000Z" };

describe("recordMigrationRun (data-model MigrationSource, contracts/actions.md)", () => {
  it("records where a plan came from on its first run", () => {
    expect(runAction(recordMigrationRun, stateOf(facts, "2026-12-12", migration), run)).toEqual({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "MigrationSource",
          row: {
            planId: facts.plan.id,
            ynabPlanId: ynabPlan,
            serverKnowledge: 42,
            lastRunAt: run.ranAt,
          },
        },
      ],
    });
  });

  it("moves the server knowledge forward on a later run", () => {
    const state = {
      ...stateOf(facts, "2026-12-12", migration),
      migrationSource: {
        planId: facts.plan.id,
        ynabPlanId: ynabPlan,
        serverKnowledge: 42,
        lastRunAt: "2026-12-11T15:00:00.000Z",
      },
    };
    expect(runAction(recordMigrationRun, state, { ...run, serverKnowledge: 57 })).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "MigrationSource", row: { serverKnowledge: 57 } }],
    });
  });

  it("is refused to anyone but the migration (actor.migrationOnly)", () => {
    expect(runAction(recordMigrationRun, stateOf(facts), run)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
  });
});

describe("an account's last reconciliation time (FR-017a)", () => {
  const card = {
    accountId: uuid(10),
    name: "Checking",
    type: "checking",
    transferPayeeId: uuid(11),
  };
  const created = runAction(createAccount, stateOf(facts), card);
  if (!created.ok) throw new Error(created.error.message);
  const account = created.changes.find((c) => c.type === "Account");
  const withAccount = (actor?: string) => {
    const state = stateOf(facts, "2026-12-12", actor);
    return {
      ...state,
      accounts: [...state.accounts, account?.op === "insert" ? account.row : {}],
    } as typeof state;
  };
  const at = { accountId: uuid(10), lastReconciledAt: "2026-12-01T10:00:00.000Z" };

  it("is carried by the migration", () => {
    expect(runAction(updateAccount, withAccount(migration), at)).toMatchObject({
      ok: true,
      changes: [{ row: { lastReconciledAt: at.lastReconciledAt } }],
    });
  });

  it("is refused to a person: reconciling sets it, in a later feature", () => {
    expect(runAction(updateAccount, withAccount(), at)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
  });
});
