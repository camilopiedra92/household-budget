# Quickstart: Validating Feature 002

Prerequisites: `mise install`, `pnpm install`, and for the YNAB checks the token in
`local-data/.env` (never printed).

1. **Every rule's acceptance examples**: `pnpm check`. All tests pass, including each
   acceptance scenario of spec.md US1 to US8 as a test, the property tests for `ceilToStep`,
   `roundHalfAwayToStep` and the breakdowns adding up, and the timing tests (step 4).
2. **The Lab verdicts**: feature 002's Lab experiments, L-80 to L-105, are web-app recipes,
   held in `packages/ynab-lab/src/scenarios.ts` (`webRecipes`). Each is done by hand in YNAB's
   web app, in the Lab plan only. Its readings are compared with the verdict recorded in
   `docs/ynab-reference.md`. `pnpm ynab-lab [L-n ...]` replays only the API scenarios, which are
   feature 001's. Naming a web recipe or an unknown id refuses the run
   (exit 2) before any request.
3. **The real plans** (read-only; ids never committed). For each plan, download YNAB's export
   into a folder under `local-data/exports/`, then run:

   ```sh
   pnpm migrate --ynab-plan <plan id>
   pnpm ynab-snapshot --ynab-plan <plan id> --out local-data/exports/<dir>
   pnpm reconcile --ynab-plan <plan id> --export local-data/exports/<dir>
   ```

   `ynab-snapshot` saves YNAB's month figures and the plan's currency format beside the
   export, and `reconcile` reads them. A re-run of all three takes a few requests (research
   R11), well within YNAB's 200 per hour.

   Expected, as run on 2026-12-20:
   - The active plan reconciles with 0 differences, both in feature 001's comparisons and in
     the target figures, next dates and Age of Money (SC-001).
   - The archived plan reconciles with 0 differences on an export taken after YNAB
     recalculated its Age of Money (2026-12-20; register C-21: before an edit made it
     recalculate, YNAB showed stale figures from 2026-06 on).
   - A second `migrate` applies nothing on either plan (SC-002).

4. **Speed**: `pnpm check` includes the timing tests (tag `bench`,
   `packages/domain/src/engine/engine.bench.test.ts`). Every Function this feature adds runs
   in under 1 s for one month of a 6,000-transaction synthetic plan with 40 schedules, and so
   does Age of Money for all its months.
