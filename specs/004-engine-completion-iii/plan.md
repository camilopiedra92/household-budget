# Implementation Plan: Engine Completion III — Loan Pairing, Expected Income and the Plan's Own Data

**Branch**: `004-engine-completion-iii` | **Date**: 2026-12-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/004-engine-completion-iii/spec.md`

## Summary

Closes what the 2026-12-22 review of YNAB found missing before any screen is built. It corrects rules of
features 002 and 003 that the Lab contradicts (expected income, loan pairing, a loan's type) and adds the
plan data the app will show (balance edits, order, stars, views, plan deletion and ownership) and two figures
(split distribution, card interest). Nothing is new in kind: Object Types, Actions and pure Functions in the
domain package, tables derived from them, and SQL migrations. Decisions and what lost are in
[research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6.0.3 (strict) on Node 26, unchanged.

**Primary Dependencies**: unchanged: Zod, Drizzle ORM, PGlite, the `ynab` SDK. No new dependency.

**Storage**: Postgres (PGlite in tests and locally), tables derived from the ontology; SQL migrations 0018 to 0022 (R12).

**Testing**: Vitest and fast-check; the migration reconciliation of both real plans (SC-002); the Lab plan for the hypotheses of R15 (read 2026-12-22).

**Target Platform**: the domain package stays pure and runs on device and server.

**Project Type**: the same pnpm workspace.

**Performance Goals**: the five preset views on the 6,000-transaction bench plan in under 1.1 s (SC-007).

**Constraints**: exact integer money; no derived figure stored; one write path; no I/O in the engine; the
YNAB API's 200 requests an hour; real data never committed.

**Scale/Scope**: 12 new Actions, 13 changed; 6 new Functions, 1 changed; 5 new types, 4 changed; tens of
accounts and at most 12 saved views a plan.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                          | How this plan meets it                                                                                                                                                                                                            | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| I. Exact Money                     | `distributeSplit` uses exact rationals, a named rounding and gives the remainder to the first part, with a property test (R10)                                                                                                    | Pass   |
| II. Facts Stored, Balances Derived | Stored: order, star, views' names and categories, places, `deletedAt`. Derived: preset views' contents, sections, interest charges                                                                                                | Pass   |
| III. One Ontology, One Write Path  | Types and Actions declared once. The pairing rule sits in the one check every entry passes (R2)                                                                                                                                   | Pass   |
| IV. One Pure Engine                | Functions in `engine/`, each citing its register row; views reuse auto-assign's funding rules rather than copy them (R7)                                                                                                          | Pass   |
| V. Local-First, No Data Loss       | A deleted plan keeps every fact and refuses writes with a reason (R8). Moves are named by neighbour, so they survive offline edits (R6). New facts have types of their own, so undo keeps working on what the log holds (R6, R12) | Pass   |
| VI. Test-First From YNAB           | Evidence in the spec and YR-87 to YR-97. Each hypothesis was read in the Lab before its code (R15)                                                                                                                                | Pass   |
| VII. Private Data Never Committed  | Synthetic fixtures; the register names only the Lab plan                                                                                                                                                                          | Pass   |
| VIII. English, Localised UI        | No screen; error codes are stable keys; translated preset names stay in the app (R7)                                                                                                                                              | Pass   |
| IX. No Workarounds                 | No escape hatch planned. R2 and R12 fix causes, not symptoms                                                                                                                                                                      | Pass   |

Re-check after Phase 1: no violations.

## Project Structure

### Documentation (this feature)

```text
specs/004-engine-completion-iii/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/actions.md, contracts/functions.md
├── checklists/
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
packages/domain/src/
├── ontology/objects.ts        # ExpectedIncome, Category rule; five new types
├── actions/
│   ├── define.ts              # the deleted-plan gate
│   ├── accounts.ts            # loan type, close, setAccountBalance
│   ├── loan-pairing.ts        # pairLoanCategory (moved here), unpairLoanCategory
│   ├── account-order.ts       # moveAccount, setAccountStar, moveStarredAccount
│   ├── saved-views.ts         # the four view Actions
│   ├── plan.ts                # deletePlan, restorePlan, transferPlanOwnership; createPlan, freshStart
│   ├── transactions.ts        # the paired-loan rule in checkTransferLeg
│   ├── schedules.ts           # an occurrence takes the pairing of its day
│   ├── targets.ts, categories.ts, undo.ts, apply-changes.ts, errors.ts
└── engine/
    ├── funding.ts             # underfunded and overfunded, moved out of autoAssign.ts
    ├── views.ts, accountSections.ts, splits.ts
    └── creditCards.ts, costToBeMe.ts

packages/store/                # migrations 0018 to 0022; PlanDeleted; loaders of the new types
packages/ynab-migration/src/   # a loan's type; a deleted plan; the cutover checklist
docs/decisions/0011-*.md       # supersedes 0009's feature table (R14)
```

**Structure Decision**: the package boundaries of features 001 to 003. `accounts.ts` holds 800 lines and four
concerns, so pairing and order get files of their own; `funding.ts` exists because two callers now need it.

## Complexity Tracking

No violations.
