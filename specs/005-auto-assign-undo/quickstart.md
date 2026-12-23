# Quickstart: Undo an Auto-Assign Like Any Other Step

1. `pnpm vitest run packages/domain/src/actions/undo.test.ts`: an auto-assign and a Plan Reset, undone and redone,
   leave the facts of before and after (SC-001, SC-002), alone and in the sweep of every Action.
2. `pnpm vitest run packages/store/src/migrations.test.ts packages/store/src/undo.integration.test.ts`: a plan
   recorded before migration 0023 keeps its movements, and its steps are undone and redone (SC-003).
3. `pnpm check`: everything CI runs, `db:verify` included.
