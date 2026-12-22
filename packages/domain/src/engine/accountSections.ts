import {
  creditAccountTypes,
  isOnBudget,
  loanAccountTypes,
  type AccountType,
  type PlanFacts,
  type RowOf,
} from "../ontology/objects.ts";

export type AccountSection = "cash" | "credit" | "loans" | "tracking";

/** The section an account's type puts it in, never stored (feature 004, FR-014; YR-93, [ACCOUNT]). */
export const sectionOf = (type: AccountType): AccountSection =>
  creditAccountTypes.includes(type)
    ? "credit"
    : isOnBudget(type)
      ? "cash"
      : loanAccountTypes.includes(type)
        ? "loans"
        : "tracking";

type Place = RowOf<"AccountPlace">;

/** Two accounts' order: the lower number first, a tie to the lower id (research R6). */
const inOrder =
  (order: (place: Place) => number) =>
  (a: Place, b: Place): number =>
    order(a) - order(b) || (a.accountId < b.accountId ? -1 : 1);

/** The places of a section's open accounts, in order. */
export function placesIn(facts: PlanFacts, section: AccountSection): Place[] {
  const ids = new Set(
    facts.accounts.filter((a) => !a.closed && sectionOf(a.type) === section).map((a) => a.id),
  );
  return facts.accountPlaces.filter((p) => ids.has(p.accountId)).sort(inOrder((p) => p.sortOrder));
}

/** The starred accounts' places, in their own order. */
export const starredPlaces = (facts: PlanFacts): Place[] =>
  facts.accountPlaces.filter((p) => p.starOrder !== null).sort(inOrder((p) => p.starOrder ?? 0));

export interface AccountSections {
  /** The starred accounts, which their sections list too. */
  readonly starred: readonly string[];
  /** Each section's open accounts, in the order their members gave them. */
  readonly open: Readonly<Record<AccountSection, readonly string[]>>;
  /** The closed accounts of every section, by name. */
  readonly closed: readonly string[];
}

/**
 * The account ids as the app lists them (feature 004, US5, FR-014; register YR-93, Lab L-141;
 * [ACCOUNT]).
 */
export function accountSections(facts: PlanFacts): AccountSections {
  const ids = (places: readonly Place[]) => places.map((p) => p.accountId);
  const open = (section: AccountSection) => ids(placesIn(facts, section));
  const byName = new Intl.Collator("en").compare;
  return {
    starred: ids(starredPlaces(facts)),
    open: {
      cash: open("cash"),
      credit: open("credit"),
      loans: open("loans"),
      tracking: open("tracking"),
    },
    closed: facts.accounts
      .filter((a) => a.closed)
      .sort((a, b) => byName(a.name, b.name) || (a.id < b.id ? -1 : 1))
      .map((a) => a.id),
  };
}
