# 0009. The rules outside the budgeting maths, too, before the app

- Status: accepted, 2026-12-20 (the owner's scope for feature 003); feature table superseded by
  [0011](0011-engine-completion-iii-before-the-app.md). Supersedes the feature table of
  [0006](0006-every-engine-rule-before-the-app.md); 0006's reasons and 0004's scope stand.
  Feature 003, [research R14](../../specs/003-engine-completion-ii/research.md#r14-decision-record).

## Context

Feature 002 finished the budgeting maths with 0 differences on both real plans. YNAB applies
other rules the household meets every day: file and API imports with their import ids and
matching, payee renaming rules and auto-fill, the reports, general undo and redo, Fresh Start
and Plan Reset, bulk operations and the account lifecycle. 0006's table sent the app next, which
would have built screens over rules not yet proven against YNAB, the outcome 0006 itself
rejected.

## Options

1. One more engine-only feature holding every remaining rule, one user story per rule family,
   before the app; every later feature moves one number up.
2. Build each family with its screens (reports with the reports screen, imports with the
   register). Leaves the daily-use app over rules not yet proven, what 0006 rejected.
3. One feature per family before the app: more spec cycles over shared inputs (imports feed
   renaming, matching and undo).

## Outcome

Option 1. The features become:

| Feature | Scope                                                |
| ------- | ---------------------------------------------------- |
| 001     | Ontology, engine, migration (done)                   |
| 002     | Engine complete (done)                               |
| 003     | Engine completion II: every rule outside the maths   |
| 004     | Daily-use app                                        |
| 005     | Scheduled transactions: screens                      |
| 006     | Targets and auto-assign: screens                     |
| 007     | Reconciliation, reports, imports and payees: screens |
| 008     | Public API with tokens                               |

## Consequences

- Cutover follows 007. 008 moves before cutover under 0004's condition, which now applies: the
  household's automation enters transactions through YNAB's API today, and its import ids must
  keep being refused as duplicates (feature 003, SC-001).
- YNAB's API publishes no renaming rule beyond what its data implies: the cutover checklist has the
  owner copy CONTAINS rules, hand-made IS rules and "don't rename" payees from YNAB's Manage
  Payees (research R13, register YR-86). `pnpm reconcile` prints this beside the implied count.
- Every YNAB rule of 003 is recorded in the [register](../ynab-reference.md), as 0006 required of 002.
