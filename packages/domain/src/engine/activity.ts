import type { Money } from "../money/money.ts";
import { isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import type { IsoDate } from "../time/time.ts";

/** One amount reaching a category, with the account it moved on. */
export interface CategoryFlow {
  readonly date: IsoDate;
  readonly accountId: string;
  readonly categoryId: string;
  readonly amount: Money;
}

/**
 * The amounts that reach categories (FR-015, FR-016, docs/ynab-reference.md YR-10, YR-11):
 * - only transactions on budget accounts reach a category;
 * - a split is counted by its parts, never by its parent;
 * - a transaction or part with a category counts under it, a categorised transfer to a
 *   tracking or loan account included (Lab L-9);
 * - a transfer without a category (between budget accounts) reaches no category.
 * - an amount with no category and no transfer counts under the plan's Uncategorized
 *   category (H6, YR-11).
 */
export function categoryFlows(facts: PlanFacts): CategoryFlow[] {
  const onBudget = new Set(facts.accounts.filter((a) => isOnBudget(a.type)).map((a) => a.id));
  const uncategorized = facts.categories.find((c) => c.kind === "uncategorized")?.id;
  if (uncategorized === undefined) throw new Error("the plan has no Uncategorized category");
  const partsOf = new Map<string, PlanFacts["subtransactions"][number][]>();
  for (const part of facts.subtransactions) {
    const parts = partsOf.get(part.transactionId) ?? [];
    parts.push(part);
    partsOf.set(part.transactionId, parts);
  }
  const flows: CategoryFlow[] = [];
  for (const t of facts.transactions) {
    if (!onBudget.has(t.accountId)) continue;
    const parts = partsOf.get(t.id);
    const pieces = parts ?? [t];
    for (const piece of pieces) {
      const categoryId =
        piece.categoryId ?? (piece.transferAccountId === null ? uncategorized : null);
      if (categoryId === null) continue;
      flows.push({ date: t.date, accountId: t.accountId, categoryId, amount: piece.amount });
    }
  }
  return flows;
}
