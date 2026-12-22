# Research: Undo an Auto-Assign Like Any Other Step

## R1. The general undo takes over

**Decision**: remove the branch of `reverse` that sends an auto-assign to `undoAutoAssign`, and the Action
itself. The inverse of the recorded changes, already used for every other step, deletes the movements and their
group and puts each assignment back. `planReset` records the same kind of operation and follows.

**Evidence** (constitution VI): the Lab, L-176 and L-202 (undo removes the one entry, redo brings it back),
as L-115 found for a manual assignment; [Undo and Redo](https://support.ynab.com/en_us/how-to-fix-mistakes-with-undo-and-redo-HJzO5CfA9),
silent on Recent Moves; api.ynab.com, which has no undo; YNAB's client, where an auto-assign is one change set
(`qK`, `wrapper.pretty.js:188845-188870`) on the `ChangeSetManager` stack every other step uses; `ynab_info`
(`05-flujos-y-ux.md`, `07-lecciones-para-tu-producto.md`), which agrees.

**Alternatives**:

- Keep reversing movements and hide the pairs in the screen: the stored history would still differ from
  YNAB's, and every reader of movements would need the same filter.
- Mark the movements as undone: a state for each reader to respect, to say what the operation log already says.

## R2. When the undo is refused

**Decision**: the general checks only. They cover what `undoAutoAssign` checked: an assignment changed since is a
row no longer as the step left it, one changed and set back is equal again, and money put back in a deleted
category fails the reference check. A migrated auto-assign is refused as every migrated step is
(`undo.unsupported`), before `input.invalid`.

**What changes**: a step that opened a later month also touched the plan's row, so an undo is refused
if the plan's settings changed or a further month was opened since, as a manual assignment's already is.
`undoAutoAssign` left that month open instead. One rule for both is worth more than the exception; loosening it
belongs to the general undo, for every step.

## R3. Dropping `assignedAfter`

**Decision**: remove the field from the ontology, and in one migration (0023) drop the column and remove the key
from every money movement the operation log holds, in an inserted or updated row and in a prior one.

**Why the log too**: undo compares each row a step left with the row now, field by field. Every movement
recorded before has the key, manual assignments included (as null), and no row read back would: each of those
undos would be refused as changed. The migration edits the record's shape, not what it says: which
category, how much, when and who stay. 0017 set the precedent for the Payee.

**Alternatives**:

- Keep the column unused: stored data that means nothing, against the request.
- Ignore unknown keys when comparing: a compatibility rule in the pure engine for ever, and it would hide a
  real difference in a row.
- Parse inserted rows through the type's schema when loading, as priors are: works while the schema drops
  unknown keys, silently, and leaves the stored log in two shapes.

## R4. Undos recorded before

**Decision**: nothing special. An old undo's operation inserted reversing movements and changed assignments;
redoing it takes those changes back like any others, so its movements go and the auto-assigned amounts return.
Undos not redone keep their reversing movements: they are history and net to zero.

**Alternative**: delete those pairs in the migration. It would rewrite what the household saw and break the
operations that name them.

## R5. Numbering and decisions

This feature takes 005, so the app and every later feature move up one: 0011's table is amended. Decision 0010
said an Action may declare its own inverse; none does now, and it is amended to say undo has one way.
