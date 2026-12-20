# Contract: What the Migration CLI Adds

The commands are [feature 001's](../../001-budget-foundation/contracts/migration-cli.md);
their arguments do not change.

## `migrate`

Also reads, through the same delta requests, and applies as Actions (research R11):

- the categories' `goal_*` fields, giving each Target, and each month's categories'
  `goal_snoozed_at`, giving each TargetSnooze;
- the plan read's `scheduled_transactions` and `scheduled_subtransactions`, giving each
  ScheduledTransaction and its parts (no extra request);
- loan terms (already carried).

A second run with no change in YNAB applies nothing (SC-002).

## `reconcile`

It adds these comparisons, each reported as differences per month, category, account or
schedule, with 0 expected, all from the plan read it already makes (research R11):

| Compared                                                                                                                                | YNAB source (plan read)                                   | Ours                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------- |
| `goal_target_date` (sent as `goal_target_month`)                                                                                        | `months[].categories[]`                                   | the stored due date                                                  |
| `goal_months_to_budget`, `goal_under_funded` (the API's figure), `goal_overall_funded`, `goal_overall_left`, `goal_percentage_complete` | `months[].categories[]`                                   | `targetFigures`                                                      |
| `age_of_money`                                                                                                                          | `months[]`                                                | `ageOfMoney`                                                         |
| `balance`, `cleared_balance`                                                                                                            | `accounts[]`                                              | `accountBalances`, a loan's unwritten estimates added to its balance |
| `date_next`                                                                                                                             | `scheduled_transactions[]`                                | `nextDate` walked from `date_first`                                  |
| every other schedule and part field                                                                                                     | `scheduled_transactions[]`, `scheduled_subtransactions[]` | the stored schedule and part                                         |

It makes no request beyond feature 001's. The exit code is non-zero on any difference.

Need this month, expected completion, upcoming figures and averages are not published by the
API; a local-only parity check against the independent analysis's YNAB-derived values covers
them, and its output is never committed.
