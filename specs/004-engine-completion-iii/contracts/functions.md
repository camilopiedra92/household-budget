# Contract: New and Changed Functions

Pure, in `packages/domain/src/engine`. Each cites its article or register row.

| Function                                       | Gives                                                                                                            | Rule          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------- |
| `presetViews(facts, today, month)`             | For each of overspent, underfunded, overfunded, moneyAvailable and snoozed, the category ids in the plan's order | R7, YR-94     |
| `savedViewCategories(state, viewId)`           | The view's category ids in the plan's order, hidden ones and those of hidden groups left out                     | FR-018, YR-94 |
| `viewOrder(state)`                             | Overspent, then saved and preset views by `sortOrder`, ties by preset name or id                                 | FR-018        |
| `accountSections(facts)`                       | The starred accounts, then each section's open accounts in order, then the closed ones by name                   | R6, YR-93     |
| `distributeSplit(total, parts, step)`          | The parts' new amounts, adding up exactly to the total; an empty list stays empty                                | R10, YR-96    |
| `cardInterestCharges(facts, accountId, month)` | The month's interest charges as a positive amount; zero for a card with none                                     | R11, YR-97    |
| `costToBeMe` (changed)                         | `expectedIncome` is the plan's one figure                                                                        | R1, YR-87     |

`packages/store`: `findPlanState`, `readPlanState` and `loadPlanFacts` throw `PlanDeleted` for a deleted plan; the
Action loader does not (R8). `migrate` and `reconcile` report it and exit 1.
