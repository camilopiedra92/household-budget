# Data Model: Engine Completion III

Declared once in `packages/domain/src/ontology/objects.ts`; tables, checks and keys derive from it
(decision 0003). Only what changes is listed.

## Changed types

| Type           | Change                                                                                                                      | Rule                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Plan           | `ownerId` may change                                                                                                        | Only by `transferPlanOwnership`; the owner never has a PlanMember row (R9) |
| Account        | `type` may change between loan types; leaving mortgage adds an escrow entry of 0 for the month                              | R4                                                                         |
| Category       | `linkedAccountId` of a standard category may be cleared; its unique rule covers payment and standard categories not deleted | R3: one category per loan                                                  |
| ExpectedIncome | − `month`; key is `planId`                                                                                                  | At most one per plan; no row when cleared                                  |

## New types

| Type              | Fields                                                                              | Key                    | Rules                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| AccountPlace      | `accountId` → Account, `planId`, `sortOrder`, `starOrder` or none                   | `accountId`            | One per account. `starOrder` only on an open cash or credit account. Ties fall to the account id (R6)                     |
| PlanDeletion      | `planId`, `deletedAt`                                                               | `planId`               | While it exists only `restorePlan` runs (R8)                                                                              |
| SavedView         | `id`, `planId`, `name`, `nameKey`                                                   | `id`                   | Name trimmed, 1 to 50 characters; `nameKey` unique in the plan and not a preset's or "All"; at most 12 when creating (R7) |
| SavedViewCategory | `viewId` → SavedView, `categoryId` → Category, `planId`                             | `viewId`, `categoryId` | Standard or card payment categories, not deleted. Hidden ones may be held                                                 |
| SavedViewPlace    | `viewId` → SavedView, `planId`, `sortOrder`                                         | `viewId`               | One per saved view, last when created (R7)                                                                                |
| PresetViewPlace   | `planId`, `preset`: underfunded, overfunded, moneyAvailable or snoozed; `sortOrder` | `planId`, `preset`     | Always four rows per plan. Shares one order with SavedViewPlace; ties fall to the preset name or view id, presets first   |

Sections, derived from the account's type and never stored: cash (checking, savings, cash), credit (credit
card, line of credit), loans, tracking.

Rows are deleted before what they refer to: AccountPlace before its Account, SavedViewCategory before its
Category or SavedView, SavedViewPlace before its SavedView.

## States

- **Plan**: live → (`deletePlan`) deleted → (`restorePlan`) live.
- **Loan pairing**: free → (`pairLoanCategory`, `replaceWithLoanAccount`) paired → (`unpairLoanCategory`,
  `closeAccount`, `deleteAccount`, a migration closing it) free.
- **Star**: none → (`setAccountStar`) starred → (`setAccountStar`, `closeAccount`, a migration closing it)
  none.

## Upgrade of stored data (R12)

| Migration | Existing rows                                                                                                                                                | Operation log                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 0018      | The unique index on `linked_account_id` rebuilt with the wider rule, after checking no loan has two live categories. Loans already closed and paired stay so | Unchanged                                                                    |
| 0019      | `expected_incomes`: each plan's latest month kept, `month` dropped, new key                                                                                  | `month` removed from the kept month's rows only                              |
| 0020      | `plan_deletions`, empty                                                                                                                                      | Unchanged                                                                    |
| 0021      | An AccountPlace for each account, by section, name, id; no stars                                                                                             | An AccountPlace added beside each recorded insert and deletion of an Account |
| 0022      | The view tables; four PresetViewPlace rows for each plan                                                                                                     | Unchanged                                                                    |
