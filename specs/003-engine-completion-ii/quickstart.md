# Quickstart: Engine Completion II

## Prerequisites

Run `mise install` and then `pnpm install`. `local-data/` must hold the YNAB token and the Lab plan's
id, as in feature 002.

## Validate

1. `pnpm check` must be green: format, lint, type check and every test. This includes:
   - the parsers' cases against synthetic OFX, QIF and CSV fixtures;
   - matching, renaming, reports and undo against the spec's acceptance scenarios;
   - the undo property (SC-004).
2. `pnpm migrate --ynab-plan <id>` and then `pnpm reconcile --ynab-plan <id> --export <dir>` for each
   real plan, `<dir>` holding a fresh YNAB export of that plan (Settings, Export Plan) at the same server
   knowledge as the API read; reconcile exits 3 when they differ. Expected:
   - 0 differences, feature 001's and 002's included;
   - every import id, imported payee name, match and partner YNAB holds carried, and the implied rules
     counted (SC-001). Observed 2026-12-21 on the active plan: 292 import ids, 280 imported payee names,
     34 matches and their 34 partners, 159 blocked import ids, 77 implied rules; the unapproved count
     follows YNAB's, which fell from 7 to 1 as the household approved rows.
3. The same reconcile with `--resend-imports` on the active plan. Expected: every import id resent, 0
   created (observed: 451 resent, 0 created).
4. The Lab recipes L-106 to L-124 are done by hand in YNAB's web app, in the Lab plan: `pnpm ynab-lab`
   refuses them and names them as recipes. Each verdict is in `docs/ynab-reference.md`; L-116 (Fresh
   Start) runs only with the owner's approval at that moment.
5. The reports for the Lab plan, compared with the web app's Reflect figures for each preset range by
   recipe L-121 (SC-003).
6. `pnpm check` includes the timing tests (tag `bench`): a 1,000-row import, each report over 12 months
   of the large synthetic plan, and an undo.
