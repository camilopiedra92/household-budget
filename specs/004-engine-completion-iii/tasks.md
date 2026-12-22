---
description: "Tasks for feature 004: engine completion III"
---

# Tasks: Engine Completion III — Loan Pairing, Expected Income and the Plan's Own Data

**Input**: Design documents from `/specs/004-engine-completion-iii/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: logic gets tests, written first, one case at a time (constitution VI, feature-cadence preset).
Each task names its cases and their test file, beside the code.

**Case ids**: `USn-ASm` an acceptance scenario; `EC:<name>` an Edge Case bullet; `FR-nnn`, `SC-nnn`; `Rn` a
research decision.

**Citations**: every rule carries a comment citing its support article or its register row (constitution
IV), and its task updates that row's standing. T002's readings are L-143 to L-153.

**Paths**: `domain/` is `packages/domain/src/`, `store/` is `packages/store/src/`, `migration/` is
`packages/ynab-migration/src/`.

**Every task that adds a file, an Action or a Function** exports it from `packages/domain/src/index.ts`: the
store, the migration and the tests that sweep every registered Action read them there. Each new undoable
Action joins the scenario of `packages/domain/src/actions/undo.test.ts` that undoes every Action (SC-004); the
others join its `notUndone` list.

**Every task that adds an Object Type** also names its table in `packages/store/src/schema.ts`, loads it in
`packages/store/src/load.ts`, and holds it in `packages/domain/src/engine/state.ts`,
`packages/domain/src/actions/apply-changes.ts` and `packages/ynab-migration/src/in-memory-plan.ts`, with a store
round-trip case (`store/actions.integration.test.ts`).

**Lab replays** (SC-001) are named by their row (L-136 to L-153) in the test's name.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

None: the workspace, toolchain, CI and Lab package exist, and no dependency is added.

---

## Phase 2: Foundational (Blocking Prerequisites)

- [x] T001 Add the error codes `account.closed`, `order.invalid`, `view.limit` and `plan.deleted` in `packages/domain/src/actions/errors.ts` (contracts/actions.md)
      Cases: none (a list)
- [x] T002 Read each hypothesis of research R15 in the Lab plan's web app, restore what each reading changes, and record it as Lab rows L-143 on and in rows YR-88 to YR-97 of `docs/ynab-reference.md`; where a verdict contradicts a decision, stop, correct spec.md and research.md and say so before building it
      Cases: none (evidence). Writes only in the Lab plan. Deleting or transferring a plan is not tried

**Checkpoint**: every rule below is settled, kept ours, or a named hypothesis (R15).

---

## Phase 3: User Story 1 - A loan and its category stay in step (Priority: P1) 🎯 MVP

**Goal**: payments to a paired loan stay in its category; pairings can be undone.

**Independent Test**: pair, pay, unpair, re-pair and close loans in a synthetic plan and compare with the Lab.

- [x] T003 [US1] Widen the unique rule of data-model.md `Category.linkedAccountId` in `packages/domain/src/ontology/objects.ts`, with migration 0018's content as this story's SQL migration in `packages/store/drizzle/`
      Cases (`store/schema.test.ts`, `store/migrations.test.ts`): a second live standard category on one loan is refused by the store; a deleted one is not counted; the upgrade stops with its message on a plan that has two; a card still has one payment category; a loan already closed and paired stays paired
- [x] T004 [US1] Move `pairLoanCategory` to `packages/domain/src/actions/loan-pairing.ts`, add `from` and `unpairLoanCategory`, and pair from the loan in `replaceWithLoanAccount`
      Cases (`domain/actions/loan-pairing.test.ts`): US1-AS5 and US1-AS6 both ways (L-138), snoozes included; unpairing a loan not paired, a card; from `category` refused for a new category, one with no target and one with a target of another kind (L-152); a closed loan unpaired; undo of an unpairing after the loan was paired elsewhere refused; SC-004 round trips
- [x] T005 [US1] Refuse a transfer between a budget account and a paired loan outside its category, in `checkTransferLeg` of `packages/domain/src/actions/transactions.ts`, with R2's exceptions for all three `loan.pairedCategory` refusals
      Cases (`domain/actions/loan-pairing.test.ts`): US1-AS1 to AS4 (L-137, L-143), whole and split part, each direction and recorded from each side; bulk move, duplicate and import of such a payment; EC: a payment stored before the pairing takes a memo or cleared edit from both sides, and an ordinary entry in a category paired since does too; moving a tracking payment to checking without the category refused; undo of a deletion brings the row back; EC: the category of an old payment deleted, which follows the replacement; property: no Action but an undo or a migration stores a new transfer outside the category
- [x] T006 [US1] Give an entered occurrence the loan's category, last, in `packages/domain/src/actions/schedules.ts`
      Cases (`domain/actions/schedules.test.ts`): EC: a schedule made before the pairing (L-149, kept ours); the paired category hidden; a split part; the schedule in the loan's own account; an unpaired loan as today; spending whose category pays a loan since, left uncategorized
- [x] T007 [US1] Unpair on closing and deleting, and change a loan's type (data-model.md `Account.type`), in `packages/domain/src/actions/accounts.ts`
      Cases (`domain/actions/loans.test.ts`, `accounts.test.ts`): US1-AS7 (L-140); US1-AS8 (L-139) and each refused type; EC: a mortgage to personal loan and back (L-145), an earlier month's escrow kept, none stored when it had none, and none written by a migration; SC-004 round trips of closing, reopening, deleting and the type change; deleting a paired loan with no entries unpairs it; a migration closing an open loan unpairs it, and one re-run on a closed loan changes nothing
- [x] T009 [US1] Send a stored account's new loan type from `packages/ynab-migration/src/map.ts`, and let a migration set any target on a paired category in `packages/domain/src/actions/targets.ts`
      Cases (`migration/map.test.ts`, `domain/actions/migration.test.ts`): a loan type changed in YNAB is carried; an unchanged one sends nothing; FR-004: a run after pairing succeeds with a debt target, a target of another kind, a payment to another loan and spending in the paired category; the same writes by a person refused
- [x] T010 [US1] Close US1 with review

**Parallel example**: none inside the story.

---

## Phase 4: User Story 2 - Expected income is entered once (Priority: P1)

**Goal**: one figure per plan. **Independent Test**: enter it, move to a later month, read the comparison.

- [x] T011 [US2] Key ExpectedIncome by data-model.md `ExpectedIncome.planId`, without month, in `packages/domain/src/ontology/objects.ts`, with its SQL migration in `packages/store/drizzle/`, its Action in `packages/domain/src/actions/targets.ts`, its reading in `packages/domain/src/engine/costToBeMe.ts` and its copy in `packages/domain/src/actions/plan.ts`
      Cases (`domain/actions/targets.test.ts`, `domain/engine/costToBeMe.test.ts`, `domain/actions/plan.test.ts`): US2-AS1, AS2 (L-136; Ready to Assign unchanged), AS4; SC-004 round trips of setting, changing and clearing; 0 with none stored records nothing; amount off the step refused
      Cases (`store/migrations.test.ts`): US2-AS3 with a future month; the kept month's step undone; another month's set refused; another month's clearing undone only when the plan has none (R12)
- [x] T012 [US2] Close US2 with review

**Parallel example**: none inside the story.

---

## Phase 5: User Story 3 - Correct an account's balance by hand (Priority: P2)

**Goal**: a typed balance records its difference. **Independent Test**: set it on each kind of account.

- [x] T013 [US3] Extract `balanceAdjustment` from `closeAccount` and add `setAccountBalance` in `packages/domain/src/actions/accounts.ts`
      Cases (`domain/actions/account-balance.test.ts`): US3-AS1 (L-142) to AS5, a card included (L-146 loan and tracking, L-153 a new account); SC-004 round trips of the entry and of the amended starting balance; future-dated and uncleared entries count; a zero starting balance dated yesterday, or with another entry beside it, is not amended; the plan's existing adjustment payee reused; a closed account and an amount off the step refused; `closeAccount`'s own tests stay green
- [x] T014 [US3] Close US3 with review

**Parallel example**: none inside the story.

---

## Phase 6: User Story 4 - Delete a plan or hand it over (Priority: P2)

**Goal**: owner-only deletion, restoring and transfer. **Independent Test**: each step as owner and member.

- [x] T015 [US4] Add data-model.md `PlanDeletion.planId` and `PlanDeletion.deletedAt` to `packages/domain/src/ontology/objects.ts` with its SQL migration, the gate in `packages/domain/src/actions/define.ts`, and `deletePlan` and `restorePlan` in `packages/domain/src/actions/plan.ts`
      Cases (`domain/actions/plan-lifecycle.test.ts`): US4-AS1 to AS3; every registered Action but `restorePlan` refused on a deleted plan, invalid input included; `createPlan` and `createPerson` unaffected; restoring a live plan refused; neither step undone
- [x] T016 [US4] Make the exported readers refuse a deleted plan in `packages/store/src/load.ts`, over an inner reader for the Action loader, and report it in `packages/ynab-migration/src/cli.ts`
      Cases (`store/plans.integration.test.ts`, `migration/cli.test.ts`): each of the three readers throws `PlanDeleted`; facts equal after restoring; EC: a new offline change refused with a reason, a replay of an applied one returns its first result; `migrate` and `reconcile` exit 1 with the message
- [x] T017 [US4] Add `transferPlanOwnership` in `packages/domain/src/actions/plan.ts` (data-model.md `Plan.ownerId`)
      Cases (`domain/actions/plan-lifecycle.test.ts`): US4-AS4 with each owner-only Action tried by both; US4-AS5; to the present owner refused; not undone
      Cases (`migration/cli.test.ts`): a later migration run keeps the new owner
- [x] T018 [US4] Close US4 with review

**Parallel example**: none inside the story.

---

## Phase 7: User Story 5 - Arrange and star accounts (Priority: P2)

**Goal**: order and stars. **Independent Test**: reorder and star, then read the lists.

- [x] T019 [US5] Add data-model.md `AccountPlace.accountId`, `AccountPlace.sortOrder` and `AccountPlace.starOrder` to `packages/domain/src/ontology/objects.ts` with its SQL migration, written by `createAccount` and removed by `deleteAccount` in `packages/domain/src/actions/accounts.ts`
      Cases (`store/migrations.test.ts`, `domain/actions/account-order.test.ts`): FR-016's first order; an account created, and one deleted, before the upgrade undone and redone with its place, and one created and deleted before it taken back both steps (R12); US5-AS5 for a new account; every account of a built plan has one place
- [x] T020 [US5] Add `moveAccount`, `setAccountStar` and `moveStarredAccount` in `packages/domain/src/actions/account-order.ts`, close and reopen in `packages/domain/src/actions/accounts.ts`, and `accountSections` in `packages/domain/src/engine/accountSections.ts`
      Cases (`domain/actions/account-order.test.ts`, `domain/engine/accountSections.test.ts`): US5-AS1 to AS5, the star shared by the plan (L-141); a move after itself, a closed account moved or starred, a starred move with either account not starred, refused; SC-004 round trips of each Action; EC: two offline moves of one section applied in turn, the later winning; starring twice records nothing; ties fall to the id; a rename undone after another member's move; a migration closing a starred card removes the star
- [x] T021 [US5] Carry places in `freshStart` in `packages/domain/src/actions/plan.ts`
      Cases (`domain/actions/plan.test.ts`): FR-016 order and stars carried; the old plan unchanged
- [x] T022 [US5] Close US5 with review

**Parallel example**: none inside the story.

---

## Phase 8: User Story 6 - See a chosen part of the plan (Priority: P2)

**Goal**: preset and saved views. **Independent Test**: one category in each state; read each view.

- [x] T023 [US6] Move the underfunded and overfunded rules out of `packages/domain/src/engine/autoAssign.ts` into `packages/domain/src/engine/funding.ts`, and add `presetViews` in `packages/domain/src/engine/views.ts`
      Cases (`domain/engine/views.test.ts`): US6-AS1 for each preset; US6-AS2; a card's whole uncovered debt against auto-assign's remaining one (R7, L-151); Uncategorized in Overspent and Money Available only; an upcoming transaction; `autoAssign.test.ts` stays green untouched
- [x] T024 [US6] Add data-model.md `SavedView.name`, `SavedView.nameKey`, `SavedViewPlace.sortOrder`, `SavedViewCategory.viewId`, `SavedViewCategory.categoryId`, `PresetViewPlace.preset` and `PresetViewPlace.sortOrder` to `packages/domain/src/ontology/objects.ts` with their SQL migration; `createSavedView`, `updateSavedView`, `deleteSavedView` in `packages/domain/src/actions/saved-views.ts`; the four places in `createPlan`
      Cases (`domain/actions/saved-views.test.ts`, `store/migrations.test.ts`): US6-AS3 to AS5; names of 50 and 51 characters, trimmed; "All" and each preset refused; a repeated, internal or deleted category refused; renamed to a taken name refused, to its own in another case kept; EC: a category in two views; SC-004 round trips of each Action; an empty view kept; undo of a deletion with 12 others brings it back, and with its name taken is refused; the upgrade gives each plan four places
- [x] T025 [US6] Add `moveView` in `packages/domain/src/actions/saved-views.ts`, and `viewOrder` and `savedViewCategories` in `packages/domain/src/engine/views.ts`
      Cases (`domain/actions/saved-views.test.ts`, `domain/engine/views.test.ts`): US6-AS6; US6-AS2 for a saved view; ties; All, Overspent and itself refused; SC-004 round trip; EC: two offline edits of the order, and of one view, applied in turn, the later winning
      Cases (`store/actions.integration.test.ts`): EC: both edits of the order in the log, for accounts and for views
- [x] T026 [US6] Remove a deleted category from its views in `packages/domain/src/actions/categories.ts` and `packages/domain/src/actions/accounts.ts`, and carry views and preset places in `freshStart` in `packages/domain/src/actions/plan.ts`
      Cases (`domain/actions/categories.test.ts`, `accounts.test.ts`, `plan.test.ts`): US6-AS7 by a person and by a migration; a card deleted whose payment category is in a view; undo of each; undo refused once the view is gone (R7); FR-020 with the new plan's categories and the shared order of saved and preset views kept, and an id missing for a view refused
- [x] T027 [US6] Close US6 with review

**Parallel example**: none inside the story.

---

## Phase 9: User Story 7 - Share out a split, and see a card's interest (Priority: P3)

**Goal**: two exact figures. **Independent Test**: known splits; a card with charges.

- [x] T028 [US7] Add `distributeSplit` in `packages/domain/src/engine/splits.ts`
      Cases (`domain/engine/splits.test.ts`): US7-AS1 to AS3; EC: parts of −10 and +10; a first part of 0 with a remainder (L-144); mixed signs; one part; no parts; a currency with no decimals; property SC-003, up to 100 parts
- [x] T029 [US7] Add `cardInterestCharges` in `packages/domain/src/engine/creditCards.ts`
      Cases (`domain/engine/creditCards.test.ts`): US7-AS4; another month and another card left out; a card with none is 0
- [x] T030 [US7] Close US7 with review

**Parallel example**: none inside the story.

---

## Phase 10: Polish & Cross-Cutting Concerns

- [x] T031 Add a timing test (tag `bench`) for SC-007 in `packages/domain/src/engine/views.bench.test.ts`
      Cases: five presets on the 6,000-transaction plan in under 1.1 s
- [x] T032 Add the cutover checklist's lines (R13) in `packages/ynab-migration/src/cli.ts`
      Cases (`migration/cli.test.ts`): the checklist names loans, expected income, accounts and views
- [x] T033 Migrate and reconcile both real plans on a copy of the local database, and validate `specs/004-engine-completion-iii/quickstart.md` end to end, correcting what a run contradicts
      Cases: SC-002 0 differences and 0 changes on the second run; SC-006 on that copy
- [x] T036 Fund a category's card purchases by date instead of in proportion, in `packages/domain/src/engine/creditCards.ts`: a bug of feature 001 that T033 found in the active real plan (SC-002, YR-4)
      Cases (`domain/engine/creditCards.test.ts`): Lab L-154 to L-173
- [x] T034 Write `docs/decisions/0011-engine-completion-iii-before-the-app.md` (MADR) superseding 0009's feature table and placing each rule of the 2026-12-22 review (R14, SC-008), with why new plan data gets types of its own (R6, R12), and link it from `CLAUDE.md`
- [ ] T035 Close the feature

---

## Dependencies & Execution Order

- T001 and T002 → US1 → US2 → US3 → US4 → US5 → US6 → US7 → Polish.
- T002 needs the logged-in YNAB web app. A story waits only on its own verdicts.
- US5 needs US1's changes to closing. US6's T026 follows T021, in the same function. US2, US3, US4 and US7
  are independent of each other.
- T008 was dropped on 2026-12-22: the Lab showed no engine change is needed (L-145), and its case is in T007.
- SQL migrations are numbered as they are committed; data-model.md's numbers name their content.

## Parallel Opportunities

T001 with T002. Inside each story: none (feature-cadence: one slice at a time, in order).

## Implementation Strategy

1. **MVP = US1**: it corrects wrong data that can be stored today.
2. US2 corrects a rule before anyone depends on it; US3 to US6 add what the app's first screens read.
3. Every story closes with its review before the next begins; the feature closes with the full checks,
   converge and one whole-branch review.

## Phase 11: Convergence

- [x] T037 Name Lab L-147 in the tests that replay it, in `packages/domain/src/actions/account-order.test.ts`: closing a starred account removes the star, and undoing the closing brings it back (today only the every-Action sweep of `undo.test.ts` covers the second half, unnamed) per SC-001 (partial)
- [ ] T038 (owner's list) Decide whether undo checks the pairing rules. Undoing a target's removal, or an unpairing, may leave a paired category with a target `setTarget` refuses there. And whether undo may pair a closed loan: unpair, close, then undo the unpairing leaves the closed loan paired, and still paired once reopened, where `reverse` in `packages/domain/src/actions/undo.ts` refuses the same for a star (`starsHold`); accept it with the reason in research R3, or refuse it with `undo.changed` per FR-005 (partial)
