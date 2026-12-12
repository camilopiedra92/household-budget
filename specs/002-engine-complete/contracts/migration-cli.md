# Contract: What the Migration CLI Adds

The commands are [feature 001's](../../001-budget-foundation/contracts/migration-cli.md);
their arguments do not change.

## `migrate`

Also reads, through the same delta requests, and applies as Actions (research R11):

- the categories' `goal_*` fields, giving each Target and its TargetSnooze;
- `/scheduled_transactions`, giving each ScheduledTransaction and its parts;
- loan terms (already carried).

A second run with no change in YNAB applies nothing (SC-004).

## `reconcile`

Before any request it prints how many it will make. It adds three comparisons, each reported
as differences per month, category or schedule, with 0 expected:

| Compared                                                                                                             | YNAB source                     | Ours            |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------- |
| `goal_months_to_budget`, `goal_under_funded`, `goal_overall_funded`, `goal_overall_left`, `goal_percentage_complete` | `/months/{month}`, per category | `targetFigures` |
| `date_next`                                                                                                          | `/scheduled_transactions`       | `nextDate`      |
| `age_of_money`                                                                                                       | `/months/{month}`               | `ageOfMoney`    |

Month responses are cached under `local-data/` by plan, month and server knowledge, so a
rerun with no change in YNAB costs one request. The exit code is non-zero on any difference.
