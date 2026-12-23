# Implementation Plan: Undo an Auto-Assign Like Any Other Step

**Branch**: `005-auto-assign-undo` | **Date**: 2026-12-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/005-auto-assign-undo/spec.md`

## Summary

Undoing an auto-assign or a Plan Reset removes its movements, as YNAB does, instead of writing opposite ones. The
general undo already does this for every other step; the change removes the exception, and what existed only for
it, and brings recorded history to the new shape. Decisions and what lost: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6.0.3 (strict) on Node 26, unchanged.

**Primary Dependencies**: unchanged: Zod, Drizzle ORM, PGlite.

**Storage**: Postgres (PGlite in tests and locally); migration 0023 drops `money_movements.assigned_after` and
its key from the operation log (R3); migration 0024 opens again the months an older undo closed (R6).

**Testing**: Vitest and fast-check; the sweep in `undo.test.ts` that undoes and redoes every Action.

**Target Platform**: the domain package runs on device and server.

**Project Type**: the same pnpm workspace.

**Performance Goals**: none new; the migration runs once.

**Constraints**: no recorded step may be lost or refused because of the upgrade (FR-006).

**Scale/Scope**: one Action, one error, two inputs and one field removed; no new type, Action or dependency.

## Constitution Check

_GATE: passed before Phase 0 and again after Phase 1._

| Principle            | How it is met                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| I. Exact money       | No arithmetic added; amounts go back to the recorded ones                                          |
| II. Facts stored     | Removes a stored figure (`assignedAfter`)                                                          |
| III. One ontology    | The field goes from the ontology; table and snapshot are generated from it, checked by `db:verify` |
| IV. One pure engine  | Undo stays pure; no I/O                                                                            |
| V. No data loss      | Movements kept on upgrade; the log keeps step, undo and redo; an undo over a later change refused  |
| VI. Test-first, YNAB | Lab L-176 and L-202, the article, the API and `ynab_info` cited (R1); register rows updated        |
| VII. Private data    | Synthetic fixtures only                                                                            |
| VIII. English        | Yes; no user-facing text                                                                           |
| IX. No workarounds   | The exception is removed, not bypassed; no compatibility rule left in the code (R3)                |

## Project Structure

### Documentation (this feature)

```text
specs/005-auto-assign-undo/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, tasks.md
├── contracts/actions.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
packages/domain/src/actions/{undo,auto-assign,assignments,categories,errors}.ts
packages/domain/src/ontology/objects.ts
packages/store/drizzle/0023_*.sql
docs/ynab-reference.md, docs/decisions/{0010,0011}-*.md
```

**Structure Decision**: the existing packages; no new file but the migration.
