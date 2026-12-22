import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { createAccount, updateAccount } from "./accounts.ts";
import type { PlanState } from "../ontology/objects.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type ActionResult } from "./define.ts";
import { unmatchTransaction } from "./imports.ts";
import { setTarget } from "./targets.ts";
import {
  recordBlockedImportIds,
  recordImportFields,
  recordInterestCategory,
  recordMatchedPartner,
  recordMigrationRun,
} from "./migration.ts";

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

describe("what a migration carries of YNAB's imports (US9, research R13)", () => {
  const checking = uuid(10);
  const live = uuid(11);
  const partner = uuid(12);
  const other = uuid(13);
  const at = "2026-12-12T15:00:00.000Z";
  const imported = {
    transactionId: live,
    importId: "YNAB:-10000:2026-12-05:1",
    importPayeeName: "SHOP 123",
    importPayeeNameOriginal: "SHOP 123 BOGOTA",
    matchedTransactionId: partner,
  };
  const facts = planFacts("2026-12")
    .account(checking, "checking")
    .transaction(checking, "2026-12-05", -10_000, null, { id: live, cleared: "reconciled" })
    .transaction(checking, "2026-12-06", -20_000, null, { id: other })
    .build();
  const as = (actor: string) => stateOf(facts, "2026-12-12", actor);
  const applied = (state: PlanState, result: ActionResult): PlanState => {
    if (!result.ok) throw new Error(`refused: ${result.error.code}`);
    return applyChanges(state, result.changes);
  };
  const withImport = applied(as(migration), runAction(recordImportFields, as(migration), imported));
  const partnerFields = {
    date: "2026-12-07",
    amount: -10_000,
    payeeId: null,
    categoryId: null,
    memo: null,
    cleared: "uncleared",
    approved: false,
    flagColor: null,
    importId: imported.importId,
    importPayeeName: "SHOP 123",
    importPayeeNameOriginal: "SHOP 123 BOGOTA",
  } as const;

  it("writes a transaction's import id, imported payee names and match as YNAB holds them", () => {
    expect(withImport.transactions.find((t) => t.id === live)).toMatchObject({
      importId: imported.importId,
      importPayeeName: "SHOP 123",
      importPayeeNameOriginal: "SHOP 123 BOGOTA",
      matchedTransactionId: partner,
    });
  });

  it("is the migration's alone, and keeps one import id per account (import.duplicate)", () => {
    expect(runAction(recordImportFields, as("person-1"), imported)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    expect(
      runAction(recordImportFields, withImport, { ...imported, transactionId: other }),
    ).toMatchObject({ ok: false, error: { code: "import.duplicate" } });
    expect(
      runAction(recordImportFields, as(migration), { ...imported, transactionId: uuid(99) }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
  });

  it("records a match's partner as YNAB holds it, with no state before the match (R13)", () => {
    const input = { partnerId: partner, transactionId: live, fields: partnerFields };
    expect(runAction(recordMatchedPartner, as("person-1"), input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    // A partner of a transaction that names another match, or none, is not its partner.
    expect(runAction(recordMatchedPartner, as(migration), input)).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const matched = applied(withImport, runAction(recordMatchedPartner, withImport, input));
    expect(matched.matchedPartners).toEqual([
      {
        id: partner,
        planId: facts.plan.id,
        transactionId: live,
        fields: partnerFields,
        enteredBefore: null,
      },
    ]);
    // Unmatched, the import comes back as matched; the live row, whose state before the match
    // YNAB does not publish, keeps its amount, cleared state and approval (YR-86, kept ours).
    const member = { ...matched, actor: "person-1" };
    const unmatched = applied(
      member,
      runAction(unmatchTransaction, member, { transactionId: live }),
    );
    expect(unmatched.transactions.find((t) => t.id === live)).toMatchObject({
      amount: -10_000,
      cleared: "reconciled",
      approved: true,
      importId: null,
      matchedTransactionId: null,
    });
    expect(unmatched.transactions.find((t) => t.id === partner)).toMatchObject({
      date: "2026-12-07",
      cleared: "uncleared",
      approved: false,
      importId: imported.importId,
    });
  });

  // Between two runs a member matches or unmatches in YNAB (review of US9).
  it("folds an import the plan holds live into the match YNAB made of it since", () => {
    const held = applied(
      as(migration),
      runAction(recordImportFields, as(migration), {
        ...imported,
        transactionId: other,
        matchedTransactionId: null,
      }),
    );
    // The store keeps one import id per account at every step: the migration first clears the
    // import's own fields, which its partner keeps, then writes the match.
    expect(
      runAction(recordImportFields, held, { ...imported, matchedTransactionId: other }),
    ).toMatchObject({ ok: false, error: { code: "import.duplicate" } });
    const cleared = applied(
      held,
      runAction(recordImportFields, held, {
        transactionId: other,
        importId: null,
        importPayeeName: null,
        importPayeeNameOriginal: null,
        matchedTransactionId: null,
      }),
    );
    const named = applied(
      cleared,
      runAction(recordImportFields, cleared, { ...imported, matchedTransactionId: other }),
    );
    const folded = applied(
      named,
      runAction(recordMatchedPartner, named, {
        partnerId: other,
        transactionId: live,
        fields: partnerFields,
      }),
    );
    expect(folded.transactions.some((t) => t.id === other)).toBe(false);
    expect(folded.matchedPartners.map((m) => [m.id, m.transactionId])).toEqual([[other, live]]);
  });

  it("refuses to fold a split or a transfer into a match, which would leave its parts or pair", () => {
    const split = planFacts("2026-12")
      .account(checking, "checking")
      .transaction(checking, "2026-12-05", -10_000, null, { id: live })
      .transaction(checking, "2026-12-06", -10_000, null, { id: other })
      .split(other, [
        { amount: -4_000, category: null },
        { amount: -6_000, category: null },
      ])
      .build();
    const state = stateOf(split, "2026-12-12", migration);
    const named = applied(
      state,
      runAction(recordImportFields, state, { ...imported, matchedTransactionId: other }),
    );
    expect(
      runAction(recordMatchedPartner, named, {
        partnerId: other,
        transactionId: live,
        fields: partnerFields,
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("drops a match's partner once YNAB holds the transaction unmatched", () => {
    const matched = applied(
      withImport,
      runAction(recordMatchedPartner, withImport, {
        partnerId: partner,
        transactionId: live,
        fields: partnerFields,
      }),
    );
    const unmatched = applied(
      matched,
      runAction(recordImportFields, matched, {
        transactionId: live,
        importId: null,
        importPayeeName: null,
        importPayeeNameOriginal: null,
        matchedTransactionId: null,
      }),
    );
    expect(unmatched.matchedPartners).toEqual([]);
  });

  it("blocks the import ids of YNAB's deleted imports, each once per account (R3)", () => {
    const input = {
      blocked: [
        { accountId: checking, importId: "YNAB:-5000:2026-11-02:1" },
        { accountId: checking, importId: "YNAB:-6000:2026-11-03:1" },
      ],
      blockedAt: at,
    };
    expect(runAction(recordBlockedImportIds, as("person-1"), input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    const blocked = applied(as(migration), runAction(recordBlockedImportIds, as(migration), input));
    expect(blocked.blockedImportIds.map((b) => b.importId)).toEqual([
      "YNAB:-5000:2026-11-02:1",
      "YNAB:-6000:2026-11-03:1",
    ]);
    expect(runAction(recordBlockedImportIds, blocked, input)).toMatchObject({
      ok: false,
      error: { code: "import.duplicate" },
    });
  });

  it("creates YNAB's Credit Card Interest category in the plan's own group, once (L-110)", () => {
    const input = { categoryId: uuid(20), name: "Credit Card Interest", hidden: false };
    expect(runAction(recordInterestCategory, as("person-1"), input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    const made = applied(as(migration), runAction(recordInterestCategory, as(migration), input));
    const internal = made.categoryGroups.find((g) => g.kind === "internal");
    expect(made.categories.find((c) => c.id === uuid(20))).toMatchObject({
      kind: "creditCardInterest",
      groupId: internal?.id,
      name: "Credit Card Interest",
    });
    expect(
      runAction(recordInterestCategory, made, { ...input, categoryId: uuid(21) }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });
});

describe("a migration over a category paired since (feature 004, FR-004)", () => {
  const [loan, pay] = [uuid(40), uuid(41)];
  const paired = (actor?: string) => {
    const built = planFacts("2026-12").account(loan, "autoLoan").categoryNamed(pay).build();
    return stateOf(
      {
        ...built,
        categories: built.categories.map((c) =>
          c.id === pay ? { ...c, linkedAccountId: loan } : c,
        ),
      },
      "2026-12-12",
      actor,
    );
  };
  const spending = { cadence: 1, cadenceFrequency: 1, day: 15, wholeAmount: true };
  const targets = [
    { kind: "debtPayment" },
    { kind: "monthlySavings" },
    { kind: "targetBalance" },
    { kind: "neededForSpending", ...spending },
  ];

  it("sets the target YNAB holds, of any kind; a person sets a debt payment alone", () => {
    for (const target of targets) {
      const input = { categoryId: pay, amount: 10_000, month: "2026-12", ...target };
      const own = target.kind === "debtPayment";
      expect(runAction(setTarget, paired(migration), input), target.kind).toMatchObject({
        ok: true,
      });
      expect(runAction(setTarget, paired(), input), target.kind).toMatchObject(
        own ? { ok: true } : { ok: false, error: { code: "target.category" } },
      );
    }
  });
});
