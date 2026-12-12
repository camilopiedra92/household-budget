# Data Model: Budget Foundation

This is the ontology for feature 001. Every Object Type below is declared once in
`packages/domain/src/ontology/`, and the storage tables are derived from it (research R5).

Conventions:

- Amounts are `Money`: int64 milliunits, with outflows negative and inflows positive, as in
  YNAB's API.
- Dates are `IsoDate` (`YYYY-MM-DD`), and months are `YearMonth` (`YYYY-MM`).
- Ids are UUIDs. Migrated entities keep YNAB's ids, except a transaction YNAB ids
  `<uuid>_<date>` (entered from a scheduled one), whose id is derived from YNAB's (research R7).

## Object Types (persisted facts)

### Person

| Field       | Type | Rules     |
| ----------- | ---- | --------- |
| id          | uuid |           |
| displayName | text | non-empty |

### Plan

| Field            | Type                                                                                    | Rules                                                                                                                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id               | uuid                                                                                    |                                                                                                                                                                                                                            |
| name             | text                                                                                    | non-empty                                                                                                                                                                                                                  |
| ownerId          | ref Person                                                                              |                                                                                                                                                                                                                            |
| currency         | ISO 4217 code                                                                           | immutable after creation (FR-002)                                                                                                                                                                                          |
| currencyDecimals | 0–3                                                                                     | YNAB's `currency_format.decimal_digits` for migrated plans (2 for the reference COP plans); for new plans the ISO 4217 minor unit unless the owner chooses fewer; amounts must be a multiple of 10^(3−decimals) milliunits |
| timeZone         | IANA zone                                                                               | defines the plan's "today" (FR-014)                                                                                                                                                                                        |
| currencyFormat   | {isoCode, decimalSeparator, groupSeparator, currencySymbol, symbolFirst, displaySymbol} | YNAB's `currency_format` for migrated plans; display and CSV parsing only, never arithmetic                                                                                                                                |
| dateFormat       | text                                                                                    | YNAB's `date_format.format` for migrated plans (e.g. `DD/MM/YYYY`)                                                                                                                                                         |
| flagNames        | map flag colour → name                                                                  | flag names are a plan setting; a transaction carries only its colour (docs/ynab-reference.md YR-28)                                                                                                                        |
| firstMonth       | YearMonth                                                                               | YNAB's `first_month` for migrated plans, the creation month otherwise; start of the figures range (research R8)                                                                                                            |
| lastMonth        | YearMonth                                                                               | the furthest month anyone has assigned in, kept once cleared; YNAB's `last_month` for migrated plans, the first month at creation; the figures run to the month after the later of it and today's month (register YR-36)   |

### PlanMember

| Field    | Type       | Rules                                   |
| -------- | ---------- | --------------------------------------- |
| planId   | ref Plan   | key with personId                       |
| personId | ref Person | the owner is implicit, not a member row |

### Account

| Field            | Type                                          | Rules                                                                                                                                                                                                                                                                                           |
| ---------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id               | uuid                                          |                                                                                                                                                                                                                                                                                                 |
| planId           | ref Plan                                      |                                                                                                                                                                                                                                                                                                 |
| name             | text                                          | unique among open accounts in the plan                                                                                                                                                                                                                                                          |
| type             | enum                                          | budget (credit spending on `creditCard` and `lineOfCredit`, cash spending on the rest): `checking`, `savings`, `cash`, `creditCard`, `lineOfCredit`; tracking: `otherAsset`, `otherLiability`; loan: `mortgage`, `autoLoan`, `studentLoan`, `personalLoan`, `medicalDebt`, `otherDebt` (FR-005) |
| onBudget         | derived from type (a Function, not stored)    | true for budget types                                                                                                                                                                                                                                                                           |
| closed           | bool                                          |                                                                                                                                                                                                                                                                                                 |
| note             | text?                                         |                                                                                                                                                                                                                                                                                                 |
| lastReconciledAt | timestamp?                                    | YNAB's `last_reconciled_at`                                                                                                                                                                                                                                                                     |
| loanDetails      | {interestRate, minimumPayment, escrowAmount}? | loan types only; each a dated series as YNAB keeps it                                                                                                                                                                                                                                           |

### CategoryGroup

| Field     | Type                                                  | Rules                                                                                                                                                                                                    |
| --------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id        | uuid                                                  |                                                                                                                                                                                                          |
| planId    | ref Plan                                              |                                                                                                                                                                                                          |
| name      | text                                                  |                                                                                                                                                                                                          |
| hidden    | bool                                                  |                                                                                                                                                                                                          |
| sortOrder | int                                                   |                                                                                                                                                                                                          |
| kind      | enum `standard` \| `internal` \| `creditCardPayments` | one `internal` group holds the system categories                                                                                                                                                         |
| deleted   | bool                                                  | a deleted group stays as a tombstone, hidden, because its deleted categories still point at it; it is deleted only once every category in it is, and is then answered as missing (review F4, 2026-12-12) |

### Category

| Field     | Type                                                                               | Rules                                                                                                               |
| --------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| id        | uuid                                                                               |                                                                                                                     |
| planId    | ref Plan                                                                           |                                                                                                                     |
| groupId   | ref CategoryGroup                                                                  | same plan                                                                                                           |
| name      | text                                                                               | unique within its group among non-deleted categories (Lab L-18); another group or a deleted category's name is fine |
| hidden    | bool                                                                               |                                                                                                                     |
| sortOrder | int                                                                                |                                                                                                                     |
| kind      | enum `standard` \| `readyToAssignInflow` \| `uncategorized` \| `creditCardPayment` | exactly one `readyToAssignInflow` and one `uncategorized` per plan                                                  |

| linkedAccountId | ref Account? | required iff kind = `creditCardPayment` (one per credit card or line of credit, FR-006), or set when paired to a loan (FR-005) |
| note | text? | |
| deleted | bool | a deleted category stays as a tombstone so money-movement history keeps pointing at it (YR-30); it holds no transactions or assignments, and the engine leaves it out |

Recognising kinds on migration: the public API marks system groups and categories with `internal: true`. Ready to Assign inflow and Uncategorized are the internal categories with those roles. Payment categories sit in the Credit Card Payments group; which account each belongs to is not an explicit API field, and they are linked by group and name, and a deleted payment category whose card YNAB no longer holds is not migrated (register L-11). A split parent has category "Split" in the API and a null `categoryId` here.

### Payee

| Field             | Type         | Rules                                                 |
| ----------------- | ------------ | ----------------------------------------------------- |
| id                | uuid         |                                                       |
| planId            | ref Plan     |                                                       |
| name              | text         |                                                       |
| transferAccountId | ref Account? | set for the transfer payee that stands for an account |
| hidden            | bool         | YNAB's `hidden` (API v1.93)                           |

### Transaction

| Field                 | Type                                                                                                          | Rules                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| id                    | uuid                                                                                                          |                                                       |
| planId                | ref Plan                                                                                                      |                                                       |
| accountId             | ref Account                                                                                                   | same plan                                             |
| date                  | IsoDate                                                                                                       | ≤ plan's today (FR-014)                               |
| amount                | Money                                                                                                         | a whole multiple of the plan's step (FR-002)          |
| payeeId               | ref Payee?                                                                                                    |                                                       |
| categoryId            | ref Category?                                                                                                 | null for splits and for transfers that need none      |
| transferAccountId     | ref Account?                                                                                                  | set for transfers                                     |
| transferTransactionId | ref Transaction?                                                                                              | its pair in the other account (FR-015)                |
| memo                  | text?                                                                                                         |                                                       |
| cleared               | enum `uncleared` \| `cleared` \| `reconciled`                                                                 |                                                       |
| approved              | bool                                                                                                          |                                                       |
| debtTransactionType   | enum? `payment` \| `refund` \| `fee` \| `interest` \| `escrow` \| `balanceAdjustment` \| `credit` \| `charge` | loan accounts only (YNAB API `debt_transaction_type`) |
| flagColor             | enum? `red` \| `orange` \| `yellow` \| `green` \| `blue` \| `purple`                                          |                                                       |

### Subtransaction (a part of a split)

| Field                 | Type             | Rules                                                                                          |
| --------------------- | ---------------- | ---------------------------------------------------------------------------------------------- |
| id                    | uuid             |                                                                                                |
| transactionId         | ref Transaction  | the parent has categoryId null                                                                 |
| amount                | Money            | any sign, zero allowed; a split has ≥ 2 parts that sum to the parent's amount exactly (FR-016) |
| categoryId            | ref Category?    |                                                                                                |
| transferAccountId     | ref Account?     |                                                                                                |
| transferTransactionId | ref Transaction? | the whole transaction in the other account that pairs this part (FR-016)                       |
| payeeId               | ref Payee?       |                                                                                                |
| memo                  | text?            |                                                                                                |

### Assignment

| Field      | Type         | Rules                                                                                                                                                 |
| ---------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| planId     | ref Plan     |                                                                                                                                                       |
| categoryId | ref Category | key with month                                                                                                                                        |
| month      | YearMonth    |                                                                                                                                                       |
| amount     | Money        | YNAB's "Assigned"; a row with amount 0 is removed, not kept; an absent row reads as 0, and the migration treats YNAB `budgeted: 0` as equal to no row |

### MoneyMovement (history of moves)

| Field          | Type                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Rules                                                                                                                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id             | uuid                                                                                                                                                                                                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                                                                                                                                                    |
| planId         | ref Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                                                                                                                    |
| month          | YearMonth                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                                                                                                                                    |
| fromCategoryId | ref Category?                                                                                                                                                                                                                                                                                                                                                                                                                                             | null = Ready to Assign                                                                                                                                                                                                                                                                                                             |
| toCategoryId   | ref Category?                                                                                                                                                                                                                                                                                                                                                                                                                                             | null = Ready to Assign                                                                                                                                                                                                                                                                                                             |
| amount         | Money                                                                                                                                                                                                                                                                                                                                                                                                                                                     | > 0                                                                                                                                                                                                                                                                                                                                |
| movedAt        | timestamp                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                                                                                                                                                                    |
| note           | text?                                                                                                                                                                                                                                                                                                                                                                                                                                                     | YNAB's movement `note`                                                                                                                                                                                                                                                                                                             |
| groupId        | ref MoneyMovementGroup?                                                                                                                                                                                                                                                                                                                                                                                                                                   |                                                                                                                                                                                                                                                                                                                                    |
| performedBy    | text?                                                                                                                                                                                                                                                                                                                                                                                                                                                     | person id, or `ynab:<userId>` for migrated movements                                                                                                                                                                                                                                                                               |
| source         | enum: `manual_assign`, `manual_movement`, `category_deletion`, `migration`, `auto_assign_underfunded`, `auto_assign_goal_target`, `auto_assign_due_date`, `auto_assign_upcoming`, `auto_assign_assigned_last_month`, `auto_assign_spent_last_month`, `auto_assign_paid_last_month`, `auto_assign_average_assigned`, `auto_assign_average_spent`, `auto_assign_average_paid`, `auto_assign_set_to_zero`, `auto_assign_remove_surplus`, `auto_assign_reset` | why the money moved (docs/ynab-reference.md YR-14). In this feature, `assign` writes `manual_assign` and `moveMoney` writes `manual_movement`; the rest arrive only through migration, which keeps YNAB's `source`, or `migration` for migrated movements, because the public API (v1.95.0) does not expose `source` (research R7) |

Every change of assigned money made in this app writes a MoneyMovement row as its history:
`assign` writes one between Ready to Assign and the category (`manual_assign`), and
`moveMoney` changes the two Assignment rows and writes one (`manual_movement`), as YNAB does
(docs/ynab-reference.md YR-14). An `assign` that leaves the amount unchanged writes nothing.
A decrease writes a movement from the category to Ready to Assign. An `assign` issued by a
`migration:ynab:*` actor writes no movement, because YNAB's own movements are recorded with
`recordMoneyMovement`, so history is never duplicated. The history row never enters a figure; this
mirrors YNAB, where moving money changes the Assigned column. The migration sets Assignments
from YNAB's months and records YNAB's movements with `recordMoneyMovement`, which writes only
the history row, so nothing is counted twice.

### MoneyMovementGroup (one user action that moved money in several rows)

| Field       | Type      | Rules                         |
| ----------- | --------- | ----------------------------- |
| id          | uuid      | YNAB's id for migrated groups |
| planId      | ref Plan  |                               |
| month       | YearMonth |                               |
| note        | text?     |                               |
| createdAt   | timestamp |                               |
| performedBy | text?     | as MoneyMovement.performedBy  |

### MonthNote

| Field  | Type      | Rules                                    |
| ------ | --------- | ---------------------------------------- |
| planId | ref Plan  | key with month                           |
| month  | YearMonth |                                          |
| note   | text      | non-empty; an empty note removes the row |

### Operation (audit and idempotency, FR-020 and FR-021)

| Field     | Type      | Rules                                                                                     |
| --------- | --------- | ----------------------------------------------------------------------------------------- |
| id        | uuid      | chosen by the issuer; primary key                                                         |
| planId    | ref Plan? | none for an Action on no plan, such as `createPerson` (research.md R14)                   |
| action    | text      | Action name                                                                               |
| actor     | text      | person id, or `migration:ynab:<personId>` for the member who ran a migration              |
| input     | json      | the validated Action input                                                                |
| changes   | json      | the fact changes applied, with the full prior row of anything updated or deleted (FR-021) |
| appliedAt | timestamp |                                                                                           |

### MigrationSource (one per migrated plan)

| Field           | Type      | Rules                                                |
| --------------- | --------- | ---------------------------------------------------- |
| planId          | ref Plan  |                                                      |
| ynabPlanId      | uuid      |                                                      |
| serverKnowledge | int       | the last `server_knowledge` applied (delta requests) |
| lastRunAt       | timestamp |                                                      |

Written only by the `recordMigrationRun` Action, which comes last in a run's batch, in the
same transaction: a failed or interrupted run leaves `serverKnowledge` unchanged.

## Link Types

Plan → {Account, CategoryGroup, Category, Payee, Transaction, Assignment, MoneyMovement,
MoneyMovementGroup, MonthNote, PlanMember} (cascade on plan deletion) · CategoryGroup → Category · Account ↔ Category
(credit card payment, paired loan) · Transaction → Account, Payee, Category · Transaction ↔
Transaction (transfer pair) · Transaction → Subtransaction · Payee → Account (transfer payee)

## Functions (derived, never stored — constitution II)

| Function                            | Inputs                  | Result                                                                                                          |
| ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `monthFigures(plan facts, today)`   | all facts of a plan     | per month and category: assigned, activity, available, overspending kind and amount; per month: Ready to Assign |
| `accountBalances(plan facts, asOf)` | transactions            | per account: cleared, uncleared and total balance (FR-012)                                                      |
| `fundedCreditSpending`              | category-month and card | the amount moved to a payment category (research R8, H3)                                                        |

## Validation rules (Action preconditions)

- A reference resolves within the same plan (FR-004).
- An amount is a multiple of the plan's step (10^(3−currencyDecimals) milliunits); a split's parts sum exactly to the whole.
- The date is ≤ today in the plan's time zone.
- Transfers:
  - between two budget accounts → no category;
  - between budget and tracking or loan → a category on the budget side.
- A loan's paired category is used only by transfers into that loan.
- Only the owner changes membership.
- `assign` and `moveMoney` are refused for categories of kind `uncategorized` or
  `readyToAssignInflow` (`category.system`); research R8 H1, H5 and H6 rely on them having
  no assignments.

## State transitions

- Transaction.cleared: `uncleared` ↔ `cleared` → `reconciled`. Reconciling (a later feature)
  is the only way into `reconciled`. The migration copies the state YNAB has.
- Account.closed: open ↔ closed. A closed account keeps its history.
