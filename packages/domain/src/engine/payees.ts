/**
 * Payees: how imported text is compared with renaming rules and payee names.
 *
 * YNAB's renaming rules are case-insensitive (How to Rename Payees, support.ynab.com). Lab L-108
 * settled the rest: accented capitals fold, accents stay significant, and a decomposed letter
 * does not match its composed form, as YNAB applies no Unicode normalisation
 * (docs/ynab-reference.md YR-64).
 */

/**
 * The text as rules compare it: lower-cased by Unicode's default mapping, never a locale's, so
 * every device folds alike. No normalisation, as in YNAB (Lab L-108); accents stay significant.
 */
export function foldText(text: string): string {
  return text.toLowerCase();
}
