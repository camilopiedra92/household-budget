# Implementation Plan: Engine Complete — Every Remaining YNAB Calculation

**Branch**: `002-engine-complete` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/002-engine-complete/spec.md`

## Summary

This feature finishes the engine before any screen (decision 0006). It extends feature 001's
architecture and adds nothing new in kind:

- **Ontology**: four new Object Types (Target, TargetSnooze, ExpectedIncome,
  ScheduledTransaction with its parts), new fields on Transaction and Account where YNAB keeps
  them, and the Actions that write them, each declared once.
- **Engine**: pure Functions for targets, the month's total of targets, schedule dates and
  upcoming amounts, auto-assign proposals, averages, Age of Money, loan interest and payoff,
  reconciliation, and the Ready to Assign and available breakdowns. Each cites its support
  article or register row.
- **Migration**: carries targets, snoozes, schedules and loan terms, and its reconciliation
  compares YNAB's per-month target figures, each schedule's next date and each month's Age of
  Money with ours.
- **Lab**: eleven YNAB behaviours no source settles are observed in the Lab plan before their
  rule's code is written ([research.md](research.md) R12).

The decisions and the alternatives that lost are in [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6.0.3 (strict) on Node 26, as feature 001 (research R4 of 001)

**Primary Dependencies**: unchanged from feature 001 (Zod 4.6, Drizzle ORM 0.45.4 and
drizzle-kit 0.31.11, `ynab` SDK 5.1.0, `csv-parse` 7, PGlite 0.6.3). No new dependency:
exact loan maths uses the platform's `BigInt` (research R9).

**Storage**: Postgres (PGlite in tests and locally); tables derived from the ontology

**Testing**: Vitest 5.1 and fast-check 4.11; the migration reconciliation against both real
plans is the oracle (SC-001)

**Target Platform**: the domain package stays pure and runtime-agnostic (device and server);
store, migration and lab on Node 26

**Project Type**: the same pnpm workspace (domain, store, ynab-api, ynab-lab, ynab-migration)

**Performance Goals**: every Function for one month of the larger real plan (5,655
transactions, about 100 categories, 40 schedules) in under 1 s, as `monthFigures` (SC-007 of
001); Age of Money for every month of that plan in under 1 s

**Constraints**:

- exact integer money; every division names its rounding rule (constitution I, research R3);
- no derived figure stored: targets' figures, upcoming occurrences, averages, Age of Money and
  breakdowns are Functions (II);
- engine free of I/O; today and the plan's time zone are inputs (IV);
- the YNAB API's 200 requests per hour (research R11);
- real data never committed (VII).

**Scale/Scope**: two real plans: 78 categories with targets, 40 schedules, 2 loans with terms;
13 schedule frequencies, 5 target kinds with their variants, 8 auto-assign options (10 on a card payment category)

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                          | How this plan meets it                                                                                                                                                                                                                                                                                                             | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| I. Exact Money                     | every division names a rule with tests: target need is a ceiling to the plan's step, averages round half away from zero, loan interest rounds half toward +∞ as YNAB's client (Lab L-84's amounts were whole, so the rounding stays open with C-11); payoff maths is exact rational arithmetic in `BigInt`, never a float (R3, R9) | Pass   |
| II. Facts Stored, Balances Derived | stored: targets, snoozes, expected income, schedules, loan terms, transactions. Derived: every target figure, upcoming occurrences, averages, Age of Money, breakdowns, proposals and payoff ([data-model.md](data-model.md))                                                                                                      | Pass   |
| III. One Ontology, One Write Path  | new types and Actions declared once in `packages/domain`; tables, validation and the migration's writes derive from them; auto-assign, an occurrence's entry and reconciliation are Actions, never direct writes ([contracts/actions.md](contracts/actions.md))                                                                    | Pass   |
| IV. One Pure Engine                | the new Functions live in `packages/domain/src/engine`, lint-enforced pure; today is an input; each cites its article or register row (R1)                                                                                                                                                                                         | Pass   |
| V. Local-First, No Data Loss       | every new Action carries its operation id; entering an occurrence names the date it enters, so a second device's stale entry is refused, never duplicated (R6)                                                                                                                                                                     | Pass   |
| VI. Test-First From YNAB           | sources consulted and cited in the spec and R1 to R12, including the whole independent analysis; acceptance tests from the spec's scenarios; the eleven unsettled behaviours go to the Lab before code (R12); client code ranks as a hypothesis (R0); the reconciliation compares YNAB's own figures (R11)                         | Pass   |
| VII. Private Data Never Committed  | fixtures synthetic; the reconciliation's cached YNAB responses live in `local-data/`; register rows and the committed Lab recipes carry no real ids, names or amounts (the Lab plan's id comes from `local-data/.env`; amounts are synthetic); the local-only parity check's output is never committed                             | Pass   |
| VIII. English, Localised UI        | no UI; new error codes are stable keys                                                                                                                                                                                                                                                                                             | Pass   |
| IX. No Workarounds                 | strict TS; no escape hatch planned                                                                                                                                                                                                                                                                                                 | Pass   |

Re-check after Phase 1: no violations. Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/002-engine-complete/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── actions.md        # new Actions, inputs and refusals
│   ├── functions.md      # the engine's new Functions, what screens will call
│   └── migration-cli.md  # what migrate and reconcile add
└── tasks.md              # /speckit-tasks
```

### Source Code (repository root)

```text
packages/domain/src/
├── ontology/objects.ts        # + Target, TargetSnooze, ExpectedIncome, ScheduledTransaction,
│                              #   ScheduledSubtransaction; Account and Transaction fields
├── actions/
│   ├── targets.ts             # setTarget, removeTarget, snoozeTarget, setExpectedIncome
│   ├── schedules.ts           # create/update/deleteScheduledTransaction, enterScheduledOccurrence
│   ├── auto-assign.ts         # applyAutoAssign, undoAutoAssign
│   └── reconciliation.ts      # reconcileAccount, updateLoanBalance (+ interest and escrow entries)
├── engine/
│   ├── breakdowns.ts          # readyToAssignBreakdown, availableBreakdown
│   ├── schedules.ts           # occurrences, nextDate, upcoming, dueOccurrences
│   ├── targets.ts             # targetFigures (period, need, underfunded, funded, left, %, completion)
│   ├── costToBeMe.ts          # month's total of targets
│   ├── averages.ts            # assigned and spent last month and their averages
│   ├── autoAssign.ts          # proposals per option, underfunded priority order
│   ├── ageOfMoney.ts          # first-in first-out pool, last ten outflows
│   ├── loans.ts               # monthly interest, payoff simulation and payment for a date
│   └── reconciliation.ts      # cleared and working balances, adjustment amount
└── time/                      # + weekday counting, month-end clamp (existing helpers reused)

packages/store/                # tables derived from the new types; a committed SQL migration
packages/ynab-migration/src/   # map goals, snoozes, schedules; reconcile per-month goal fields,
                               #   date_next and age_of_money (cached month responses)
packages/ynab-lab/src/         # scenarios L-80 to L-90 as replayable recipes
```

**Structure Decision**: the same four package boundaries as feature 001, each a rule (purity,
server-only storage, read-only migration, the Lab as the only writer to YNAB). No new package.

## Complexity Tracking

No violations.
