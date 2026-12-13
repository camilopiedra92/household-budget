# Contract: New Actions

The envelope, result and existing error codes are [feature 001's](../../001-budget-foundation/contracts/actions.md).
Every Action below goes through it, with an operation id, and a refused one stores nothing.

| Action                       | Input                                                                                                  | Writes                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setTarget`                  | categoryId and the Target fields ([data-model.md](../data-model.md))                                   | the category's Target, replacing any                                                                                                                                                                 |
| `removeTarget`               | categoryId                                                                                             | deletes the Target and its snoozes                                                                                                                                                                   |
| `snoozeTarget`               | categoryId, month, snoozed (bool), snoozedAt (when snoozed)                                            | a TargetSnooze for the month, or removes it; nothing when there is nothing to change                                                                                                                 |
| `setExpectedIncome`          | month, amount                                                                                          | the ExpectedIncome row; amount 0 removes it                                                                                                                                                          |
| `createScheduledTransaction` | id, the ScheduledTransaction fields, parts?                                                            | the schedule and its parts                                                                                                                                                                           |
| `updateScheduledTransaction` | id, changed fields, parts?                                                                             | the schedule; changes only future occurrences                                                                                                                                                        |
| `deleteScheduledTransaction` | id                                                                                                     | the schedule and its parts; entered transactions stay                                                                                                                                                |
| `enterScheduledOccurrence`   | scheduledTransactionId, occurrenceDate (must equal `dateNext`), transactionId (+ part ids), now (bool) | the occurrence as research R6 states (dated `occurrenceDate`, or today and approved when `now`), or a skip when more than 12 months overdue; then advances `dateNext`, or deletes a `never` schedule |
| `applyAutoAssign`            | month, option, scope (`all` \| category ids \| group id), groupId                                      | the proposal's Assignment changes, one MoneyMovementGroup and its MoneyMovements with the option's source (R7)                                                                                       |
| `undoAutoAssign`             | groupId (an applied auto-assign), newGroupId                                                           | the opposite movements and Assignment changes as one new MoneyMovementGroup                                                                                                                          |
| `reconcileAccount`           | accountId, bankBalance, adjustmentTransactionId                                                        | an adjustment when the cleared balance differs, then cleared → reconciled (R10)                                                                                                                      |
| `updateLoanBalance`          | accountId, balance, adjustmentTransactionId                                                            | unwritten interest and escrow estimates as entries (R9), the adjustment against the working balance, then every transaction reconciled (R10)                                                         |
| `setLoanTerms`               | accountId, effective month, rate?, minimumPayment?, escrow?                                            | the dated entries of `Account.loanDetails`                                                                                                                                                           |

`recordTransaction` (feature 001) is unchanged: a payment on a loan writes nothing beside it
(R9). `updateLoanBalance` first writes each month's unwritten interest and escrow estimate as a
reconciled entry with no payee and no category, dated the later of the month's first day and the
starting balance's date, with ids derived from `adjustmentTransactionId`, the month and the
kind (interest or escrow), so a replay writes nothing new; the
migration carries YNAB's own entries as facts.

The migration uses the same Actions with the `migration:ynab:*` actor, which may write a
TargetSnooze for any month and a schedule whose `dateNext` YNAB already holds.

## New refusal codes

| Code                     | When                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target.invalid`         | a field combination YNAB's editor cannot create (research R2): amount ≤ 0 except a card's pay-off target, weekly with a date, a balance target with a cadence, a debt target with a date, a cadence or day out of range; a yearly target without a date from a person |
| `target.category`        | a spending target on a card payment or loan category, any but a card's two targets on its payment category, a debt target on a category that pays no loan; any target on Ready to Assign or Uncategorized (FR-012)                                                    |
| `target.snooze`          | snoozing outside the current month, a card target, or a category whose target is not valid that month (FR-010)                                                                                                                                                        |
| `schedule.date`          | a person's schedule whose next date is outside the range YNAB's web app accepts (FR-007, L-86); the migration keeps YNAB's dates                                                                                                                                      |
| `schedule.stale`         | the occurrence date is not the schedule's `dateNext` (R6)                                                                                                                                                                                                             |
| `schedule.closedAccount` | a schedule on, or an occurrence into, a closed account (R6)                                                                                                                                                                                                           |
| `autoAssign.empty`       | the proposal changes nothing                                                                                                                                                                                                                                          |
| `autoAssign.changed`     | an undo whose categories' assignments changed after the auto-assign it would reverse                                                                                                                                                                                  |
| `reconcile.account`      | `updateLoanBalance` on a non-loan account, or `reconcileAccount` on a loan                                                                                                                                                                                            |

Existing codes keep their meaning: `ref.missing`, `id.taken`, `amount.precision`,
`amount.unsafe`, `split.sum`, `split.parts`, `transfer.category`, `category.system`.
