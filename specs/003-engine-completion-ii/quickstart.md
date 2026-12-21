# Quickstart: Engine Completion II

## Prerequisites

Run `mise install` and then `pnpm install`. `local-data/` must hold the YNAB token and the Lab plan's
id, as in feature 002.

## Validate

1. `pnpm check` must be green: format, lint, type check and every test. This includes:
   - the parsers' cases against synthetic OFX, QIF and CSV fixtures;
   - matching, renaming, reports and undo against the spec's acceptance scenarios;
   - the undo property (SC-004).
2. `pnpm migrate` and then `pnpm reconcile` for each real plan. Expected:
   - 0 differences, feature 001's and 002's included;
   - all 292 import ids, 280 imported payee names, 34 matches and 7 unapproved transactions carried
     on the active plan (SC-001).
3. `pnpm reconcile --resend-imports` for the active plan. Expected: 0 created.
4. `pnpm lab run L-106` through `L-120`. Each verdict is written to `docs/ynab-reference.md`. L-116
   (Fresh Start) runs only with the owner's approval at that moment.
5. The reports for the Lab plan, compared with the web app's Reflect figures for each preset range
   (SC-003).
