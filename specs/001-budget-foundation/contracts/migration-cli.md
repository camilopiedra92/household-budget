# Contract: Migration and Reconciliation Commands

Run from the repository root. The token and the reference exports are read from
`local-data/` (gitignored, constitution VII).

## `pnpm ynab-snapshot --ynab-plan <ynab-plan-id> --out <export-dir>`

Run right after exporting the plan from YNAB. It saves `months.json` (YNAB's month figures,
including `to_be_budgeted`), `server-knowledge.json` and `currency-format.json` (the plan's
`currency_format`) into the export folder. Read-only.

## `pnpm migrate --ynab-plan <ynab-plan-id> [--owner-name <name>] [--time-zone <zone>]`

- The plan keeps YNAB's id. Its owner is the YNAB user behind the token, whose YNAB user id is
  their person id (research.md R14). On the first run, when that person does not exist yet,
  `--owner-name` gives their display name; without it the run stops with exit `1`.
- `--time-zone` is the plan's IANA time zone, which YNAB's API does not expose (FR-014); it
  defaults to this machine's.
- Reads the YNAB plan through the API. The first run is a full read; later runs send
  `last_knowledge_of_server`.
- Maps the plan to Actions and applies them as one batch (all or nothing).
- Prints a JSON summary to stdout:
  `{ planId, created, updated, deleted, serverKnowledge, durationMs }`, counting fact rows
  (the run's own `MigrationSource` record is not counted). An unchanged plan gives 0, 0, 0
  (SC-004).
- Exit codes:
  - `0` applied;
  - `1` refused, with the refused step and its error on stderr and nothing applied, or the
    owner's name missing on a first run;
  - `2` the YNAB API failed (429 is reported with its retry time).

## `pnpm reconcile --plan <plan-id> --export <dir> [--ynab-plan <id>]`

- First makes a delta request from `<dir>/server-knowledge.json`. If YNAB reports any change
  since the export, it refuses to judge (exit 3) and asks for a fresh export.
- Compares `monthFigures` with `<dir>/*Plan.csv` for every category and month: assigned,
  activity and available, exact to the milliunit.
  - CSV amounts are parsed as text. The symbol, its position, and the group and decimal
    separators come from `<dir>/currency-format.json`. A negative is a leading `-` before or
    after the symbol. The value converts to integer milliunits without floating point.
    Anything else does not parse. A value that
    does not parse is reported as a difference, never skipped.
  - A Plan.csv row matches a category by (group name, category name), compared byte for byte
    with trailing spaces included. A key that matches no category or several is reported as a
    difference.
- Compares account balances with `<dir>/*Register.csv`, summed per account, excluding rows
  dated after the export date (those are scheduled transactions, per the spec's
  Clarifications). The export date is the date in the export folder's name (YNAB names it
  "… as of YYYY-MM-DD HH-MM"; the time zone of that stamp is assumed local and not
  verified). It is compared as a plain date with the Register's dates, which carry no time
  zone.
- Compares Ready to Assign per month with `<dir>/months.json`.
- Output: one line per difference, `month, category|account, figure, ynab, ours`, then a
  total.
- Exit codes: `0` when there are 0 differences, `1` otherwise, `3` when YNAB changed since
  the export.

## Output and privacy

Output from `ynab-snapshot`, `migrate` and `reconcile` contains real names and amounts. It goes
to the local terminal or to files under `local-data/`. It is never put in commits, issues or
pull requests, and CI never runs these commands (FR-026).
