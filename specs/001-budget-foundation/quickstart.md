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

## 2. Migrate and reconcile the 2026 fresh start (SC-001, SC-003)

```bash
pnpm migrate --ynab-plan <plan-id>
pnpm reconcile --plan <planId from the output> --export local-data/exports/2026-12-12 \
  --ynab-plan <plan-id>
```

Expected: `0 differences`, exit code 0.

Caveat: the plan in YNAB keeps changing after the export. Compare against an export taken at
the time of the migration, or reconcile Ready to Assign through the API only.

## 3. Migrate and reconcile the archived plan (SC-002)

```bash
pnpm migrate --ynab-plan <archived-plan-id>
pnpm reconcile --plan <planId> --export local-data/exports/2026-02-09 \
  --ynab-plan <archived-plan-id>
```

Expected: `0 differences`. The archived plan was last modified on 2026-11-11, after its
export. If the reconciliation reports differences confined to rows changed after 2026-02-09,
take a fresh export of the archived plan and use that as the oracle.

## 4. Idempotency (SC-004)

Run `pnpm migrate` from step 2 again. Expected: `created 0, updated 0, deleted 0`.

## 5. Performance (SC-006, SC-007)

`pnpm migrate` prints its duration: expected under 2 minutes. A benchmark test computes
`monthFigures` for 6,000 synthetic transactions: expected under 1 second.
