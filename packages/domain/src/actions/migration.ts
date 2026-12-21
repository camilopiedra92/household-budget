import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { objectTypes, type PlanState } from "../ontology/objects.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import { checkRef } from "./refs.ts";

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

const notMigration = (state: PlanState, what: string) =>
  isMigration(state.actor) ? null : migrationOnly(what);

const importFieldsInput = z.object({
  transactionId: f.id().schema,
  importId: objectTypes.Transaction.fields.importId.schema,
  importPayeeName: objectTypes.Transaction.fields.importPayeeName.schema,
  importPayeeNameOriginal: objectTypes.Transaction.fields.importPayeeNameOriginal.schema,
  matchedTransactionId: objectTypes.Transaction.fields.matchedTransactionId.schema,
});

/**
 * Writes the import fields YNAB holds on a transaction: its import id, imported payee names and
 * match (R13). The migration's alone: a member's transactions get them by importing. A match
 * YNAB no longer holds takes its partner with it (unmatched since a run).
 */
export const recordImportFields = defineAction<PlanState, z.infer<typeof importFieldsInput>>({
  name: "recordImportFields",
  input: importFieldsInput,
  preconditions: (state, input) => {
    const refused = notMigration(state, "carries YNAB's import fields");
    if (refused) return refused;
    const missing = checkRef(state.transactions, input.transactionId, state.plan.id, "Transaction");
    if (missing) return missing;
    const tx = state.transactions.find((t) => t.id === input.transactionId);
    const taken =
      input.importId !== null &&
      state.transactions.some(
        (t) =>
          t.id !== input.transactionId &&
          t.accountId === tx?.accountId &&
          t.importId === input.importId,
      );
    return taken
      ? {
          code: "import.duplicate",
          message: "another transaction in the account holds the import id",
        }
      : null;
  },
  apply: (state, input): FactChange[] => [
    ...state.matchedPartners
      .filter((p) => p.transactionId === input.transactionId && p.id !== input.matchedTransactionId)
      .map((p): FactChange => ({ op: "delete", type: "MatchedPartner", key: { id: p.id } })),
    {
      op: "update",
      type: "Transaction",
      row: {
        id: input.transactionId,
        importId: input.importId,
        importPayeeName: input.importPayeeName,
        importPayeeNameOriginal: input.importPayeeNameOriginal,
        matchedTransactionId: input.matchedTransactionId,
      },
    },
  ],
});

const partnerInput = z.object({
  /** YNAB's id of the import folded into the match. */
  partnerId: f.id().schema,
  transactionId: f.id().schema,
  fields: objectTypes.MatchedPartner.fields.fields.schema,
});

/**
 * Records the import a YNAB match folded into a transaction, as YNAB's API returns it (R13).
 * Its state before the match YNAB does not publish, so it is recorded as unknown (YR-86). An
 * import the plan still holds live, matched in YNAB since the last run, is folded in: it leaves
 * the plan's transactions without blocking its id, which the match keeps.
 */
export const recordMatchedPartner = defineAction<PlanState, z.infer<typeof partnerInput>>({
  name: "recordMatchedPartner",
  input: partnerInput,
  preconditions: (state, input) => {
    const refused = notMigration(state, "carries YNAB's matched imports");
    if (refused) return refused;
    const missing = checkRef(state.transactions, input.transactionId, state.plan.id, "Transaction");
    if (missing) return missing;
    const live = state.transactions.find((t) => t.id === input.transactionId);
    if (live?.matchedTransactionId !== input.partnerId)
      return { code: "input.invalid", message: "the transaction is not matched with this import" };
    // Folding takes the import out of the transactions: a split's parts or a transfer's pair
    // would be left behind (no such match observed in YNAB).
    const folded = state.transactions.find((t) => t.id === input.partnerId);
    return folded !== undefined &&
      (folded.transferTransactionId !== null ||
        state.subtransactions.some((s) => s.transactionId === folded.id))
      ? { code: "input.invalid", message: "a split or a transfer does not fold into a match" }
      : null;
  },
  apply: (state, input): FactChange[] => [
    ...(state.transactions.some((t) => t.id === input.partnerId)
      ? [{ op: "delete", type: "Transaction", key: { id: input.partnerId } } as const]
      : []),
    {
      op: "insert",
      type: "MatchedPartner",
      row: {
        id: input.partnerId,
        planId: state.plan.id,
        transactionId: input.transactionId,
        fields: input.fields,
        enteredBefore: null,
      },
    },
  ],
});

const blockedInput = z.object({
  blocked: z
    .array(
      z.object({
        accountId: f.id().schema,
        importId: objectTypes.BlockedImportId.fields.importId.schema,
      }),
    )
    .min(1),
  /** YNAB keeps no time for a deletion: the run's. */
  blockedAt: f.timestamp().schema,
});

/** Blocks the import ids of the imports YNAB holds deleted, which never import again (R3, R13). */
export const recordBlockedImportIds = defineAction<PlanState, z.infer<typeof blockedInput>>({
  name: "recordBlockedImportIds",
  input: blockedInput,
  preconditions: (state, input) => {
    const refused = notMigration(state, "carries YNAB's deleted imports");
    if (refused) return refused;
    const seen = new Set(state.blockedImportIds.map((b) => `${b.accountId} ${b.importId}`));
    for (const { accountId, importId } of input.blocked) {
      const missing = checkRef(state.accounts, accountId, state.plan.id, "Account");
      if (missing) return missing;
      const key = `${accountId} ${importId}`;
      if (seen.has(key))
        return { code: "import.duplicate", message: `${importId} is blocked already` };
      seen.add(key);
    }
    return null;
  },
  apply: (state, input): FactChange[] =>
    input.blocked.map(({ accountId, importId }): FactChange => ({
      op: "insert",
      type: "BlockedImportId",
      row: { planId: state.plan.id, accountId, importId, blockedAt: input.blockedAt },
    })),
});

const interestInput = z.object({
  categoryId: f.id().schema,
  name: z.string().min(1),
  hidden: z.boolean(),
});

/**
 * Creates YNAB's Credit Card Interest category, which YNAB makes the first time a card
 * transaction uses it, in the plan's own group (Lab L-110, data-model Category.kind).
 */
export const recordInterestCategory = defineAction<PlanState, z.infer<typeof interestInput>>({
  name: "recordInterestCategory",
  input: interestInput,
  preconditions: (state) =>
    notMigration(state, "carries YNAB's Credit Card Interest category") ??
    (state.categories.some((c) => c.kind === "creditCardInterest")
      ? { code: "input.invalid", message: "the plan has its Credit Card Interest category" }
      : null),
  apply: (state, input): FactChange[] => {
    const group = state.categoryGroups.find((g) => g.kind === "internal");
    if (group === undefined) throw new Error("every plan has its own group (createPlan)");
    return [
      {
        op: "insert",
        type: "Category",
        row: {
          id: input.categoryId,
          planId: state.plan.id,
          groupId: group.id,
          name: input.name,
          hidden: input.hidden,
          sortOrder: 0,
          kind: "creditCardInterest",
          linkedAccountId: null,
          note: null,
          deleted: false,
        },
      },
    ];
  },
});
