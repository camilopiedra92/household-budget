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

Before any request it prints how many it will make. It adds three comparisons, each reported
as differences per month, category or schedule, with 0 expected:

| Compared                                                                                                                                                    | YNAB source                     | Ours            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | --------------- |
| `goal_target_date`, `goal_months_to_budget`, `goal_under_funded` (the API's figure), `goal_overall_funded`, `goal_overall_left`, `goal_percentage_complete` | `/months/{month}`, per category | `targetFigures` |
| `date_next`                                                                                                                                                 | `/scheduled_transactions`       | `nextDate`      |
| `age_of_money`                                                                                                                                              | `/months/{month}`               | `ageOfMoney`    |

Month responses are cached under `local-data/` with the plan's server knowledge from the
months list's delta request; when it reports no change the cache is reused, so a rerun costs
that one request (research R11). The exit code is non-zero on any difference.

Need this month, expected completion, upcoming figures and averages are not published by the
API; a local-only parity check against the independent analysis's YNAB-derived values covers
them, and its output is never committed.
