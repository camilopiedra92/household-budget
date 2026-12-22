# Quickstart: Validating Engine Completion III

Prerequisites: `mise install`, `pnpm install`, and for step 3 the real snapshots in `local-data/`.

1. **Everything**: `pnpm check`. Green: format, derived schema, lint, types, tests and benches.
2. **Each story** (`pnpm vitest run <file>`):

   | Story | Where                                                 | Expect                                                                                                                              |
   | ----- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
   | US1   | `loan-pairing.test.ts`                                | The eight scenarios; a property: no Action but an undo or a migration stores a new transfer with a paired loan outside its category |
   | US2   | `targets.test.ts`, `costToBeMe.test.ts`               | One figure, read in any later month                                                                                                 |
   | US3   | `account-balance.test.ts`                             | L-142's entry, and the three other cases                                                                                            |
   | US4   | `plan-lifecycle.test.ts`, `plans.integration.test.ts` | Every registered Action but `restorePlan` refused on a deleted plan; facts equal after restoring                                    |
   | US5   | `account-order.test.ts`                               | Order kept through moves, stars and closing                                                                                         |
   | US6   | `saved-views.test.ts`, `views.test.ts`                | Limits, names, order; one category per preset                                                                                       |
   | US7   | `splits.test.ts`, `creditCards.test.ts`               | The spec's four examples; a property: the parts always add up                                                                       |

3. **Real plans** (SC-002): `pnpm migrate` then `pnpm reconcile` for both, on a copy of the local database from
   before this feature. Expect 0 differences, and 0 changes on a second `pnpm migrate`.
4. **Upgrade** (SC-006): `migrations.test.ts` builds a database at migration 0017 with operations in its log,
   upgrades it, undoes, from before the upgrade, a rename, an account's
   creation, an account's deletion and the kept month's income, and is refused the undo of another month's income.
5. **Bench** (SC-007): `views.bench.test.ts`: the five presets on the 6,000-transaction plan in under 1.1 s.
