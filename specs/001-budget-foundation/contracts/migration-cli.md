# Contract: Migration and Reconciliation Commands

Run from the repository root. The token and the reference exports are read from
`local-data/` (gitignored, constitution VII).

## `pnpm migrate --ynab-plan <ynab-plan-id> [--plan <plan-id>]`

- Reads the YNAB plan through the API. The first run is a full read; later runs send
  `last_knowledge_of_server`.
- Maps the plan to Actions and applies them as one batch (all or nothing).
- Prints a JSON summary to stdout: `{ planId, created, updated, deleted, serverKnowledge }`.
  An unchanged plan gives 0, 0, 0 (SC-004).
- Exit codes:
  - `0` applied;
  - `1` refused, with the Action errors on stderr and nothing applied;
  - `2` the YNAB API failed (429 is reported with its retry time).

## `pnpm reconcile --plan <plan-id> --export <dir> [--ynab-plan <id>]`

- Compares `monthFigures` with `<dir>/*Plan.csv` for every category and month: assigned,
  activity and available, exact to the milliunit.
- Compares account balances with `<dir>/*Register.csv`, summed per account, excluding rows
  dated after the export date (those are scheduled transactions, per the spec's
  Clarifications).
- With `--ynab-plan`, also compares Ready to Assign per month with the API's
  `to_be_budgeted`.
- Output: one line per difference, `month, category|account, figure, ynab, ours`, then a
  total.
- Exit codes: `0` when there are 0 differences, `1` otherwise.
