/**
 * Payees: how imported text is compared with renaming rules and payee names.
 *
 * YNAB's renaming rules are case-insensitive (How to Rename Payees, support.ynab.com). How it
 * treats accents and composed against decomposed letters is not documented: our rule is
 * docs/ynab-reference.md YR-64, hypothesis L-108 (research R15).
 */

/**
 * The text as rules compare it: Unicode NFC, so a decomposed letter equals its composed form,
 * then lower-cased by Unicode's default mapping, never a locale's, so every device folds alike.
 * Accents stay significant.
 */
export function foldText(text: string): string {
  return text.normalize("NFC").toLowerCase();
}
