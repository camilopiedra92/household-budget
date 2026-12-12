# Contract: New Actions

The envelope, result and existing error codes are [feature 001's](../../001-budget-foundation/contracts/actions.md).
Every Action below goes through it, with an operation id, and a refused one stores nothing.

| Action                       | Input                                                                          | Writes                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `setTarget`                  | categoryId and the Target fields ([data-model.md](../data-model.md))           | the category's Target, replacing any                                                                           |
| `removeTarget`               | categoryId                                                                     | deletes the Target and its snoozes                                                                             |
| `snoozeTarget`               | categoryId, snoozed (bool)                                                     | a TargetSnooze for the current month, or removes it                                                            |
| `setExpectedIncome`          | month, amount                                                                  | the ExpectedIncome row; amount 0 removes it                                                                    |
| `createScheduledTransaction` | id, the ScheduledTransaction fields, parts?                                    | the schedule and its parts                                                                                     |
| `updateScheduledTransaction` | id, changed fields, parts?                                                     | the schedule; changes only future occurrences                                                                  |
| `deleteScheduledTransaction` | id                                                                             | the schedule and its parts; entered transactions stay                                                          |
| `enterScheduledOccurrence`   | scheduledTransactionId, occurrenceDate, transactionId (+ part ids), now (bool) | one transaction (split when the schedule is) as R6 states; advances `dateNext`, or deletes a `never` schedule  |
| `applyAutoAssign`            | month, option, scope (`all` \| category ids \| group id), groupId              | the proposal's Assignment changes, one MoneyMovementGroup and its MoneyMovements with the option's source (R7) |
| `reconcileAccount`           | accountId, bankBalance, adjustmentTransactionId                                | an adjustment when the cleared balance differs, then cleared → reconciled (R10)                                |
| `updateLoanBalance`          | accountId, balance, adjustmentTransactionId                                    | the adjustment against the working balance, then every transaction reconciled (R10)                            |
| `setLoanTerms`               | accountId, effective date, rate?, minimumPayment?, escrow?                     | the dated entries of `Account.loanDetails`                                                                     |

`recordTransaction` (feature 001) on a loan account gains one effect: the month's first
payment also writes the interest and escrow transactions (R9), with ids derived from the
input's transaction id, so a replay writes nothing new.

The migration uses the same Actions with the `migration:ynab:*` actor, which may write a
TargetSnooze for any month and a schedule whose `dateNext` YNAB already holds.

## New refusal codes

| Code                     | When                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `target.invalid`         | an amount ≤ 0; a weekly or monthly target with a date; a yearly one without; a cadence or day out of range (FR-012) |
| `target.category`        | a spending target on a card payment or loan category; any target on Ready to Assign or Uncategorized (FR-012)       |
| `target.snooze`          | snoozing outside the current month, a card target, or a category whose target is not valid that month (FR-010)      |
| `schedule.date`          | a date outside the range YNAB's web app accepts (FR-007, L-86)                                                      |
| `schedule.stale`         | the occurrence date is not the schedule's `dateNext` (R6)                                                           |
| `schedule.closedAccount` | a schedule on, or an occurrence into, a closed account (R6)                                                         |
| `autoAssign.empty`       | the proposal changes nothing                                                                                        |
| `reconcile.account`      | `updateLoanBalance` on a non-loan account, or `reconcileAccount` on a loan                                          |

Existing codes keep their meaning: `ref.missing`, `id.taken`, `amount.precision`,
`amount.unsafe`, `split.sum`, `split.parts`, `transfer.category`, `category.system`.
