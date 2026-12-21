# 0004. v1 replaces YNAB for the household, in six features

- Status: accepted, 2026-12-12; feature order superseded by [0006](0006-every-engine-rule-before-the-app.md) (the owner's brainstorm of 2026-12-12 and their goal, stated the
  same day, to stop paying YNAB and use only this app)

## Context

The household budgets in YNAB and wants to stop paying for it. Feature 001 proves the engine
reproduces YNAB's figures (both reference plans reconcile with 0 differences, 2026-12-12), but
it has no screens, sign-in or sync. Each later feature is specified on its own; this record
fixes what v1 holds, in what order, and when YNAB can be cancelled, so no feature reopens it.

The YNAB API answers `403.1 subscription_lapsed` once the subscription lapses
([api.ynab.com/v1](https://api.ynab.com/v1)), and account types, transfer pairs, reconciled
state and flags come only through the API: the CSV export cannot rebuild a plan.

## Options

1. Everything daily use needs before cancelling, in dependency order: the daily-use app
   first, then the YNAB features the household uses beyond it.
2. Cancel after the daily-use app alone, dropping scheduled transactions, targets and
   reconciliation until they are built. Loses YNAB features the household relies on, and
   the final migration would carry targets and schedules nowhere.
3. One large feature for the whole app. Too large to specify, review and close with the
   cadence each feature follows.

## Outcome

Option 1, as six Spec Kit features, each through its own cycle:

| Feature | Scope                                                                                                                                                                                               |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 001     | Ontology, budgeting engine and YNAB migration                                                                                                                                                       |
| 002     | Daily-use app: sign-in (passkeys and Google), plans shared by choice, the plan view and assigning, transactions, an installable web app on web and phone that works offline and syncs (research R1) |
| 003     | Scheduled transactions                                                                                                                                                                              |
| 004     | Targets                                                                                                                                                                                             |
| 005     | Reconciliation and reports                                                                                                                                                                          |
| 006     | Public API with tokens (for N8N entry) and its OpenAPI contract                                                                                                                                     |

The interface is in English and Spanish throughout (constitution VIII).

## Consequences

- Until 005 is done, YNAB stays the household's tool; after each delta, `pnpm migrate` and
  `pnpm reconcile` keep 0 differences.
- Cutover, after 005: a fresh export, snapshot, migration and reconciliation of every plan to
  keep (the active plan, the archived one, and the plan that ended in 2025-12), with the
  exports kept in `local-data/`. YNAB is cancelled last.
- 006 moves before cutover if the household enters transactions through N8N day to day:
  that entry path must exist before YNAB's does not.
