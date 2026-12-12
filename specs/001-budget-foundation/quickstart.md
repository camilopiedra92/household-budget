# Quickstart: Budget Foundation

The checks that prove feature 001 works. The commands are defined in
[contracts/migration-cli.md](contracts/migration-cli.md).

## Prerequisites

- `mise install` (Node 26), then `pnpm install`.
- `local-data/.env` with `YNAB_ACCESS_TOKEN=<personal access token>` (YNAB → Account
  Settings → Developer Settings).
- Earlier exports (2026-02-09 in `~/Development/YNAB/`, 2026-12-12 in `~/Downloads/`) are
  kept for reference only. Judging needs a fresh export and its snapshot (step 2).

## 1. All automated checks (what CI runs)

```bash
pnpm check
```

Expected: format, lint, type check and every test pass. This includes the rule tests built
from the YNAB articles cited in the spec, and the money and engine property tests.

## 2. Take a fresh export and snapshot it

In YNAB, export the plan (a zip holding Plan.csv and Register.csv) and unzip it into
`local-data/exports/<date>/`, then immediately run, with the plan's id from its YNAB web
address (`app.ynab.com/<plan-id>/...`):

```bash
pnpm ynab-snapshot --ynab-plan <plan-id> --out local-data/exports/<date>
```

## 3. Migrate and reconcile (SC-001, SC-003)

```bash
pnpm migrate --ynab-plan <plan-id> --owner-name "<your name>"
pnpm reconcile --ynab-plan <plan-id> --export local-data/exports/<date>
```

`--owner-name` is needed only the first time. Expected: `0 differences`, exit code 0. Exit code
3 means YNAB changed after the export: repeat step 2. Exit code 1 with "migrated at server
knowledge …" means the database is not at the export's knowledge: run `pnpm migrate` again.

For the archived plan (SC-002), run steps 2 and 3 with
the archived plan's id. The 2026-02-09 export predates later edits to that
plan, so it needs a fresh export. Observed 2026-12-12: both plans reconcile with 0
differences against exports taken that day.

## 4. Idempotency (SC-004)

Run `pnpm migrate` from step 3 again. Expected, in its JSON summary:
`"created":0,"updated":0,"deleted":0`.

## 5. Performance (SC-006, SC-007)

`pnpm migrate` prints `durationMs` in its summary: expected under 2 minutes (observed
2026-12-12: 5.4 s for the archived plan into an empty database). A benchmark test computes
`monthFigures` for 6,000 synthetic transactions: expected under 1 second.
