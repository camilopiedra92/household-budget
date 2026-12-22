# Research: Engine Completion III

Evidence is cited by register row (`docs/ynab-reference.md`, YR-87 to YR-97) and Lab scenario (L-136 to L-153). Client code line numbers are of `wrapper.pretty.js` in the independent analysis, ranked by
[decision 0007](../../docs/decisions/0007-ynab-client-code-in-the-order-of-evidence.md).

## R1. Expected income: one row per plan

- **Decision**: `ExpectedIncome` stays an Object Type of its own and is keyed by `planId` alone; `month`
  goes. `setExpectedIncome` takes the amount only. The upgrade keeps each plan's latest month.
- **Rationale**: YR-87. The type that exists already has the right owner and lifecycle.
- **Alternatives considered**: a field on Plan. Undo compares whole rows (decision 0010), and Plan changes
  whenever someone assigns in a new month, so undoing an income edit would be refused for no reason.
  Keeping months and reading the latest: stores figures no one can see or edit.

## R2. A paired loan's payments

- **Decision**: `checkTransferLeg`, the one check every transaction, part and schedule passes, refuses a
  transfer between a budget account and a paired loan whose category is not the loan's, or is missing
  (`loan.pairedCategory`), in either direction and from either side.
- **Exceptions**:
  - A migration: from this rule, and from the two existing `loan.pairedCategory` refusals and
    `target.category` on a paired category, which would stop a run made after the owner pairs a loan here.
  - An edit that leaves the line's accounts and category as they were, from the new rule and from the two
    existing refusals alike, or an old entry in a category paired since could not have its memo changed. Both sides of the comparison
    are inputs as `currentInput` gives them, never the raw row: a loan-side row stores no category and
    borrows the budget side's.
- **Schedules**: entering an occurrence sets the loan's paired category last, after the step that drops hidden
  categories, and also when the schedule is the loan account's. Standing: kept ours. YNAB's Enter Now deletes such a schedule and records nothing (L-149): the payment is
  lost without a word, which constitution V forbids.
  A line that does not pay the loan, in a category that does since, is entered uncategorized, as one in a hidden
  category is; refused, it would never be entered (found while building T006).
- **Undo** restores rows as they were and does not run this check: refusing would leave a member unable to
  take back their own deletion.
- **Rationale**: YR-88. The client's rule reads no sign (`:143822`), and the Lab showed it in both directions (L-137, L-143). One check means import, move, duplicate,
  bulk edit and schedule cannot differ.
- **Alternatives considered**: filling in the category silently. YNAB's client fills the draft, which is the
  app's job; an Action that changes what it was asked to store hides a mistake. Rewriting old payments when
  pairing: YNAB does not, and it would change past months.

## R3. Pairing and unpairing

- **Decision**: new Action `unpairLoanCategory`. `pairLoanCategory` gains `from`: `loan` removes the
  category's Target and its TargetSnoozes, `category` keeps them and is refused (`target.category`) unless the
  category has a debt payment target, the only kind YNAB offers that path for (L-152). `replaceWithLoanAccount` pairs from the
  loan. The link is also cleared by `closeAccount`, by `deleteAccount`, which today refuses while a category
  is paired, and by `updateAccount` when a migration takes a loan from open to closed.
- **One category per loan** becomes a unique rule of the ontology. The rule on `linkedAccountId` that a card's
  payment category already has is widened to `kind` payment or standard and `deleted` false: index names
  come from the fields, so two rules on one field would clash, and a payment category is never a tombstone.
  The upgrade stops with a clear message if a stored plan breaks it, which only an undo could have done. Undo checks unique rules, so undoing an unpairing after the loan was paired elsewhere is
  refused (`undo.changed`).
- **Kept targets**: a target left by either path is computed as before. It can be removed or replaced by a
  kind the category may then hold; its own kind cannot be set again there, as `setTarget` already rules.
- **Undo does not check the pairing rules** (T038): undoing an unpairing pairs the loan again even if it has
  closed since, and undoing an unpairing or a target's removal may leave a paired category with a target
  `setTarget` refuses a person there. Both states exist without undo: YNAB offers pairing on a closed loan
  (L-140), and a migration keeps any target on a paired category (FR-004). The engine computes both, and both
  can be changed or unpaired. Refusing them was considered: undo cannot tell such a migrated target from a new
  one, so it would refuse to take back a step just taken, against SC-004.
- **Rationale**: YR-89 and YR-91; deletion, client `:226464` (hypothesis). A debt target left on an unpaired
  category is a state the engine already computes: a migration keeps such targets (YR-61).
- **Alternatives considered**: two pairing Actions: they would share every precondition. Always clearing:
  contradicts L-138. Rewriting loans already closed and paired: the owner can unpair them, and no figure
  depends on it.

## R4. A loan's type

- **Decision**: `updateAccount` accepts a new `type` when the old and the new are both loan types. The
  migration sends `type` for a stored account, which it does not today: a type changed in YNAB is silently
  not carried.
- **Escrow**: changing a mortgage to another type writes escrow 0 from the current month, as setting the term
  would, when the month's escrow is not 0 already. Changing back restores nothing (L-145). A migration writes
  no such entry: it carries YNAB's own series. The engine does not change.
- **Rationale**: YR-90.
- **Alternatives considered**: a separate Action: one field of an edit form that already has its Action.
  Making the engine ignore escrow on other types, this plan's first choice: the Lab contradicts it, and a type
  changed back would charge it again.

## R5. Setting a balance

- **Decision**: new Action `setAccountBalance`. The entry it writes and the one `closeAccount` writes come
  from one function (`balanceAdjustment`), which differs only in its memo (none here, "Closed Account" there). It is dated today,
  cleared and approved. An account whose single entry is
  a zero starting balance dated today has that entry amended. The balance compared is the sum of every
  entry, as `closeAccount` reads it.
- **Rationale**: YR-92 (L-142, L-146, L-153), YR-69.
- **Alternatives considered**: reusing the reconciliation adjustment: that one follows the cleared balance and
  locks entries, which the article itself contrasts with this.

## R6. Order and stars

- **Decision**: a type of its own, `AccountPlace` {accountId, planId, sortOrder, starOrder}, one row per
  account, written by `createAccount`. `starOrder` empty means not starred. `moveAccount` and
  `moveStarredAccount` say "place this after that one, or first", and renumber the section's open accounts.
  `setAccountStar` stars at the end, or removes the star. Closing removes the star; reopening places last.
  Ties in either order fall to the account id: an undo, or two offline writes, can make one.
- **Rationale**: YR-93. Undo compares whole rows (decision 0010). With the place on Account, one member's
  reordering would make another's undo of a rename fail; and the new required field would break the rows the
  operation log holds. A star and its place are one fact, so one field cannot contradict itself. A move named
  by neighbour still makes sense when another member added an account meanwhile.
- **Alternatives considered**: fields on Account: the reasons above. A full ordered list as input: from an
  offline device it would be refused or would drop a new account. YNAB's sparse index with relabelling: worth
  it for thousands of items, and there are tens here. A star per person: the article says per device, but
  L-141 shows it stored with the account, and constitution VI ranks that first.

## R7. Views

- **Decision**:
  - `SavedView` {id, planId, name, nameKey}, `SavedViewCategory` {viewId, categoryId, planId} and
    `SavedViewPlace` {viewId, planId, sortOrder}, one per view: apart from the view for R6's reason, that a
    move must not stop the undo of another member's rename.
  - `PresetViewPlace` {planId, preset, sortOrder} for the four presets that can move, written by
    `createPlan` and Fresh Start, and by the upgrade for existing plans. Overspent and All are fixed and have
    no row.
  - Actions `createSavedView`, `updateSavedView`, `deleteSavedView`, `moveView`.
  - One Function, `presetViews`, computes the five lists for a month in one pass.
  - Deleting a category removes its `SavedViewCategory` rows first, in `deleteCategory` (its migration path
    too) and in `deleteAccount`, which deletes a card's payment category. Hiding it does not. Undoing the
    deletion of a category after one of its views was deleted is refused (`undo.changed`) until the view's own
    deletion is undone, as for any other row whose reference is gone. Redoing a deletion while a view made since
    holds the category is refused the same way, until the category leaves it.
- **Names**: trimmed, 1 to 50 characters, compared without case against the plan's views, the five
  presets' English names and "All". `nameKey` holds the folded name under a unique rule, as
  `PayeeRenameRule.operandKey` does, so an undo cannot make two alike. The limit of 12 binds creating only:
  an undo may bring back a 13th, and none is created until there is room. The app adds its translated names to that check, as they live in its catalogues
  (constitution VIII).
- **What counts**: the categories auto-assign already takes in scope: standard and card payment, neither
  they nor their group hidden or deleted; Uncategorized joins Overspent and Money Available, whose rules
  read only the available.
- **Underfunded for a card** is its whole uncovered debt, where auto-assign takes off what uncategorised and
  overspent card spending explain (client `Nf.IncludeAllUnderfunding`, `:150570`, against
  `OnlyUnderfundedAmountToAssign`). Settled by the Lab, as are the names and the fixed places
  of All and Overspent (L-150, L-151). The two share `totalUnderfunded` with that one choice as a parameter.
  Overfunded is auto-assign's `overfundingOf`.
- **Alternatives considered**: categories as a JSON list: no foreign key, so a deleted category would linger.
  One order list in a single row: every view created would touch the same row, and undo and sync would
  conflict between members. Computing presets in the app: constitution IV.

## R8. A deleted plan

- **Decision**: a type of its own, `PlanDeletion` {planId, deletedAt}, at most one row per plan. `runAction`
  asks first, before validating the input, whether the state holds one, and refuses with `plan.deleted` any
  Action that does not declare `onDeletedPlan: true`; only `restorePlan` does. A state with no plan
  (`createPlan`, `createPerson`) passes.
- **Reading**: the store has two kinds of reader. The Action loader (`planStateLoader`) loads a deleted plan,
  as the gate and `restorePlan` need it. It uses an inner reader the package does not export. The three it
  exports (`findPlanState`, `readPlanState`, `loadPlanFacts`) throw `PlanDeleted`; `migrate` and `reconcile` report it and exit 1.
- `deletePlan`, `restorePlan` and `transferPlanOwnership` are owner-only (`plan.notOwner`) and are not undone.
- **Rationale**: YR-95, constitution V. One gate in the domain protects every Action present and future, on
  the device as on the server. A replay of an Action applied before the deletion still returns its first
  result, so a device that was offline settles.
- **Alternatives considered**: `Plan.deletedAt`: a new required field on rows the operation log holds, as R6.
  Removing the rows: silent loss, and the operation log goes with them. A check in each Action's
  preconditions: the one that forgets it is the bug. A deletion that expires: a policy of feature 005.

## R9. Ownership

- **Decision**: `transferPlanOwnership` {personId} sets `Plan.ownerId`, removes the new owner's PlanMember
  row and adds one for the former owner, all in one Action.
- **Rationale**: the owner is implicit in the plan and never has a member row (data-model of feature 001).
- **Known effect**: steps that wrote the Plan row before a transfer, such as a settings change, are no longer
  undone (`undo.changed`), as after any other change of that row.
- **Migration**: `ownerId` is written only by `createPlan`, so a later run does not revert a transfer.
- **Alternatives considered**: accepting a person who is not a member: sharing is its own consent.

## R10. Distributing a split

- **Decision**: a pure Function, `distributeSplit(total, parts, step)`: each part gains
  `roundHalfUpToStep(difference × part ÷ sum)`, or `difference ÷ count` when every part is 0; what is left
  goes to the first part. Exact rationals throughout.
- **Rationale**: YR-96 (L-144). The client rounds with `Math.round`, which `roundHalfUpToStep` already names;
  its float can miss an exact tie by a hair, a one-step difference kept ours (YR-96).
- **Alternatives considered**: `allocate` (largest remainder): fairer by at most one step, and not YNAB's
  answer. An Action: the app writes the parts through the transaction's own Action.

## R11. Interest charges

- **Decision**: a pure Function, `cardInterestCharges(facts, accountId, month)`, as a positive amount.
- **Rationale**: YR-97. YNAB offers the category for a card's outflows only (L-148). Offering it so is the
  app's part; no Action refuses it elsewhere, as a migration may carry what the API allowed.

## R12. Upgrading stored data and the operation log

- **Decision**: SQL migrations from 0018 on, one per change. New facts live in new types (R6, R7, R8), so no
  recorded row of the operation log changes shape, except expected income's.
- **Accounts in the log**: every recorded insert of an Account gains the insert of its AccountPlace after it,
  and every recorded deletion the deletion of that place before it: the live row's place, or 0 when the
  account is gone, never starred. It is the same in every step of one account, as undo compares it. So an account created or deleted before the upgrade is still undone and redone, and never
  without its place.
- **Expected income in the log**: rows recorded for the month that is kept (of a plan with no figure, the
  month of its last recorded step) lose their `month`, so undo still
  matches them. Rows of other months keep it, so a figure set or changed then matches no live row
  and its undo is refused (`undo.changed`), instead of deleting a figure it did not set. A figure cleared
  then can be undone only while the plan has none, and becomes the plan's figure: that is what the step
  asks for.

- **Rationale**: undo parses recorded priors through today's schema and compares them with live rows. A field
  added to Account or Plan would have to be written into the whole log.
- **First order**: existing accounts by name, then id, within their section: no better fact is stored.

## R13. What a migration carries

- **Decision**: nothing new: YNAB's API publishes none of these facts. `createAccount` places accounts in the
  order YNAB lists them. The cutover checklist, printed by `pnpm reconcile`, gains: pair each loan, enter
  expected income, order and star accounts, re-create saved views. Pairing is best done
  after the last run; one made earlier does not stop a run (R2), but the run puts back
  the target YNAB holds, and so is not the "0 changes" of SC-002.
- **Rationale**: a step the owner must do by hand has to be visible (as R13 of feature 003 did for renaming
  rules).

## R14. Decision record

Decision 0011 supersedes 0009's feature table: 004 is this feature, the app is 005, and the rest move one
number up. It also places what the 2026-12-22 gap review left: plan export goes with reports and settings
(008), the API's text limits (memo 500, payee 200, group 50) with the public API (009), photos on
transactions after cutover, and erasing a deleted plan with sign-in and privacy (005).

## R15. What the Lab settled before the code

The hypotheses this plan took from client code were read in the Lab on 2026-12-22 (L-143 to L-153). Two were
wrong and are corrected above and in the spec: a split's remainder (R10) and a mortgage's escrow (R4). One
YNAB behaviour is deliberately not followed: a schedule lost after pairing (R2). A reading of Underfunded was
wrong until the page was reloaded, so L-151 was read after a reload.

Still from client code: deleting a loan unpairs it (`:226464`), as deleting an account cannot be reversed.
Deleting or transferring a plan is not tried (spec, Assumptions).
