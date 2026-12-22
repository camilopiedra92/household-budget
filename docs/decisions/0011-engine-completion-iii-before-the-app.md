# 0011. The rules a last review found missing, before the app

- Status: accepted, 2026-12-22 (the owner's scope for feature 004). Supersedes the feature table of
  [0009](0009-engine-completion-ii-before-the-app.md); its reasons, 0006's and 0004's scope stand.
  Feature 004, [research R14](../../specs/004-engine-completion-iii/research.md#r14-decision-record).
  Amended 2026-12-22: auto-assign's undo became feature 005, so the app and every later feature moved up
  one number.

## Context

Before starting the app, YNAB itself, its articles, its API and the owner's independent analysis were
reviewed once more against features 001 to 003 (2026-12-22). The budgeting maths and the rules beside it
were there, but some facts a plan holds in YNAB had no place here, and a few rules differed.

## Options

1. One more engine-only feature for all of them, before the app; every later feature moves one number up.
2. Add each with its screen in the app's features. The app would start on a data model known to be short,
   and each addition would change stored data and the operation log under a running app.

## Outcome

Option 1. The features become:

| Feature | Scope                                                             |
| ------- | ----------------------------------------------------------------- |
| 001     | Ontology, engine, migration (done)                                |
| 002     | Engine complete (done)                                            |
| 003     | Engine completion II: every rule outside the maths (done)         |
| 004     | Engine completion III: what the 2026-12-22 review found           |
| 005     | Auto-assign undone like any other step                            |
| 006     | Daily-use app                                                     |
| 007     | Scheduled transactions: screens                                   |
| 008     | Targets and auto-assign: screens                                  |
| 009     | Reconciliation, reports, imports, payees and plan export: screens |
| 010     | Public API with tokens                                            |

Where each thing the review found goes:

| Found missing or different                                                                                             | Owner                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Expected income is one figure per plan (YR-87)                                                                         | 004                                                                                       |
| Loan pairing: payments, unpairing, targets, closing, change of loan type (YR-88 to 91)                                 | 004                                                                                       |
| Setting an account's balance (YR-92)                                                                                   | 004                                                                                       |
| Order of accounts and stars (YR-93)                                                                                    | 004                                                                                       |
| Preset and saved views (YR-94)                                                                                         | 004; the selected view is each device's, 006                                              |
| Deleting, restoring and passing on a plan (YR-95)                                                                      | 004                                                                                       |
| Distributing a split (YR-96), a card's interest charges (YR-97)                                                        | 004                                                                                       |
| Making the Credit Card Interest category on its first use, which today only a migration can (`recordInterestCategory`) | 006, with recording interest on a card                                                    |
| Exporting a plan                                                                                                       | 009, with reports and settings                                                            |
| The API's text limits (memo 500, payee 200, group 50)                                                                  | 010: they are the API's contract                                                          |
| Erasing a deleted plan for good                                                                                        | 006, with sign-in and privacy; until then it stays restorable                             |
| Photos on transactions                                                                                                 | After cutover: no rule or figure reads them, and they need file storage nothing else does |

**New plan data gets a type of its own**, not a field on an existing one: `AccountPlace`, `SavedViewPlace`,
`PlanDeletion`. Undo compares whole rows (0010), so a shared field makes one member's step block the undo of
another's (found in review for saved views), and a new required field breaks every row the operation log
already holds. Later features follow this unless the fact changes only together with the row it would join.

## Consequences

- Cutover follows 009, with 010 before it under 0004's condition, as 0009 set out for their old numbers.
- `pnpm reconcile` lists what the owner carries by hand at cutover: pairings, expected income, order and
  stars, and saved views, as YNAB's API publishes none of them.
