# Feature Specification: Undo an Auto-Assign Like Any Other Step

**Feature Branch**: `005-auto-assign-undo`

**Created**: 2026-12-22

**Status**: Draft

**Input**: User description: "Undo an auto-assign the way every other step is undone. Today undoing an auto-assign (and a plan reset, which records the same kind of group) writes a second group of opposite money movements, so Recent Moves shows both; YNAB removes the entries, writes no reversing movement and offers Redo. The general undo and redo take over: movements and group disappear on undo and return on redo, amounts return exactly, still refused when a category it assigned changed since, still possible from any device, the operation log keeps the audit trail. Remove what existed only for the special case. Out of scope: any screen, and auto-assign's own rules."

## Evidence consulted

Constitution VI, before this spec:

- **The Lab plan, web app, 2026-12-22**: L-176 (undo) and L-202 (undo, then redo), in
  [the register](../../docs/ynab-reference.md). An auto-assign of 150.00 to two categories showed as one entry
  in Recent Moves. Undo removed it, with nothing in its place; Redo brought back that one entry and the same
  amounts. L-115 found the same for a manual assignment.
  L-203: an auto-assign that opened a month, once undone, leaves it open.
- **support.ynab.com**: [Undo and Redo](https://support.ynab.com/en_us/how-to-fix-mistakes-with-undo-and-redo-HJzO5CfA9)
  offers both for any action in the plan; it does not say what Recent Moves shows.
- **api.ynab.com**: publishes money movements and their groups, and no undo.
- **The owner's analysis** (`ynab_info`): `05-flujos-y-ux.md` describes undo as reverting the group, and
  `07-lecciones-para-tu-producto.md` asks that applying and undoing a movement leave the state identical.
  Both agree with the Lab.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Take back an auto-assign and leave no trace in Recent Moves (Priority: P1)

A member auto-assigns, sees it was not what they wanted and undoes it. The plan and its Recent Moves are as
they were before, not with a second entry for the correction. Redo brings the same entry back. A Plan Reset,
recorded the same way, behaves the same.

**Why this priority**: it is the whole feature, and the one difference from YNAB left in undo.

**Independent Test**: on a plan with targets, auto-assign, undo and redo, comparing all the plan's facts, the
movements included, after each step.

**Acceptance Scenarios**:

1. **Given** a plan with underfunded categories, **When** a member auto-assigns and undoes it, **Then** every
   assigned amount, Ready to Assign and the list of movements are what they were before, with no reversing
   movement.
2. **Given** that undo, **When** the member redoes it, **Then** the same movements, in the same group, and the
   same amounts are back.
3. **Given** a Plan Reset over several months, **When** it is undone, **Then** every month it touched and the
   list of movements are what they were before; redo resets the plan again.
4. **Given** an auto-assign, **When** a category it assigned has another amount now, **Then** the undo is
   refused as changed since and nothing changes.
5. **Given** an auto-assign that took money out of a category, **When** that category was deleted since,
   **Then** the undo is refused as changed since.
6. **Given** a plan with history recorded before this feature, **When** it is upgraded, **Then** every movement
   it held is still there, and a manual assignment or an auto-assign made before the upgrade can still be undone
   and redone.
7. **Given** an auto-assign undone before the upgrade, whose reversing movements were recorded, **When** that
   undo is redone after it, **Then** the auto-assigned amounts are back and those reversing movements are gone.
8. **Given** a step that opened a month, an auto-assign or a manual assignment, **When** another step has assigned
   in that month and the first is undone, **Then** the month stays open and Ready to Assign still counts what the
   other step assigned.

### Edge Cases

- A category changed since and set back to the amount the auto-assign left: the undo is accepted.
- An auto-assign that came from YNAB with the migration: not undone, as no migrated step is.
- A step that opened a month: its undo leaves the month open, as YNAB does, whatever is in it. So neither a change
  to the plan's settings nor another month opened since refuses the undo, and an opened month does not refuse the undo
  of a change to the settings.
- An undo recorded before the upgrade that closed a month: the upgrade opens it again, so what was assigned there
  counts.
- Another member took the step: refused, as for every step.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Undoing an auto-assign or a Plan Reset MUST leave the plan's facts exactly as before the step,
  but for a month it opened, which stays open, removing its movements and their group and recording no reversing movement.
- **FR-002**: Redoing it MUST restore the same facts, with the same identities, the step had recorded.
- **FR-003**: The undo and the redo MUST be refused, changing nothing, under the same conditions as for any
  other step; a category whose assigned amount changed since is one.
- **FR-004**: The undo MUST stay possible from any device, and the step, its undo and its redo MUST each stay in
  the plan's operation log with who did it and when.
- **FR-005**: There MUST be one way to undo a step: the separate auto-assign undo, its error, the ids a caller
  had to supply for reversing movements, and the amount each movement kept only for that undo, are removed.
- **FR-006**: Upgrading an existing plan MUST keep every movement and keep each step recorded before it
  undoable and redoable, under the conditions of FR-003.

### Key Entities

- **Money movement**: loses the assigned amount it left behind; everything else stays.
- **Operation**: unchanged; the record of a step, from which undo works, and the audit trail.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: After an auto-assign or a Plan Reset and its undo, the plan differs from the one before in 0 facts
  but a month left open;
  after its redo, in 0 facts from the one after the step.
- **SC-002**: Recent Moves holds 0 entries for an undone auto-assign, and the one it had after a redo, as YNAB
  shows.
- **SC-003**: 0 movements are lost, and 0 steps recorded before are refused because of the upgrade itself.
- **SC-004**: Migrated plans still match YNAB's own exports with 0 differences.

## Assumptions

- Recent Moves no longer tells the household that an auto-assign was made and undone, as in YNAB; the operation
  log does.
- Reversing movements recorded by undos before the upgrade stay: they are history, and they net to zero.
- An auto-assign is always recorded as a group, even of one category (YR-60, kept ours); unchanged.
- Out of scope: any screen, and which amounts an auto-assign proposes.
