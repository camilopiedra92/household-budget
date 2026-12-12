# Quickstart: Validating Feature 002

Prerequisites: `mise install`, `pnpm install`, and for the YNAB checks the token in
`local-data/.env` (never printed).

1. **Every rule's acceptance examples**: `pnpm check`. All tests pass, including each
   acceptance scenario of spec.md US1 to US7 as a test, and the property tests for
   `ceilToStep`, `roundHalfAwayToStep` and the breakdowns adding up.
2. **The Lab verdicts**: `pnpm -s ynab-lab L-80` … `L-87` (Lab plan only). Each prints MATCHED
   against the verdict recorded in `docs/ynab-reference.md`.
3. **The real plans** (read-only; one plan per hour for the rate limit; ids never committed):

   ```sh
   pnpm migrate --ynab-plan <plan id> --owner-name "<your name>"
   pnpm reconcile --ynab-plan <plan id> --export local-data/exports/<dir>
   ```

   Run it once per real plan, each in its own hour.

   Expected: 0 differences in feature 001's comparisons and in the target figures, next dates
   and Age of Money (SC-001); a second `migrate` applies nothing (SC-002).

4. **Speed**: `pnpm check` includes the timing tests (tag `bench`): each new Function for one
   month of a 6,000-transaction synthetic plan under 1 s.
