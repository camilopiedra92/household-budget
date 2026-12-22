import { isOnBudget, type PlanState, type RowOf } from "../ontology/objects.ts";
import type { FactChange } from "./define.ts";

/** A payee that takes a default category: standard, not a transfer's (FR-013). */
const takesDefault = (p: RowOf<"Payee"> | undefined): p is RowOf<"Payee"> =>
  p?.kind === "standard" && p.transferAccountId === null;

/**
 * The category a new transaction of the payee takes in the account when it brings none: its stored
 * default, unless its categorisation is off, or the account is a tracking or loan one, whose own
 * transactions carry no category (FR-013, research R6, Lab L-109). None either once the default pays
 * a loan: a paired category takes only that loan's payments (feature 004, FR-003).
 */
export function defaultCategoryOf(
  state: PlanState,
  payeeId: string | null | undefined,
  accountId: string,
): string | null {
  const p = state.payees.find((x) => x.id === payeeId);
  const account = state.accounts.find((a) => a.id === accountId);
  if (account === undefined || !isOnBudget(account.type)) return null;
  if (!takesDefault(p) || p.categorization === "off") return null;
  const category = state.categories.find((c) => c.id === p.defaultCategoryId);
  return category?.linkedAccountId == null ? p.defaultCategoryId : null;
}

/**
 * The changes, followed by the default-category updates they imply (FR-013, research R6): under
 * `history`, each transaction an Action creates or edits with a category, Ready to Assign included,
 * makes that category its payee's default, whatever its date, the last one written winning (Lab
 * L-109: a transaction entered last but dated earliest set it). A split, whose parent carries no
 * category, an uncategorised or unapproved transaction, and a payee under `chosen` or `off` leave it
 * as it is.
 */
export function withDefaultUpkeep(state: PlanState, changes: readonly FactChange[]): FactChange[] {
  // Read from the changes and the state, never by applying them: a change the store will refuse,
  // such as an insert of a taken id, must reach the store and be refused there (id.taken).
  const rows = new Map<string, Partial<RowOf<"Transaction">>>();
  const payees = new Map(state.payees.map((p) => [p.id, p]));
  for (const c of changes) {
    if (c.op === "delete") {
      if (c.type === "Transaction") rows.delete(String(c.key["id"]));
      continue;
    }
    // An update's row holds the fields it changes, of the row its id names.
    if (c.type === "Transaction") {
      const row = c.row as Partial<RowOf<"Transaction">> & { readonly id: string };
      const before = rows.get(row.id) ?? state.transactions.find((t) => t.id === row.id);
      rows.set(row.id, { ...before, ...row });
    } else if (c.type === "Payee") {
      const row = c.row as Partial<RowOf<"Payee">> & { readonly id: string };
      payees.set(row.id, { ...payees.get(row.id), ...row } as RowOf<"Payee">);
    }
  }
  const uncategorized = new Set(
    state.categories.filter((c) => c.kind === "uncategorized").map((c) => c.id),
  );
  const latest = new Map<string, string>();
  for (const t of rows.values()) {
    // Only an approved transaction sets it: an import awaiting approval does not, its approval does
    // (Lab L-133, observed 2026-12-21).
    if (t.payeeId == null || t.categoryId == null || t.approved !== true) continue;
    if (uncategorized.has(t.categoryId)) continue;
    latest.set(t.payeeId, t.categoryId);
  }
  const updates = [...latest].flatMap(([payeeId, categoryId]): FactChange[] => {
    const p = payees.get(payeeId);
    if (!takesDefault(p) || p.categorization !== "history" || p.defaultCategoryId === categoryId) {
      return [];
    }
    return [{ op: "update", type: "Payee", row: { ...p, defaultCategoryId: categoryId } }];
  });
  return [...changes, ...updates];
}
