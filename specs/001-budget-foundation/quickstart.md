# Quickstart: Budget Foundation

The checks that prove feature 001 works. The commands are defined in
[contracts/migration-cli.md](contracts/migration-cli.md).

## Prerequisites

- `mise install` (Node 26), then `pnpm install`.
- `local-data/.env` with `YNAB_ACCESS_TOKEN=<personal access token>` (YNAB → Account
  Settings → Developer Settings).
- The reference exports unzipped into:
  - `local-data/exports/2026-02-09/`, from
    `~/Development/YNAB/YNAB Export - <plan> as of 2026-02-09 23-38/`;
  - `local-data/exports/2026-12-12/`, from
    `~/Downloads/YNAB Export - <plan> as of 2026-12-12 06-01.zip`.

## 1. All automated checks (what CI runs)

```bash
pnpm check
```

Expected: format, lint, type check and every test pass. This includes the rule tests built
from the YNAB articles cited in the spec, and the money and engine property tests.

## 2. Take a fresh export and snapshot it

In YNAB, export the plan (Plan.csv and Register.csv) into `local-data/exports/<date>/`, then
immediately run:

```bash
pnpm ynab-snapshot --ynab-plan <plan-id> --out local-data/exports/<date>
```

## 3. Migrate and reconcile (SC-001, SC-003)

```bash
pnpm migrate --ynab-plan <plan-id>
pnpm reconcile --plan <planId from the output> --export local-data/exports/<date>
```

Expected: `0 differences`, exit code 0. Exit code 3 means YNAB changed after the export:
repeat step 2.

For the archived plan (SC-002), run steps 2 and 3 with
`<archived-plan-id>`. The 2026-02-09 export predates later edits to that
plan (last modified 2026-11-11), so it needs a fresh export.

## 4. Idempotency (SC-004)

Run `pnpm migrate` from step 3 again. Expected: `created 0, updated 0, deleted 0`.

## 5. Performance (SC-006, SC-007)

`pnpm migrate` prints its duration: expected under 2 minutes. A benchmark test computes
`monthFigures` for 6,000 synthetic transactions: expected under 1 second.
