/**
 * Payees: how imported text is compared with renaming rules and payee names.
 *
 * YNAB's renaming rules are case-insensitive (How to Rename Payees, support.ynab.com). Lab L-108
 * settled the rest: accented capitals fold, accents stay significant, and a decomposed letter
 * does not match its composed form, as YNAB applies no Unicode normalisation
 * (docs/ynab-reference.md YR-64).
 */

import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { byId } from "./entryOrder.ts";

/**
 * The text as rules compare it: lower-cased by Unicode's default mapping, never a locale's, so
 * every device folds alike. No normalisation, as in YNAB (Lab L-108); accents stay significant.
 */
export function foldText(text: string): string {
  return text.toLowerCase();
}

type Rule = RowOf<"PayeeRenameRule">;

/**
 * Which of several matching rules wins: IS before CONTAINS, then the folded operand ascending (by
 * code unit, the same on every device), then the payee created most recently, whose UUIDv7 id is the
 * greatest (decision 0005). Lab L-108 fitted all nine contests to this order (docs/ynab-reference.md
 * YR-65); the last step is [RENAME]'s "the most recently created payee rule".
 */
function byPrecedence(a: Rule, b: Rule): number {
  if (a.operator !== b.operator) return a.operator === "is" ? -1 : 1;
  if (a.operandKey !== b.operandKey) return a.operandKey < b.operandKey ? -1 : 1;
  return byId(b.payeeId, a.payeeId);
}

/**
 * The payee an imported text takes, or null for a new payee of that name (research R5; How to Rename
 * Payees, https://support.ynab.com/en_us/how-to-rename-payees-BkotNUSyo):
 * 1. a payee of that name whose renaming is off keeps it ("don't rename");
 * 2. else the matching rule that ranks first;
 * 3. else the payee of that name; api.ynab.com documents rule, then name, then a new payee.
 * Names compare as rules do (YR-64). Only standard payees take imports: transfer and YNAB's own
 * payees follow their account or role.
 */
export function resolvePayee(
  payees: readonly RowOf<"Payee">[],
  rules: readonly Rule[],
  text: string,
): string | null {
  const key = foldText(text);
  const named = payees.find(
    (p) => p.kind === "standard" && p.transferAccountId === null && foldText(p.name) === key,
  );
  if (named?.renameOnImport === false) return named.id;
  const matches = (r: Rule) =>
    r.operator === "is" ? key === r.operandKey : key.includes(r.operandKey);
  return rules.filter(matches).sort(byPrecedence)[0]?.payeeId ?? named?.id ?? null;
}

/**
 * The other categories the plan offers with a payee, beside its default: up to five distinct ones
 * its transactions used, Ready to Assign included, uncategorised left out (FR-013, Lab L-109).
 * Newest by date first, then the later entry (decision 0005): ours, as L-109 fitted date order once
 * and frequency once (research R6).
 */
export function payeeSuggestions(facts: PlanFacts, payeeId: string): string[] {
  const own = facts.payees.find((p) => p.id === payeeId)?.defaultCategoryId ?? null;
  const uncategorized = new Set(
    facts.categories.filter((c) => c.kind === "uncategorized").map((c) => c.id),
  );
  const used = facts.transactions
    .filter((t) => t.payeeId === payeeId)
    .sort((x, y) => (x.date === y.date ? byId(y.id, x.id) : x.date < y.date ? 1 : -1))
    .flatMap((t) => (t.categoryId === null ? [] : [t.categoryId]))
    .filter((id) => id !== own && !uncategorized.has(id));
  return [...new Set(used)].slice(0, 5);
}
