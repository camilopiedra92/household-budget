# 0006. Every engine rule before the app

- Status: accepted, 2026-12-12 (the owner's choice of 2026-12-12: finish the business rules
  and the engine before feature 002 starts the app). Supersedes the feature order of
  [0004](0004-v1-scope-and-feature-order.md); 0004's scope and cutover stand.

## Context

Feature 001 left the engine reproducing YNAB's assigned, activity, available and Ready to
Assign figures with 0 differences on both real plans. Decision 0004 put YNAB's other
calculations in the features that also build their screens: Ready to Assign's breakdown in
002, scheduled transactions in 003, targets, auto-assign and averages in 004, Age of Money,
Days of Buffering, debt payoff and reconciliation in 005 ([register](../ynab-reference.md)
rows YR-13 and YR-19 to YR-25). The owner wants the engine finished first, so the app is built
on rules already proven against YNAB, and screens never wait on a rule.

## Options

1. One engine-only feature holding every remaining rule, one user story per rule family,
   each story closed with its own review, before the app.
2. One engine-only feature per rule family (schedules, targets, reports) before the app.
   Smaller reviews, but three spec cycles over one engine, and the families share inputs
   (targets read schedules; Age of Money and Days of Buffering share the outflow history).
3. Keep 0004's order: each rule built with its screens. Leaves the app built over an
   engine that is not finished, which is what the owner rejected.

## Outcome

Option 1. The features become:

| Feature | Scope                                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 001     | Ontology, budgeting engine and YNAB migration (done)                                                                                                                                                                                       |
| 002     | Every remaining engine rule, no screens: Ready to Assign's breakdown, scheduled transactions, targets, auto-assign, averages, Age of Money, Days of Buffering, debt payoff and reconciliation; the migration carries targets and schedules |
| 003     | Daily-use app, as 0004's feature 002                                                                                                                                                                                                       |
| 004     | Scheduled transactions: screens                                                                                                                                                                                                            |
| 005     | Targets and auto-assign: screens                                                                                                                                                                                                           |
| 006     | Reconciliation and reports: screens                                                                                                                                                                                                        |
| 007     | Public API with tokens and its OpenAPI contract, as 0004's feature 006                                                                                                                                                                     |

## Consequences

- Each rule of 002 faces the oracle as 001's did: YNAB's own figures for the real plans
  (the API's `goal_*` fields, months and schedules), the Lab plan, support.ynab.com and the
  independent analysis, recorded in the register.
- Cutover follows feature 006, as 0004 set it after reconciliation and reports.
- 007 moves before cutover under the same condition 0004 gave its feature 006.
