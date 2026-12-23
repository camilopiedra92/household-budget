# Tasks: Undo an Auto-Assign Like Any Other Step

**Input**: Design documents from `/specs/005-auto-assign-undo/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: written first, case by case, each seen to fail for the reason its case predicts.

## Phase 1: User Story 1 - Take back an auto-assign and leave no trace in Recent Moves (Priority: P1)

**Goal**: one way to undo every step, and existing plans keep theirs.

**Independent Test**: undo and redo an auto-assign and a Plan Reset, comparing every fact.

- [x] T001 [US1] Undo and redo an auto-assign and a Plan Reset through the general inverse in packages/domain/src/actions/undo.ts
      Cases (packages/domain/src/actions/undo.test.ts): US1-AS1 facts as before; US1-AS2 redo, same facts; US1-AS3 reset over several months; US1-AS4 changed since → undo.changed; changed and set back → undone; US1-AS5 category deleted since → undo.changed; the sweep compares movements for every Action
- [x] T002 [US1] Remove `undoAutoAssign`, `newIds`, `at` and `autoAssign.changed` in packages/domain/src/actions/auto-assign.ts, undo.ts and errors.ts (FR-005); no case of its own: the sweep names every exported Action
- [x] T003 [US1] Remove `assignedAfter` from the ontology and its rows in packages/domain/src/ontology/objects.ts, and migrate the table and the operation log in packages/store/drizzle/0023_*.sql
      Cases (packages/store/src/migrations.test.ts): US1-AS6 movements kept, an assignment and an auto-assign recorded before undone and redone; US1-AS7 an old undo redone, its reversing movements gone; the log's other keys untouched
- [x] T004 [US1] Record the rule: YR-60, YR-72, YR-76, YR-85, L-176 and L-202 in docs/ynab-reference.md; amend docs/decisions/0010 and 0011
- [x] T005 Close US1 without review

- [x] T007 [US1] A month a step opened stays open when it is undone in packages/domain/src/actions/undo.ts (branch review, research R6)
      Cases (packages/domain/src/actions/undo.test.ts): US1-AS8 after an auto-assign and a manual assignment; settings changed or a further month opened since → undone; the settings' own undo; an old undo that closed the month, redone. (packages/store/src/migrations.test.ts): migration 0024 opens again a month an old undo closed. (packages/store/src/undo.integration.test.ts): US1-AS1 to AS3 through the store
- [x] T006 Close the feature

## Dependencies & Execution Order

In order. No task is parallel: T002 removes what T001 stops using, and T003 what T002 stops reading.
