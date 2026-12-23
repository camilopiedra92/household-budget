# 0010. Undo and redo read the stored operation log

- Status: accepted, 2026-12-20. Feature 003,
  [research R10](../../specs/003-engine-completion-ii/research.md#r10-undo-and-redo), register
  YR-85 (kept ours). Amended 2026-12-22 by feature 005,
  [research R1](../../specs/005-auto-assign-undo/research.md#r1-the-general-undo-takes-over):
  no Action declares its own inverse.

## Context

YNAB's web app undoes and redoes any step a member took in the plan or the registers, from a
stack it keeps in memory (its `ChangeSetManager`): it is lost on reload and knows nothing of what
another device changed since. This app works offline on several devices and syncs (constitution
V), so an undo may meet rows another device changed after the step.

## Options

1. `undoOperation` and `redoOperation` as Actions that read the Operations the store already
   records with each row's prior state, check every touched row still equals what the step
   left, and write the inverse as a new Operation naming what it undoes.
2. An in-memory command stack in the app, as YNAB has: lost on reload, blind to other devices.
3. Undo only Actions that declare an inverse: leaves most steps without undo, against [UNDO].

## Outcome

Option 1, for every step. Auto-assign's undo had an inverse of its own, which recorded opposite
movements; the Lab showed YNAB removes them (L-176, L-202), so it is gone (YR-60). A step whose
rows changed since is refused (`undo.changed`); membership, a Fresh Start and what a migration
wrote are not undone (`undo.unsupported`).

## Consequences

- The app's undo button calls these Actions; it keeps no stack of its own, and sync replays an
  undo like any other Operation.
- The store keeps each Operation's prior rows and its per-plan sequence, which undo depends on.
- A month a step opened stays open when it is undone, as in YNAB (L-203): `Plan.lastMonth` only moves forward, and
  undo neither takes it back nor compares it (005, research R6).
- A field removed from an Object Type is also removed from the rows the log holds, in the same
  migration (0023 does so): undo compares whole rows, and would refuse every step that has it.
- A refusal is the price of offline use: YNAB would overwrite the other device's change.
