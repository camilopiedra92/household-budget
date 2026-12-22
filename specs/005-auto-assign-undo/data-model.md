# Data Model: Undo an Auto-Assign Like Any Other Step

- **MoneyMovement**: `assignedAfter` removed. Nothing else changes.
- **Operation**: no field changes. Migration 0023 removes the key `assignedAfter` from each `MoneyMovement`
  change in `changes`: from `row` and from `prior` (research R3). `input` is left as it was sent.

Undo and redo change no state of their own: a movement and its group exist, or do not.
