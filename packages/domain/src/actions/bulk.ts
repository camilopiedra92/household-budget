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
import { currentInput, deleteTransaction, importIdOf, updateTransaction } from "./transactions.ts";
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
    const cleared: FactChange[] = [];
    for (const pair of next.transactions.filter((t) => pairIds.includes(t.id))) {
      if (pair.cleared === "reconciled") continue;
      const own = next.accounts.find((a) => a.id === pair.accountId);
      const want = own?.type === "cash" ? "cleared" : "uncleared";
      if (pair.cleared !== want) {
        cleared.push({ op: "update", type: "Transaction", row: { id: pair.id, cleared: want } });
      }
    }
    next = applyChanges(next, cleared);
    changes.push(...made, ...cleared);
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
  | { readonly kind: "delete"; readonly blockedAt: string };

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
 * approving and rejecting are one Action over the whole selection; every other edit is one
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
    case "delete": {
      let now = state;
      const steps: BulkStep[] = [];
      for (const transactionId of ids) {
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
