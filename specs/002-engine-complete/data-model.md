# Data Model: Engine Complete

This extends [feature 001's data model](../001-budget-foundation/data-model.md). Each type is
declared once in `packages/domain/src/ontology/objects.ts`; tables and validation derive from
it (constitution III). Money is safe-integer milliunits (decision 0001).

## Object Types (new persisted facts)

### Target

At most one per category: its current definition (research R2).

| Field            | Type                                                                                                      | Rules                                                                                                                                                                                                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| categoryId       | ref Category                                                                                              | key; not Ready to Assign, Uncategorized or a loan's paired category for a spending kind (FR-012)                                                                                                                                                                                                            |
| planId           | ref Plan                                                                                                  |                                                                                                                                                                                                                                                                                                             |
| kind             | enum `neededForSpending` \| `targetBalance` \| `targetBalanceByDate` \| `monthlySavings` \| `debtPayment` | YNAB's `goal_type` NEED, TB, TBD, MF, DEBT                                                                                                                                                                                                                                                                  |
| amount           | Money                                                                                                     | > 0 (FR-012) and a whole multiple of the plan's step, except a card's pay-off target, whose amount is kept as YNAB gives it and unused: its target is the card's debt (research R3)                                                                                                                         |
| cadence          | int 0..14?                                                                                                | none for the balance and pay-off kinds; otherwise YNAB's `goal_cadence` (API contract): 0 none, 1 monthly, 2 weekly, 13 yearly, each repeating every cadence × frequency; 3..12 every 2..11 months and 14 every 2 years, frequency ignored. which combinations carry a date is research R2's table (FR-012) |
| cadenceFrequency | int?                                                                                                      | multiplier for cadence 0, 1, 2 and 13; ignored otherwise                                                                                                                                                                                                                                                    |
| day              | int?                                                                                                      | weekday 0..6 for weekly; day of month 1..31 for monthly, null meaning the month's last day                                                                                                                                                                                                                  |
| dueDate          | IsoDate?                                                                                                  | YNAB's `goal_target_date`; a card pay-off target's chosen month is stored as the date YNAB gives for it                                                                                                                                                                                                     |
| wholeAmount      | bool                                                                                                      | YNAB's `goal_needs_whole_amount`: true = "set aside another", false = "refill up to" or "fill up to" (R2)                                                                                                                                                                                                   |
| createdOn        | IsoDate                                                                                                   | YNAB's `goal_creation_month`, a date (Lab L-91): the viewed month's first day, or today for a weekly target set in the current month (R2); no figure before its month (FR-009)                                                                                                                              |

A credit card payment category's target is `monthlySavings` (pay a specific amount monthly) or
`targetBalanceByDate` (pay off the balance by a month); the engine recognises it as a card
target by its category, not by a field of its own. Research R2 maps every YNAB choice to these
fields.

### TargetSnooze

| Field      | Type         | Rules                                                                                                           |
| ---------- | ------------ | --------------------------------------------------------------------------------------------------------------- |
| planId     | ref Plan     |                                                                                                                 |
| categoryId | ref Category | key with month; the category has a target valid that month; not a card (FR-010)                                 |
| month      | YearMonth    | the plan's current month when written by a person; through the migration, the month of YNAB's `goal_snoozed_at` |
| snoozedAt  | timestamp    | YNAB's `goal_snoozed_at`                                                                                        |

### ExpectedIncome

| Field  | Type      | Rules                                          |
| ------ | --------- | ---------------------------------------------- |
| planId | ref Plan  | key with month                                 |
| month  | YearMonth |                                                |
| amount | Money     | ≥ 0; never enters Ready to Assign (FR-011, R4) |

### ScheduledTransaction

| Field             | Type                                                                                                                                                                                                            | Rules                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| id                | uuid                                                                                                                                                                                                            | YNAB's id when migrated                                                                                          |
| planId            | ref Plan                                                                                                                                                                                                        |                                                                                                                  |
| accountId         | ref Account                                                                                                                                                                                                     | open account (R6)                                                                                                |
| frequency         | enum `never` \| `daily` \| `weekly` \| `everyOtherWeek` \| `twiceAMonth` \| `every4Weeks` \| `monthly` \| `everyOtherMonth` \| `every3Months` \| `every4Months` \| `twiceAYear` \| `yearly` \| `everyOtherYear` | YNAB's 13 frequencies                                                                                            |
| dateFirst         | IsoDate                                                                                                                                                                                                         | the anchor: its day drives the monthly family's dates; the yearly family steps from the previous date (R5, L-80) |
| dateNext          | IsoDate                                                                                                                                                                                                         | the next occurrence not yet entered; within the range YNAB's web app accepts (L-86)                              |
| amount            | Money                                                                                                                                                                                                           | a whole multiple of the plan's step                                                                              |
| payeeId           | ref Payee?                                                                                                                                                                                                      |                                                                                                                  |
| categoryId        | ref Category?                                                                                                                                                                                                   | null for splits and for transfers that need none, as Transaction                                                 |
| transferAccountId | ref Account?                                                                                                                                                                                                    | as Transaction                                                                                                   |
| memo              | text?                                                                                                                                                                                                           |                                                                                                                  |
| flagColor         | enum?                                                                                                                                                                                                           | as Transaction                                                                                                   |

### ScheduledSubtransaction

| Field                  | Type                     | Rules                                                           |
| ---------------------- | ------------------------ | --------------------------------------------------------------- |
| id                     | uuid                     |                                                                 |
| scheduledTransactionId | ref ScheduledTransaction | the parent has categoryId null; ≥ 2 parts summing to its amount |
| amount                 | Money                    |                                                                 |
| categoryId             | ref Category?            |                                                                 |
| transferAccountId      | ref Account?             |                                                                 |
| payeeId                | ref Payee?               |                                                                 |
| memo                   | text?                    |                                                                 |

## Changed facts

- **Account.loanDetails** (feature 001): unchanged in shape. Rates are the percentage × 1000,
  and payments and escrow are milliunits, each keyed by the ISO date of the first day of the
  month it applies from; a change made in a month replaces that month's entry (R9; probe and
  Lab L-84, L-89, 2026-12-12). New Action `setLoanTerms`, a person's only way to change them,
  for the current month as YNAB's editor does; `createAccount` takes a person's terms keyed to
  the current month only (L-84); `updateAccount` carries the whole series for the migration
  alone.
- **Transaction**: no new field. An entered occurrence is an ordinary transaction (R6). An
  interest or escrow entry is one with `debtTransactionType` `interest` or `escrow` (R9). A
  reconciliation adjustment is one with the adjustment payee, `cleared = reconciled` (R10);
  on a loan it carries `debtTransactionType` `balanceAdjustment` (Lab L-89).
- **Payee.kind** (new, `standard`, `startingBalance` or `reconciliationAdjustment`): the role
  of one of YNAB's own payees, which its client finds by an internal name; one of each per plan.
  A reconciliation amends a lone zero starting balance and writes its adjustment with the
  reconciliation payee (R10). Only a migration carries a role other than standard, found by
  YNAB's English names since the API marks none; migration 0011 backfills stored plans the
  same way. A role stays with the payee that holds it: a person can neither give nor take one,
  and a re-run never moves it.
- **MoneyMovement.assignedAfter** (new, optional Money): the category's assigned amount for
  the month once the auto-assign or undo that wrote the movement applied; none on any other
  movement, migrated ones included. It is what the action did, recorded with it, not a figure
  the engine derives: `undoAutoAssign` refuses (`autoAssign.changed`) when a category no longer
  holds it (research R7, review F3 to F5).

## Link Types (new)

- Target → Category (1 : 0..1); TargetSnooze → Category; ScheduledTransaction → Account,
  Payee, Category, transfer Account; ScheduledSubtransaction → ScheduledTransaction.

## Functions (derived, never stored — constitution II)

Listed with their inputs and outputs in [contracts/functions.md](contracts/functions.md):
`targetFigures`, `costToBeMe`, `occurrences`, `nextDate`, `upcoming`, `dueOccurrences`,
`autoAssignProposal`, `categoryAverages`, `ageOfMoney`, `loanInterest`, `loanPayoff`,
`paymentForPayoffDate`, `reconciliationAdjustment`, `readyToAssignBreakdown`,
`availableBreakdown`.

## State transitions

- **ScheduledTransaction**: active → (each entry advances `dateNext` by one period) → ended
  when a `never` schedule is entered or the schedule is deleted. Editing changes only
  `dateNext` and later. An edit of the date or the frequency makes the next date the anchor
  (`dateFirst = dateNext`); any other edit keeps the anchor (Lab L-98, 2026-12-14).
- **Transaction.cleared**: uncleared ⇄ cleared by edits (feature 001); cleared → reconciled by
  `reconcileAccount`; uncleared → reconciled only by `updateLoanBalance` on a loan; reconciled
  never returns through these Actions (FR-022).
- **TargetSnooze**: exists for one month; the next month asks again with no write (FR-010).
