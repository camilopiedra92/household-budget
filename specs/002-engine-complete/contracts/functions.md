# Contract: New Engine Functions

Pure functions in `packages/domain/src/engine`, exported from the package's index. Every one
takes the plan's facts and the plan's today, or the month figures `monthFigures` computes
from them; none reads a clock. They are what the screens of
features 003 to 006 will call, and what the reconciliation compares with YNAB.

| Function                                                                                   | Returns                                                                                                                                                               | Rule                |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `targetFigures(facts, today, month)`                                                       | per category with a target: needThisMonth, underfunded (API's and the apps'), overallFunded, overallLeft, percentageComplete, monthsLeft, expectedCompletion, snoozed | R3, FR-009          |
| `costToBeMe(facts, today)`                                                                 | this calendar month's total of targets, next month's when higher, expected income                                                                                     | R4, FR-011          |
| `nextDate(schedule, after)`                                                                | the first occurrence after a date, or none                                                                                                                            | R5, FR-004          |
| `occurrences(schedule, from, to)`                                                          | every occurrence in a range                                                                                                                                           | R5                  |
| `upcoming(facts, today, month)`                                                            | per category: amount, count and first date of occurrences after today in the month                                                                                    | R5, FR-005          |
| `dueOccurrences(facts, today)`                                                             | occurrences on or before today to enter, oldest first                                                                                                                 | R6, FR-006          |
| `autoAssignProposal(facts, today, month, option, scope)`                                   | assignment changes, in YNAB's order, and what stays underfunded                                                                                                       | R7, FR-013, FR-014  |
| `categoryAverages(figures, month, step)`                                                   | per category: assigned, spent and paid last month, and their averages                                                                                                 | R8, FR-016          |
| `ageOfMoney(facts, today)`                                                                 | per month: days, or none                                                                                                                                              | FR-017              |
| `loanInterest(facts, accountId, month)`; `unwrittenLoanEstimates(facts, accountId, today)` | the month's estimated interest and escrow (none without a payment); every month's estimate not yet written, in order                                                  | R9, FR-019          |
| `loanPayoff({ balance, interestRate, escrow, payment, extra?, firstMonth })`               | payments, payoff month and interest; or never (constant, infinite); interest saved is two projections' difference                                                     | R9, FR-020          |
| `paymentForPayoffDate({ balance, interestRate, escrow, firstMonth, payoffMonth, step })`   | the payment that pays off by the date                                                                                                                                 | R9, FR-020          |
| `reconciliationAdjustment(facts, account, bankBalance, today)`                             | the adjustment amount, its category and the lone zero starting balance it amends, or none                                                                             | R10, FR-021, FR-022 |
| `readyToAssignBreakdown(figures, month)`                                                   | the lines that add to and subtract from Ready to Assign, a zero line marked as not applying; they add up to Ready to Assign                                           | R13, FR-001         |
| `availableBreakdown(figures, month, category)`                                             | cash left over, assigned, cash spending, credit spending (or funded spending and payments made on a card payment category); they add up to available                  | R13, FR-002         |

An option of `autoAssignProposal` is one of: `underfunded`, `assignedLastMonth`,
`spentLastMonth`, `averageAssigned`, `averageSpent`, `reduceOverfunding`, `resetAvailable`,
`resetAssigned`, and for a card payment category `paidLastMonth` and `averagePaid`.
