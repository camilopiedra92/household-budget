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
  `last_knowledge_of_server`. Each read takes the plan and its transactions list at the same
  knowledge, the list for the split parts' transfer links (research R7); YNAB changing between
  the two exits `2`, to be run again.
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

## `pnpm reconcile --ynab-plan <ynab-plan-id> --export <dir>`

- The plan keeps YNAB's id, so one id names both. The plan must have been migrated at the
  export's server knowledge (`<dir>/server-knowledge.json`); otherwise exit `1`, asking for
  `pnpm migrate` first, since a difference could then be a later edit.
- First reads the whole plan from YNAB (one request). If YNAB's server knowledge moved since
  `<dir>/server-knowledge.json`, it refuses to judge (exit 3) and asks for a fresh export;
  otherwise that read is YNAB's plan at the export.
- The export date is the one YNAB writes into the Plan.csv file name ("<plan> as of
  YYYY-MM-DD HH-MM - Plan.csv"); the time zone of that stamp is assumed local and not
  verified. The engine computes the plan as of that date.
- Compares `monthFigures` with `<dir>/*Plan.csv` for every row: assigned, activity and
  available, exact to the milliunit.
  - The export (observed 2026-12-12) starts with a byte-order mark, quotes text, writes months
    as "Mmm YYYY" and amounts unquoted as the plan's symbol and digits with its decimal
    separator and no group separator, a negative with a leading `-` ("-$110.00"). Amounts are
    parsed as text with the separators and symbol of `<dir>/currency-format.json`, into
    integer milliunits without floating point. A value that does not parse is reported as a
    difference, never skipped.
  - A row matches a category by (group name, category name), byte for byte. YNAB files every
    hidden category, or category of a hidden group, under a "Hidden Categories" group by its
    own name: such a row matches a hidden category by name. Visible rows match only visible
    categories. A key that matches no category or several is reported as a difference.
  - The export leaves out Inflow: Ready to Assign and Uncategorized.
- Compares account balances with `<dir>/*Register.csv`, summed per account name, excluding
  rows dated after the export date (scheduled transactions, per the spec's Clarifications).
  Dates are read in the plan's date format. An account of ours with a balance and no Register
  row is a difference.
- Compares every transaction and split part with that read, field by field (account, date,
  amount, payee, category, transfer links, memo, cleared, approved, flag, debt type; a part's
  parent, amount, payee, category, memo and transfer links), and reports one only side holds.
  YNAB's ids of transactions entered from a scheduled one are derived as `migrate` derives
  them. Not reported, as the plan's on purpose: a split parent's category (FR-016) and the
  links of a split part's pair (register YR-37). A difference prints as
  `<month>, transaction <id>, <field>, <YNAB's value>, <ours>` (research R16).
- Compares Ready to Assign per month with `<dir>/months.json`.
- Output: one line per difference, `month, category|account, figure, ynab, ours`, then
  `<n> differences`.
- Exit codes: `0` when there are 0 differences, `1` otherwise (or when the export cannot be
  read, the plan is not migrated, or the engine refuses an unobserved case), `2` when the YNAB
  API fails, `3` when YNAB changed since the export.

## Output and privacy

Output from `ynab-snapshot`, `migrate` and `reconcile` contains real names and amounts. It goes
to the local terminal or to files under `local-data/`. It is never put in commits, issues or
pull requests, and CI never runs these commands (FR-026).
