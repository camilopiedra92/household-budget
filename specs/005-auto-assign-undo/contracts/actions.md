# Contract: Actions

| Action                           | Change                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `undoAutoAssign`                 | Removed. `undoOperation` with the auto-assign's operation id takes its place                                 |
| `undoOperation`, `redoOperation` | Input is `{ target }`: `newIds` and `at` removed. They reverse an auto-assign or a reset like any other step |
| `applyAutoAssign`, `planReset`   | Same input; their movements no longer record `assignedAfter`                                                 |

Error `autoAssign.changed` is removed; the undo answers `undo.changed`, as for every step. `at` only
dated the reversing movements; the Operation records when an undo was applied.
