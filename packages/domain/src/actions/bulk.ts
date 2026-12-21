import * as z from "zod";
import { f } from "../ontology/fields.ts";
import {
  isOnBudget,
  loanAccountTypes,
  type flagColors,
  type PlanState,
} from "../ontology/objects.ts";

type FlagColor = (typeof flagColors)[number];
import { applyChanges } from "./apply-changes.ts";
import { defineAction, type Action, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";
import {
  checkTransaction,
  currentInput,
  deleteTransaction,
  importIdOf,
  transactionChanges,
  updateTransaction,
  type TransactionInput,
} from "./transactions.ts";
import { withDefaultUpkeep } from "./payee-defaults.ts";
import { approveTransactions, importIdsIn, rejectTransactions } from "./imports.ts";

const moveInput = z.object({
  transactionIds: z.array(f.id().schema).min(1),
  toAccountId: f.id().schema,
  /** The category of each moved transaction, or split part, that lands in a budget account without one. */
  categoryIds: z.record(f.id().schema, f.id().schema).optional(),
});
type MoveInput = z.infer<typeof moveInput>;
type Patch = Parameters<typeof updateTransaction.apply>[1];

const invalid = (message: string): ActionError => ({ code: "input.invalid", message });

/**
 * The category a moved line carries (FR-015, L-114): none in a tracking account, and none on a
 * transfer whose other side is in a budget account too; otherwise the one given, else its own, and
 * one is needed. `undefined` says it needs one and has none.
 */
function movedCategory(
  state: PlanState,
  input: MoveInput,
  line: {
    id: string;
    categoryId?: string | null | undefined;
    otherAccountId?: string | null | undefined;
  },
): string | null | undefined {
  const target = state.accounts.find((a) => a.id === input.toAccountId);
  if (target === undefined || !isOnBudget(target.type)) return null;
  const other = state.accounts.find((a) => a.id === line.otherAccountId);
  if (other !== undefined && isOnBudget(other.type)) return null;
  return input.categoryIds?.[line.id] ?? line.categoryId ?? undefined;
}

/**
 * Sets each other side to its own account's new-transaction cleared state, as YNAB's web app does
 * when a move re-points it or a copy creates it: cleared in a cash account, else uncleared; a
 * reconciled side stays reconciled (L-114).
 */
function newEntryCleared(state: PlanState, ids: readonly string[]): FactChange[] {
  const cleared: FactChange[] = [];
  for (const side of state.transactions.filter((t) => ids.includes(t.id))) {
    if (side.cleared === "reconciled") continue;
    const own = state.accounts.find((a) => a.id === side.accountId);
    const want = own?.type === "cash" ? "cleared" : "uncleared";
    if (side.cleared !== want) {
      cleared.push({ op: "update", type: "Transaction", row: { id: side.id, cleared: want } });
    }
  }
  return cleared;
}

/**
 * Moves each transaction, in order, through updateTransaction's rules, then sets each re-pointed
 * other side to its own account's new-transaction cleared state: cleared in a cash account, else
 * uncleared; a reconciled side stays reconciled (FR-015, FR-022; L-114). A matched transaction's
 * partner is held on its row and moves with it.
 */
function planMove(state: PlanState, input: MoveInput): FactChange[] | ActionError {
  const missing = checkRef(state.accounts, input.toAccountId, state.plan.id, "Account");
  if (missing) return missing;
  const target = state.accounts.find((a) => a.id === input.toAccountId);
  // YNAB's move menu offers no loan and no closed account (L-114).
  if (target === undefined || target.closed || loanAccountTypes.includes(target.type)) {
    return { code: "move.target", message: "a move goes to an open account that is not a loan" };
  }
  let now = state;
  const changes: FactChange[] = [];
  for (const id of input.transactionIds) {
    const gone = checkRef(now.transactions, id, now.plan.id, "Transaction");
    if (gone) return gone;
    const tx = now.transactions.find((t) => t.id === id);
    // One already there, listed twice included, stays as it is: its other side keeps its state.
    if (tx === undefined || tx.accountId === target.id) continue;
    const current = currentInput(now, tx);
    const parts = current.subtransactions ?? [];
    if ([current, ...parts].some((l) => l.transferAccountId === target.id)) {
      return { code: "transfer.self", message: `${id} would land on its own other side` };
    }
    const importId = importIdOf(now, tx);
    if (
      importId !== null &&
      (importIdsIn(now, target.id).has(importId) ||
        now.blockedImportIds.some((b) => b.accountId === target.id && b.importId === importId))
    ) {
      return {
        code: "import.duplicate",
        message: `import id ${importId} is in the target account`,
      };
    }
    const lines =
      parts.length === 0
        ? [{ id, categoryId: current.categoryId, otherAccountId: current.transferAccountId }]
        : parts.map((p) => ({
            id: p.subtransactionId,
            categoryId: p.categoryId,
            otherAccountId: p.transferAccountId,
          }));
    const categories = lines.map((l) => movedCategory(now, input, l));
    if (categories.includes(undefined)) {
      return invalid(`${id} needs a category in a budget account (categoryIds)`);
    }
    const patch: Patch =
      parts.length === 0
        ? { transactionId: id, accountId: target.id, categoryId: categories[0] ?? null }
        : {
            transactionId: id,
            accountId: target.id,
            subtransactions: parts.map((p, i) => ({ ...p, categoryId: categories[i] ?? null })),
          };
    const refused = updateTransaction.preconditions(now, patch);
    if (refused) return refused;
    const made = updateTransaction.apply(now, patch);
    let next = applyChanges(now, made);
    const pairIds = [current, ...parts].flatMap((l) =>
      l.transferTransactionId == null ? [] : [l.transferTransactionId],
    );
    const cleared = newEntryCleared(next, pairIds);
    // A tracking account's transactions carry no category, so neither does the import an unmatch
    // would re-create there (branch review F3).
    const partner = next.matchedPartners.find((p) => p.transactionId === id);
    const partnerKept: FactChange[] =
      partner !== undefined && !isOnBudget(target.type) && partner.fields.categoryId !== null
        ? [
            {
              op: "update",
              type: "MatchedPartner",
              row: { ...partner, fields: { ...partner.fields, categoryId: null } },
            },
          ]
        : [];
    next = applyChanges(next, [...cleared, ...partnerKept]);
    changes.push(...made, ...cleared, ...partnerKept);
    now = next;
  }
  return changes;
}

/** Moves transactions to another account as YNAB's move does (US4-AS6, FR-015, research R8, register YR-83). */
export const moveTransactions = defineAction<PlanState, MoveInput>({
  name: "moveTransactions",
  input: moveInput,
  preconditions: (state, input) => {
    const planned = planMove(state, input);
    return "code" in planned ? planned : null;
  },
  apply: (state, input) => {
    const planned = planMove(state, input);
    if ("code" in planned) throw new Error(planned.message);
    return planned;
  },
});

/** One edit applied to every selected transaction (FR-017). */
export type BulkEdit =
  | { readonly kind: "approve" }
  | { readonly kind: "reject"; readonly blockedAt: string }
  | { readonly kind: "cleared"; readonly cleared: "cleared" | "uncleared" }
  | { readonly kind: "flag"; readonly flagColor: FlagColor | null }
  | { readonly kind: "memo"; readonly memo: string | null }
  | { readonly kind: "category"; readonly categoryId: string | null }
  | { readonly kind: "payee"; readonly payeeId: string | null }
  | { readonly kind: "delete"; readonly blockedAt: string }
  | {
      readonly kind: "move";
      readonly toAccountId: string;
      /** The category each moved line takes in a budget account, by transaction or part id. */
      readonly categoryIds?: Readonly<Record<string, string>>;
    };

/**
 * One Action of a bulk edit's batch with its input, handed together to whoever runs it: the store
 * applies each as an item of one batch, all or nothing, under one group id (R9).
 */
export type BulkStep = <R>(run: <I>(action: Action<PlanState, I>, input: I) => R) => R;
const stepOf =
  <I>(action: Action<PlanState, I>, input: I): BulkStep =>
  (run) =>
    run(action, input);

/**
 * The batch that applies one edit to a selection (FR-017, research R9; YNAB's [EDIT] and [MATCH]):
 * approving, rejecting and moving are one Action over the whole selection, a move by US4's rules
 * for each transaction, one refusal refusing it all (US5-AS5); every other edit is one
 * updateTransaction or deleteTransaction per transaction, each with that Action's own rules. A
 * deletion that already took a selected transaction, a transfer's other side, leaves it out.
 * Refused: a payee set on several transactions (`bulk.payeeRename`), and several categorised as a
 * card payment (`bulk.cardPayment`), which YNAB's bulk edit offers neither of.
 */
export function planBulkEdit(
  state: PlanState,
  transactionIds: readonly string[],
  edit: BulkEdit,
): BulkStep[] | ActionError {
  const ids = [...new Set(transactionIds)];
  if (edit.kind === "payee" && ids.length > 1) {
    return { code: "bulk.payeeRename", message: "a payee is set on one transaction at a time" };
  }
  if (
    edit.kind === "category" &&
    ids.length > 1 &&
    state.categories.find((c) => c.id === edit.categoryId)?.kind === "creditCardPayment"
  ) {
    return { code: "bulk.cardPayment", message: "a card payment is categorised one at a time" };
  }
  switch (edit.kind) {
    case "approve":
      return [stepOf(approveTransactions, { transactionIds: ids })];
    case "reject":
      return [stepOf(rejectTransactions, { transactionIds: ids, blockedAt: edit.blockedAt })];
    case "move":
      return [
        stepOf(moveTransactions, {
          transactionIds: ids,
          toAccountId: edit.toAccountId,
          ...(edit.categoryIds === undefined ? {} : { categoryIds: { ...edit.categoryIds } }),
        }),
      ];
    case "delete": {
      for (const id of ids) {
        const missing = checkRef(state.transactions, id, state.plan.id, "Transaction");
        if (missing) return missing;
      }
      // A split's part pair is deleted through its split: splits and whole entries go first, so
      // a selection holding both gives one result whatever its order (review F1).
      const partPairs = new Set(
        state.subtransactions.flatMap((p) => p.transferTransactionId ?? []),
      );
      const ordered = [
        ...ids.filter((id) => !partPairs.has(id)),
        ...ids.filter((id) => partPairs.has(id)),
      ];
      let now = state;
      const steps: BulkStep[] = [];
      for (const transactionId of ordered) {
        // Taken already by an earlier deletion in this step: a transfer's other side.
        if (!now.transactions.some((t) => t.id === transactionId)) continue;
        const input = { transactionId, blockedAt: edit.blockedAt };
        const refused = deleteTransaction.preconditions(now, input);
        if (refused) return refused;
        now = applyChanges(now, deleteTransaction.apply(now, input));
        steps.push(stepOf(deleteTransaction, input));
      }
      return steps;
    }
    case "cleared":
      return ids.map((id) =>
        stepOf(updateTransaction, { transactionId: id, cleared: edit.cleared }),
      );
    case "flag":
      return ids.map((id) =>
        stepOf(updateTransaction, { transactionId: id, flagColor: edit.flagColor }),
      );
    case "memo":
      return ids.map((id) => stepOf(updateTransaction, { transactionId: id, memo: edit.memo }));
    case "category":
      return ids.map((id) =>
        stepOf(updateTransaction, { transactionId: id, categoryId: edit.categoryId }),
      );
    case "payee":
      return ids.map((id) =>
        stepOf(updateTransaction, { transactionId: id, payeeId: edit.payeeId }),
      );
  }
}

const copyInput = z.object({
  copies: z
    .array(
      z.object({
        transactionId: f.id().schema,
        copyId: f.id().schema,
        transferCopyId: f.id().schema.optional(),
        parts: z
          .array(
            z.object({
              subtransactionId: f.id().schema,
              transferTransactionId: f.id().schema.optional(),
            }),
          )
          .optional(),
      }),
    )
    .min(1),
});
type CopyInput = z.infer<typeof copyInput>;

/**
 * Copies each transaction as a new entry in its account (FR-017, research R9; Lab L-114, register
 * YR-71): date, amount, payee, category, memo, flag, parts and cleared state, a reconciled one
 * becoming cleared, approved, with no import fields and no match; a loan entry keeps its debt
 * type. A transfer's copy is a new transfer with both sides, the other side taking its account's
 * new-transaction cleared state; both sides of one transfer selected give one copy (Lab L-124). Each copy is checked as recordTransaction checks an entry.
 */
function planCopy(state: PlanState, input: CopyInput): FactChange[] | ActionError {
  let now = state;
  const changes: FactChange[] = [];
  // The other sides of the transfers copied so far: selecting both sides copies one transfer.
  const copiedSides = new Set<string>();
  for (const copy of input.copies) {
    const missing = checkRef(now.transactions, copy.transactionId, now.plan.id, "Transaction");
    if (missing) return missing;
    const tx = now.transactions.find((t) => t.id === copy.transactionId);
    if (tx === undefined) throw new Error("checked above");
    if (copiedSides.has(tx.id)) continue;
    // Only a whole transfer: a split part's other side names the split, which holds other lines.
    const other = now.transactions.find((t) => t.id === tx.transferTransactionId);
    if (other?.transferTransactionId === tx.id) copiedSides.add(other.id);
    const source = currentInput(now, tx);
    const parts = source.subtransactions ?? [];
    const given = copy.parts ?? [];
    // A transfer's pair id, given or missing, is checked as recordTransaction checks an entry.
    if (parts.length !== given.length) {
      return invalid(`${tx.id} has ${String(parts.length)} parts: give each copy part an id`);
    }
    const entry: TransactionInput = {
      ...source,
      transactionId: copy.copyId,
      transferTransactionId: copy.transferCopyId ?? null,
      cleared: source.cleared === "reconciled" ? "cleared" : source.cleared,
      approved: true,
      debtTransactionType: tx.debtTransactionType,
      ...(parts.length === 0
        ? {}
        : {
            subtransactions: parts.map((p, i) => {
              const ids = given[i];
              if (ids === undefined) throw new Error("checked above");
              return {
                ...p,
                subtransactionId: ids.subtransactionId,
                transferTransactionId: ids.transferTransactionId ?? null,
              };
            }),
          }),
    };
    const refused = checkTransaction(now, entry);
    if (refused) return refused;
    const made = withDefaultUpkeep(now, transactionChanges(now, entry));
    let next = applyChanges(now, made);
    const sides = [copy.transferCopyId, ...given.map((p) => p.transferTransactionId)].filter(
      (id): id is string => id !== undefined,
    );
    const cleared = newEntryCleared(next, sides);
    next = applyChanges(next, cleared);
    changes.push(...made, ...cleared);
    now = next;
  }
  return changes;
}

/** Duplicates transactions as YNAB's duplicate does (US5-AS4, FR-017). */
export const duplicateTransactions = defineAction<PlanState, CopyInput>({
  name: "duplicateTransactions",
  input: copyInput,
  preconditions: (state, input) => {
    const planned = planCopy(state, input);
    return "code" in planned ? planned : null;
  },
  apply: (state, input) => {
    const planned = planCopy(state, input);
    if ("code" in planned) throw new Error(planned.message);
    return planned;
  },
});
