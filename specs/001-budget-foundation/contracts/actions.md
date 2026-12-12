# Contract: Actions

Actions are the only write path (constitution III). Every caller sends the same envelope:
later screens, sync, the public API, and in this feature the migration.

## Envelope

| Field       | Type   | Meaning                                                                              |
| ----------- | ------ | ------------------------------------------------------------------------------------ |
| operationId | uuid   | chosen by the issuer; a repeat returns the first result and applies nothing (FR-020) |
| planId      | uuid   | the plan the Action targets                                                          |
| actor       | text   | person id, or `migration:ynab:<personId>` for the member who ran a migration         |
| action      | name   | one of the Actions below                                                             |
| input       | object | validated against that Action's schema                                               |

## Result

- `{ ok: true, operationId, changes }`
- `{ ok: false, operationId, error: { code, message, details? } }`

A refused Action stores nothing (FR-019). The error codes are stable strings. Messages are
English text for logs; screens localise them by `code`.

| Code                          | When                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `amount.precision`            | the amount is not a multiple of the plan's step                                                                                                    |
| `amount.unsafe`               | the amount is outside ±(2^53−1) milliunits                                                                                                         |
| `split.parts`                 | a split has fewer than two parts                                                                                                                   |
| `category.system`             | `assign` or `moveMoney` targets the Uncategorized or Ready to Assign inflow category, or a system or payment category or group is deleted directly |
| `name.taken`                  | an open account in the plan already has that name (data-model Account.name)                                                                        |
| `delete.reassignmentRequired` | a category with transactions is deleted without a replacement                                                                                      |
| `delete.referenced`           | a deletion would leave another fact pointing at the deleted entity                                                                                 |
| `split.sum`                   | the parts do not add up to the transaction amount                                                                                                  |
| `date.future`                 | the date is after the plan's today                                                                                                                 |
| `ref.crossPlan`               | a referenced entity belongs to another plan                                                                                                        |
| `ref.missing`                 | a referenced entity does not exist                                                                                                                 |
| `transfer.category`           | a category is set on a budget↔budget transfer, or missing on a budget↔tracking/loan transfer; checked per split part                               |
| `loan.pairedCategory`         | a paired loan category is used for anything but that loan                                                                                          |
| `membership.notOwner`         | someone other than the owner changes membership                                                                                                    |

## Actions in this feature

| Action                                                                     | Input (summary)                                                               | Effect                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createPlan`                                                               | name, currency, currencyDecimals, timeZone, firstMonth                        | Plan, plus the internal group with the `readyToAssignInflow` and `uncategorized` categories                                                                                                                                                                                                                                               |
| `addMember` / `removeMember`                                               | personId                                                                      | PlanMember                                                                                                                                                                                                                                                                                                                                |
| `createAccount`                                                            | id, name, type, loanDetails?                                                  | Account, its transfer payee, and a payment category for a credit card or line of credit                                                                                                                                                                                                                                                   |
| `updateAccount`                                                            | id, name?, closed?, note?, loanDetails?                                       | Account                                                                                                                                                                                                                                                                                                                                   |
| `createCategoryGroup` / `updateCategoryGroup`                              | id, name, hidden, sortOrder                                                   | CategoryGroup                                                                                                                                                                                                                                                                                                                             |
| `createCategory` / `updateCategory`                                        | id, groupId, name, hidden, sortOrder, note?                                   | Category                                                                                                                                                                                                                                                                                                                                  |
| `upsertPayee`                                                              | id, name, hidden                                                              | Payee                                                                                                                                                                                                                                                                                                                                     |
| `updatePlanSettings`                                                       | currencyFormat?, dateFormat?, flagNames?                                      | Plan (display settings and flag names only; `currency` and `currencyDecimals` never change, FR-002)                                                                                                                                                                                                                                       |
| `setMonthNote`                                                             | month, note                                                                   | MonthNote (an empty note removes it)                                                                                                                                                                                                                                                                                                      |
| `recordTransaction`                                                        | transaction fields, subtransactions?                                          | Transaction (and its transfer pair)                                                                                                                                                                                                                                                                                                       |
| `updateTransaction`                                                        | id plus changed fields                                                        | Transaction (pair kept in step)                                                                                                                                                                                                                                                                                                           |
| `deleteTransaction`                                                        | id                                                                            | removes the transaction and its pair                                                                                                                                                                                                                                                                                                      |
| `assign`                                                                   | categoryId, month, amount                                                     | Assignment set to the amount, plus a MoneyMovement for the difference (`manual_assign`); none when unchanged or when the actor is `migration:ynab:*`                                                                                                                                                                                      |
| `moveMoney`                                                                | month, from?, to?, amount                                                     | two Assignment changes plus a MoneyMovement (`manual_movement`)                                                                                                                                                                                                                                                                           |
| `recordMoneyMovementGroup`                                                 | id, month, note?, createdAt, performedBy?                                     | MoneyMovementGroup (migration)                                                                                                                                                                                                                                                                                                            |
| `recordMoneyMovement`                                                      | id, month, from?, to?, amount, movedAt, source, note?, groupId?, performedBy? | the MoneyMovement history row only (migration)                                                                                                                                                                                                                                                                                            |
| `deleteCategory` / `deleteCategoryGroup` / `deletePayee` / `deleteAccount` | id                                                                            | removes the entity; `deleteAccount` also removes its own transfer payee and, for a credit card or line of credit, its payment category, removing that category's MoneyMovement rows as `deleteCategory` does. Refused with `delete.referenced` only while another fact (a transaction, a split part, an assignment) refers to any of them |
| `recordMigrationRun`                                                       | ynabPlanId, serverKnowledge                                                   | MigrationSource; last Action of a migration batch                                                                                                                                                                                                                                                                                         |

`actor` is set by the server from the authenticated caller, never taken from the client; only the migration CLI issues `migration:ynab:*`.

The migration issues these same Actions. Its batch is applied in one transaction (FR-024).
Within a batch, updates come before deletions, so references are moved before the deleted
entity goes. Deletions then run in this order: transactions, categories, category groups,
payees, accounts. `deleteCategory` also removes the MoneyMovement rows that name it, and
their prior state goes into the Operation's `changes`. Whether YNAB keeps a deleted
category's assignments is pending the first real run. Until research R7 records it, a
remaining assignment refuses the run with `delete.referenced`. Applying an Action or a batch locks the plan's row, and any other write to that
plan waits (FR-021a).

Every applied Action writes one Operation row, with its input and the fact changes it made,
including the prior state of updated and deleted rows (FR-021).
