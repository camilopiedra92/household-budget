# Implementation Plan: Engine Completion II — Every YNAB Rule Outside the Budgeting Maths

**Branch**: `003-engine-completion-ii` | **Date**: 2026-12-20 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/003-engine-completion-ii/spec.md`

## Summary

This feature completes the engine's rules outside the budgeting maths before any screen is built
(decision 0006, continued by decision 0009, research R14). It extends the architecture of features 001
and 002 and adds nothing new in kind:

- **Ontology**:
  - import fields on Transaction;
  - three new Object Types: PayeeRenameRule, BlockedImportId and MatchedPartner;
  - a renaming switch on Payee;
  - a group id on Operation.
    Each is declared once.
- **Actions**:
  - importing and matching;
  - renaming rules and payee maintenance;
  - the account lifecycle;
  - bulk operations;
  - undo and redo;
  - Fresh Start and Plan Reset.
    Each is an Action with its preconditions (constitution III). Feature 008's public API will call the
    same import Actions.
- **Pure Functions**:
  - the bank-file parsers (OFX, QFX, QIF, CSV);
  - import-id assignment;
  - match finding;
  - payee resolution and suggestions;
  - the four reports.
    Each cites its article or register row.
- **Migration**: carries import ids, imported payee names, matches and approval, and the renaming rules
  they imply. Its reconciliation compares them with YNAB's.
- **Lab**: every point the articles leave unstated is observed in the Lab plan before its rule's code is
  written ([research.md](research.md) R12).

The decisions and the alternatives that lost are in [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6.0.3 (strict) on Node 26, as in features 001 and 002.

**Primary Dependencies**:

- Unchanged: Zod 4.6, Drizzle ORM 0.45.4, the `ynab` SDK 5.1.0, PGlite 0.6.3.
- `csv-parse` 7, a new dependency of `packages/domain` for CSV bank files (owner-approved; research R2:
  it was not installed before, as this plan first said).
- No new dependency enters the workspace.

**Storage**: Postgres (PGlite in tests and locally). Tables are derived from the ontology; each schema
change is its own committed SQL migration (0012 to 0016), as built: squashing them would rewrite what
local databases already applied.

**Testing**:

- Vitest 5.1 and fast-check 4.11.
- The migration reconciliation against both real plans is the oracle (SC-001).
- The Lab plan settles what the articles leave unstated (SC-002, SC-003).

**Target Platform**: The domain package, the file parsers included, stays pure and runtime-agnostic, so
it runs on device and server. Store, migration and lab run on Node 26.

**Project Type**: The same pnpm workspace: domain, store, ynab-api, ynab-lab and ynab-migration.

**Performance Goals**:

- Importing a 1,000-row file into the larger real plan, matching included, in under 1 s.
- Each report over all dates of that plan (5,655 transactions) in under 1 s.
- One undo in under 100 ms.

**Constraints**:

- exact integer money; report averages name their rounding rule (constitution I);
- no derived figure stored: reports, payee suggestions and match candidates are Functions (II);
- one write path: import through the API and through a file are the same Actions (III);
- no I/O in the engine: today, the file's bytes and the plan's time zone are inputs (IV);
- every import is idempotent by import id, and every undo is refused on a conflict (V);
- the YNAB API's limit of 200 requests per hour;
- real data never committed (VII).

**Scale/Scope**:

- Active plan: 1,654 transactions; 292 imported, 280 with an imported payee name, 34 matched.
- Accounts: 24 across both plans, 8 of them closed.
- New in this feature: 4 file formats, 4 reports, and about 20 new Actions.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                          | How this plan meets it                                                                                                                                                                                                                                        | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| I. Exact Money                     | File amounts are parsed into milliunits from decimal text, never through a float (R2). Report averages divide by a named rule, half away from zero to the plan's step, as feature 002's averages (R7).                                                        | Pass   |
| II. Facts Stored, Balances Derived | Stored: import fields, renaming rules, blocked import ids, matched partners. Derived: reports, payee suggestions, match candidates, Net Worth balances ([data-model.md](data-model.md)).                                                                      | Pass   |
| III. One Ontology, One Write Path  | New types and Actions are declared once in `packages/domain`. File import and the future API call the same `importTransactions` Action. Undo, bulk operations, Fresh Start and Plan Reset are Actions ([contracts/actions.md](contracts/actions.md)).         | Pass   |
| IV. One Pure Engine                | Parsers, matching, resolution and reports live in `packages/domain`, where lint enforces purity. Each rule cites its article or register row.                                                                                                                 | Pass   |
| V. Local-First, No Data Loss       | Import ids make every import idempotent, and blocked ids stop a deleted import coming back (R3). Undo checks every touched row still holds what the Action left, and is refused otherwise (R10). Matched partners are kept, so unmatching loses nothing (R4). | Pass   |
| VI. Test-First From YNAB           | Sources consulted and cited in the spec and in R1 to R13. Acceptance tests come from the spec's scenarios. Every unstated point goes to the Lab before its code (R12).                                                                                        | Pass   |
| VII. Private Data Never Committed  | Fixture files (OFX, QIF, CSV) are synthetic. Real counts appear only as counts. Register rows carry no real payee texts, ids or amounts.                                                                                                                      | Pass   |
| VIII. English, Localised UI        | No UI. New error codes are stable keys.                                                                                                                                                                                                                       | Pass   |
| IX. No Workarounds                 | Strict TS; no escape hatch planned.                                                                                                                                                                                                                           | Pass   |

Re-check after Phase 1: no violations. Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/003-engine-completion-ii/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── actions.md        # new Actions, inputs and refusals
│   ├── functions.md      # new Functions: parsers, matching, payees, reports
│   └── migration-cli.md  # what migrate and reconcile add
└── tasks.md              # /speckit-tasks
```

### Source Code (repository root)

```text
packages/domain/src/
├── ontology/objects.ts        # + PayeeRenameRule, BlockedImportId, MatchedPartner;
│                              #   import fields on Transaction; Payee.renameOnImport; Operation.groupId
├── import/                    # pure: bank-file parsing to statement rows
│   ├── ofx.ts                 # OFX 1.x (SGML) and 2.x (XML); QFX is OFX
│   ├── qif.ts
│   ├── csv.ts                 # column mapping, signed or split amounts, swap options
│   └── importIds.ts           # YNAB:<milliunits>:<date>:<occurrence>
├── actions/
│   ├── imports.ts             # importTransactions, matchTransactions, unmatchTransaction,
│   │                          #   approveTransactions, rejectTransactions
│   ├── payees.ts              # + renaming rules, combinePayees, payee deletion with replacement
│   ├── accounts.ts            # + closeAccount, reopenAccount, replaceWithLoanAccount; delete rule
│   ├── bulk.ts                # moveTransactions, duplicateTransactions, bulk field edits
│   ├── undo.ts                # undoOperation, redoOperation
│   └── plan.ts                # + freshStart, planReset
└── engine/
    ├── matching.ts            # match candidates: window, tie-break
    ├── payees.ts              # resolvePayee (rules, name, new), payeeSuggestions
    └── reports.ts             # incomeVsExpense, spendingBreakdown, spendingTrends, netWorth

packages/store/                # derived tables; SQL migrations 0012-0016; Operation.groupId
packages/ynab-migration/src/   # carry import fields, deleted partners, implied IS rules; reconcile them
packages/ynab-lab/src/         # recipes L-106 onward (R12)
docs/decisions/0009-*.md       # supersedes 0006's feature table (R14)
```

**Structure Decision**: The same package boundaries as features 001 and 002, each a rule: purity,
server-only storage, read-only migration, and the Lab as the only writer to YNAB. Bank-file parsing goes
in the domain package because it runs on the device. Nothing is new in kind.

## Complexity Tracking

No violations.
