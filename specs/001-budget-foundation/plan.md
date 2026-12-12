# Implementation Plan: Budget Foundation — Plan Model, Budgeting Rules and YNAB Migration

**Branch**: `001-budget-foundation` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-budget-foundation/spec.md`

## Summary

This feature builds the budgeting core with no screens:

- **The ontology**: typed Object Types, Links and Actions, declared once.
- **The engine**: a pure TypeScript budgeting engine that derives every figure YNAB shows
  from stored facts.
- **Persistence**: facts stored in Postgres, with tables derived from the ontology.
- **The migration**: reads a YNAB plan through the YNAB API and applies it as one batch of
  Actions.
- **The reconciliation**: proves the migrated plan matches YNAB's own export figures to the
  milliunit.

The decisions and the alternatives that lost are in [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6.0.3 (strict) on Node 26, pinned in `mise.toml` (research R4)

**Primary Dependencies**:

- Zod 4.6 (ontology validators)
- Drizzle ORM 0.45.4 + drizzle-kit 0.31.11 (tables derived from the ontology)
- `ynab` SDK 5.1.0
- `csv-parse` 7 (oracle files)
- PGlite 0.6.3 (tests and local runs)

**Storage**: Postgres (the source of truth). PGlite in tests and locally; the managed
provider is chosen in feature 002.

**Testing**: Vitest 5.1, plus fast-check 4.11 for property tests

**Target Platform**: Node 26 for the store and the migration. The domain package is pure and
runtime-agnostic: it also runs in browsers in feature 002.

**Project Type**: pnpm workspace with three packages (domain library, store library,
migration CLI)

**Performance Goals**: migration of 6,000 transactions in under 2 minutes (SC-006);
`monthFigures` for 6,000 transactions in under 1 s (SC-007)

**Constraints**:

- exact integer money (constitution I);
- no derived figure stored (II);
- engine free of I/O (IV);
- all-or-nothing migration (FR-024);
- YNAB API limit of 200 requests per hour (research R7);
- real data never committed (VII).

**Scale/Scope**: about 12 YNAB plans in the household account; the reference plans hold
1,701 and 5,655 transactions, 11 to 13 accounts, and about 100 categories

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                          | How this plan meets it                                                                                                                                                                               | Status                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| I. Exact Money                     | branded `Money` safe-integer milliunits, `allocate` with largest remainder, property tests (R2)                                                                                                      | Pass                                                                           |
| II. Facts Stored, Balances Derived | the tables hold only facts ([data-model.md](data-model.md)); `monthFigures` and `accountBalances` are Functions                                                                                      | Pass                                                                           |
| III. One Ontology, One Write Path  | field builders carry both the validator and the column spec; the store derives tables; the migration issues Actions (R5, [contracts/actions.md](contracts/actions.md))                               | Pass. The sync and OpenAPI derivations wait for their first callers (002, 003) |
| IV. One Pure Engine                | `packages/domain` is lint-enforced free of I/O; today is passed in; each rule cites its article, or its docs/ynab-reference.md row where no article covers it (constitution IV as amended in v1.1.0) | Pass                                                                           |
| V. Local-First, No Data Loss       | operation ids for idempotency, one transaction per Action or batch (R9); device durability and point-in-time recovery arrive with 002                                                                | Pass for this scope                                                            |
| VI. Test-First From YNAB           | rule tests from the spec's cited scenarios; reconciliation against both exports and API months (R7, R8)                                                                                              | Pass                                                                           |
| VII. Private Data Never Committed  | `local-data/` gitignored; synthetic fixtures; gitleaks in CI (R11); T026b reads the independent analysis's dataset locally, from outside the repo, and its output is never committed                 | Pass                                                                           |
| VIII. English, Localised UI        | everything in English; Action error codes are stable keys for later localisation; no UI in this feature                                                                                              | Pass                                                                           |
| IX. No Workarounds                 | strict TS 6.0.3 with type-aware lint, so there is no split compiler (R4)                                                                                                                             | Pass                                                                           |

Re-check after Phase 1: no violations. Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-budget-foundation/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── actions.md
│   └── migration-cli.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
package.json             # workspace scripts: check, migrate, reconcile
pnpm-workspace.yaml
mise.toml                # node 26
tsconfig.json            # one strict config; tsc --noEmit (Node 26 runs .ts directly)
eslint.config.js         # includes the purity rules for packages/domain
.prettierrc.json
.gitignore               # local-data/, node_modules, dist
.github/workflows/ci.yml # pnpm check + gitleaks

packages/domain/         # pure: no I/O, runs on server and device
├── src/money/           # Money, parse/format, allocate
├── src/time/            # IsoDate, YearMonth helpers
├── src/ontology/        # field builders, Object Types, Links
├── src/actions/         # Action schemas, preconditions, apply → fact changes
└── src/engine/          # monthFigures, accountBalances, credit card funding
    (tests beside each module: *.test.ts)

packages/store/          # Postgres persistence
├── src/schema.ts        # Drizzle tables derived from the ontology
├── src/apply.ts         # applyAction / applyBatch: one transaction, operation log
├── src/load.ts          # load a plan's facts for the engine
└── drizzle/             # committed SQL migrations from drizzle-kit

packages/ynab-api/       # what the Lab and the migration share: token-safe errors, 429
└── src/index.ts         #   handling and SDK configuration; sends nothing on its own

packages/ynab-lab/       # CLI: ynab-lab — replays the lab scenarios in the household's
├── src/client.ts        #   "Lab" plan (the only package that writes to YNAB)
├── src/scenarios.ts
└── src/runner.ts

packages/ynab-migration/ # CLI: migrate, reconcile
├── src/ynab-client.ts   # SDK calls, delta requests
├── src/map.ts           # YNAB entities → Actions (diff against current facts)
├── src/reconcile.ts     # Plan.csv / Register.csv / API months vs engine
└── src/cli.ts

local-data/              # gitignored: .env (token), exports/, PGlite data
```

**Structure Decision**: four packages, because each boundary is a rule:

- the domain must stay pure (IV) and ship to devices;
- the store is server-only;
- the migration is a tool that later features do not depend on, and it only reads YNAB;
- the lab is the only code that writes to YNAB, and only to the dedicated Lab plan.

Feature 002 adds `apps/web` (the PWA) and the sync layer beside them.

## Complexity Tracking

No violations.
