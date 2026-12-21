---
description: "Tasks for feature 003: engine completion II"
---

# Tasks: Engine Completion II — Every Remaining YNAB Rule Outside the Budgeting Maths

**Input**: Design documents from `/specs/003-engine-completion-ii/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: logic gets tests, written first, one case at a time (constitution VI,
feature-cadence preset). Each task names the cases it covers and their test file, beside the
code as `*.test.ts`.

**Case ids**:

- `USn-ASm`: User Story n, Acceptance Scenario m (spec.md).
- `EC:<name>`: an Edge Case bullet in spec.md.
- `FR-nnn` / `SC-nnn`: spec requirements and success criteria.
- `Rn`: a research.md decision; `L-n`: a Lab question (research R12).

**Citations**: every rule a task builds carries a comment citing its YNAB support article or,
where none covers it, its docs/ynab-reference.md row (constitution IV). Each task adds that
row and records agreement, adoption or conflict with the independent analysis. A rule
awaiting a Lab question is built from its verdict once T006 records it; until then its
hypothesis is the case, marked as such in the test name.

**Order**: by dependency within the spec's priorities: US1 → US2 (P1) → US3 → US4 → US5 → US8
(P2) → US6 → US7 (P3) → US9 (P1, last because it proves imports, matches and rules against
YNAB's own data and needs US1 and US3).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies)
- **[Story]**: the user story the task belongs to

---

## Phase 1: Setup

**Purpose**: none needed. The workspace, toolchain, CI and Lab package exist from feature 001.
No new workspace dependency: `csv-parse` moves into `packages/domain` (plan, Technical Context).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the ontology types and storage every story uses.

- [x] T001 Declare the import fields on Transaction, PayeeRenameRule, BlockedImportId, MatchedPartner, Payee.renameOnImport, payee kind `manualBalanceAdjustment`, Category kind `creditCardInterest`, Account.importSettings and Operation.groupId/undoes in `packages/domain/src/ontology/objects.ts`, and regenerate the store's migration in `packages/store/drizzle/`
      Fields and rules: data-model.md Transaction.importId, Transaction.importPayeeName, Transaction.importPayeeNameOriginal, Transaction.matchedTransactionId; PayeeRenameRule.payeeId, .operator, .operand, .operandKey (`.createdSeq` dropped by L-108: YNAB ranks by payee, not by rule); BlockedImportId.accountId, .importId, .blockedAt; MatchedPartner.transactionId, .fields, .enteredBefore; Payee.renameOnImport; Category.kind; Account.importSettings; Operation.groupId, Operation.undoes
      Cases (`objects.test.ts`, `schema.test.ts`): an import id over 36 characters is rejected; a second transaction with the same (accountId, importId) is refused by the store; two rules with the same (payeeId, operator, operandKey) are refused; an empty operand is rejected; `pnpm check`'s `db:verify` passes with the committed migration
- [x] T002 [P] Add the text key in `packages/domain/src/engine/payees.ts`: `foldText` = `toLowerCase()`, no normalisation (R15; L-108 dropped the NFC step)
      Cases (`payees.test.ts`): "AMZN" equals "amzn"; "CAFÉ" equals "café"; decomposed "é" differs from composed "é"; "café" differs from "cafe"; Turkish dotted I folds locale-independently
- [x] T003 [P] Add the new error codes to `packages/domain/src/actions/errors.ts` (contracts/actions.md, New error codes)
      Cases: none (a list).

**Checkpoint**: types, storage and shared helpers ready.

---

## Phase 2b: YNAB behaviour lab (blocks the rules it settles)

**Purpose**: settle L-106 to L-121 (research R12) in the Lab plan before their rules are
built. Writes go only to the Lab plan.

- [x] T004 Add recipes L-106 to L-121 as typed data in `packages/ynab-lab/src/scenarios.ts`, each with its steps, readings and `pending` verdict; a recipe the public API cannot perform records its web-app steps. L-116 (Fresh Start) is marked as needing the owner's approval at the moment it runs
      Cases (`scenarios.test.ts`): every new recipe has an id, a question naming its research row, and readings; none names a plan other than the Lab's; amounts are synthetic; L-116 carries the approval flag
- [x] T005 Run the API-performable recipes (L-117's API import, L-106's matches through `import_id`) with the owner's token from `local-data/.env`, never printed
- [x] T006 Run the web-app recipes in the Lab plan through the browser, read every reading back, and record each verdict in docs/ynab-reference.md (synthetic numbers only). Where a verdict differs from its hypothesis, correct the spec's scenario, research.md and the data model in the same commit, citing the Lab id. L-116 runs only with the owner's explicit approval at that moment; without it, it is recorded pending with that reason. A case YNAB cannot be made to show is recorded untested, with the reason

---

## Phase 3: User Story 1 - Imported transactions arrive once and match what was entered (Priority: P1) 🎯 MVP

**Goal**: bank files and API rows import once, unapproved, cleared, and match what was entered.

**Independent Test**: import a synthetic OFX, QIF and CSV twice into a test plan; the second
import creates nothing; matches, unmatches, approvals and rejections leave the figures as
quickstart.md states.

- [x] T007 [US1] Parse OFX 1.x/2.x and QFX from bytes in `packages/domain/src/import/ofx.ts`
      Cases (`ofx.test.ts`): US1-AS1 two identical rows parsed as two; FR-001 importMemos off drops memos, swapPayeeMemo, swapInflowOutflow; R15 `CHARSET` 1252 and an XML-prolog encoding decode; an unsupported charset, invalid bytes and a malformed line refuse the file as `import.format` listing every bad line
- [x] T008 [US1] Parse QIF in `packages/domain/src/import/qif.ts`
      Cases (`qif.test.ts`): dateOrder MDY and DMY; the OFX options; a malformed record refuses the file listing its lines
- [x] T009 [US1] Parse CSV with a column mapping in `packages/domain/src/import/csv.ts`, through `csv-parse/sync` (R2; check the browser condition, else the own RFC 4180 fallback R2 names)
      Cases (`csv.test.ts`): US1-AS11 one signed column mapped to both inflow and outflow; separate columns; header row on and off; swap; the date format option; a quoted field with a comma and a newline; UTF-8 with BOM; a bad row refuses the file listing it
- [x] T010 [US1] Assign import ids in `packages/domain/src/import/importIds.ts`
      Cases (`importIds.test.ts`): US1-AS1 `YNAB:-294230:2015-12-30:1` and `:2`; FR-002 occurrence counted within one import from 1; rows of other amounts or dates counted apart
- [x] T011 [US1] Rank match candidates in `packages/domain/src/engine/matching.ts` (R4)
      Cases (`matching.test.ts`): US1-AS3 10 days apart matches, 11 does not (L-106); US1-AS4 a scheduled occurrence is a candidate; EC:two candidates → closest date, then earliest entered; EC:split by its total; EC:reconciled is a candidate and stays reconciled (L-106); EC:across accounts never; an imported or already matched transaction never
- [x] T012 [US1] Add `importTransactions` in `packages/domain/src/actions/imports.ts`: a file row's payee text title-cased, the original kept (L-117); dedupe by present or blocked id, file cut-offs, payee resolution hook (US3 fills it in; until then exact name or new), category from the row else most recent, cleared and approved per FR-003, and automatic matching
      Cases (`imports.test.ts`): US1-AS1; US1-AS2 re-import creates nothing; US1-AS5 awaits approval and counts in every figure; US1-AS10 the reconciled and starting-date cut-offs, include option; FR-006 an API import applies neither cut-off; EC:closed account → created, the account stays closed (L-117); EC:zero-amount row imported (L-117); EC:same id from two operations → second reported duplicate; FR-003 an API row's flag, category, cleared and approved kept, else uncleared and awaiting approval (L-117); a match leaves the live row cleared unless reconciled, approved from a file row and awaiting approval from an API row (L-106); a merge per R4 (amount from the bank, import fields onto the live row, MatchedPartner written)
- [x] T013 [US1] Add `matchTransactions` and `unmatchTransaction` in `packages/domain/src/actions/imports.ts`
      Cases (`imports.test.ts`): US1-AS7 hand match whatever dates and amounts, keeping the bank's amount; refusals `match.account`, `match.taken`, `match.notImported`; US1-AS6 unmatch restores both sides as when matched; FR-005 a hand match keeps the entered one's cleared state and approval (L-107); unmatch restores the live row's prior amount, cleared state and approval even where edited since, keeping its memo edit (L-107); `match.partnerUnknown` without a MatchedPartner
- [x] T014 [US1] Add `approveTransactions` and `rejectTransactions` in `packages/domain/src/actions/imports.ts`
      Cases (`imports.test.ts`): US1-AS8 rejecting removes and blocks the id, a later import of it creates nothing; US1-AS9 approving one side of a transfer approves both; `transaction.approved` when rejecting an approved one; EC:a matched transaction deleted keeps its id blocked
- [x] T015 [US1] Store integration for imports in `packages/store/src/actions.integration.test.ts`
      Cases: an import, match and unmatch round-trip through the store with BlockedImportId and MatchedPartner rows; a batch with a duplicate id inside it applies all-or-nothing
- [x] T016 [US1] Compare imports with YNAB in the Lab: the same synthetic bank file and API batch imported in the Lab plan and in a test plan, diffed field by field, in `packages/ynab-lab/src/scenarios.ts` (a recipe) and `packages/ynab-migration/src/reconcile.ts` (the diff)
      Cases (`reconcile.test.ts`): SC-002 date, amount, payee, category, memo, cleared, approved, flag, import id, imported payee names and match equal; a differing field is reported by name
      Run 2026-12-21 (L-122): every field and match equal but file rows' payee text, YNAB dropping some letter-and-digit words (C-22, closed as kept ours after Lab L-130); adopted YR-77 (API match keeps its import id on the partner; no start-date cut-off)
- [x] T017 Close US1 with review
      Closed 2026-12-21. Review: F1-F3 (HIGH) fixed; F4, F5 fixed from Lab L-123; F6, F8, F9, F10 fixed;
      F7 dismissed (YNAB reads a signed CSV outflow as ours does, L-123). Re-check: a duplicated reject id
      and an unsourced QIF 19YY year (both introduced by the fixes), <X /> and non-XML character
      references, fixed in the second round. Owner's list, closed after the feature by Lab L-131 and L-132: a split at another amount is refused
      and a transfer's other side moves, as YNAB does; a reconciled transaction at another amount changes it, as YNAB does;
      a space-padded one-digit QIF year (D1/ 5' 4), which Quicken writes, is read after the feature, and a
      two-digit year after "/" follows the POSIX pivot

---

## Phase 4: User Story 2 - Reports show where the money went and what the household is worth (Priority: P1)

**Goal**: the four reports as pure Functions.

**Independent Test**: each report on a synthetic plan gives the figures quickstart.md states;
on the Lab plan, SC-003 (L-121).

- [x] T018 [US2] Add `resolveRange` in `packages/domain/src/engine/reports.ts`
      Cases (`reports.test.ts`): FR-010 each preset includes the current month; allDates starts at the plan's first month; `range.invalid` for an inverted range; a range starting earlier starts at the first month, and one wholly before it is the first month alone (L-121)
- [x] T019 [US2] Add `incomeVsExpense` in `packages/domain/src/engine/reports.ts`
      Cases (`reports.test.ts`): US2-AS1 income to Ready to Assign counts, a reconciliation adjustment too; US2-AS2 a refund nets; US2-AS3 card payments, starting balances and tracking activity left out; US2-AS4 per-month columns, average (total ÷ months, half away from zero, L-110) and total; US2-AS6 the current month included; FR-007 uncategorised as one row, the Credit Card Interest category left out (L-110); FR-007 filters
- [x] T020 [US2] Add `spendingBreakdown` and `spendingTrends` in `packages/domain/src/engine/reports.ts`
      Cases (`reports.test.ts`): US2-AS5 Breakdown lists inflow-exceeding categories apart; US2-AS8 Trends per month by group and category with average and total, inflow categories netted into the month, not apart; uncategorised left out of Trends (L-110); FR-008 the Credit Card Interest category and inactive categories excluded; hidden included; filters by category and account
- [x] T021 [US2] Add `netWorth` in `packages/domain/src/engine/reports.ts`
      Cases (`reports.test.ts`): US2-AS7 assets, debts and net per month end, tracking included, today for the current month; each account to assets or debts by its balance's sign; a closed account with its balance (L-111); internal consistency: net equals the sum of `accountBalances`
- [x] T022 [US2] Compare the four reports with L-121's Reflect readings for the Lab plan, every preset range, in `packages/ynab-migration/src/reconcile.ts`
      Cases (`reconcile.test.ts`): SC-003 a report equal to its reading reports 0 differences; a differing cell is reported by report, row and month
      Done 2026-12-21: the 28 readings against the archived Lab's snapshot gave 0 differences (`local-data/reads/t022-reports.ts`, gitignored), with the Credit Card Interest category put back by hand until T047 maps it; rerun after T047 without that step. The run found YR-79 and YR-80, fixed in their own commits
- [x] T023 Close US2 with review

---

## Phase 5: User Story 3 - Payees rename themselves, combine, and fill in what is usual (Priority: P2)

**Goal**: renaming rules, payee resolution, combining, deletion with replacement, suggestions.

**Independent Test**: imports in a test plan resolve to the payees the rules and names say.

- [x] T024 [US3] Add `resolvePayee` in `packages/domain/src/engine/payees.ts` (R5) and wire it into `importTransactions`
      Cases (`payees.test.ts`, `imports.test.ts`): US3-AS2 CONTAINS on a substring; US3-AS3 any of several rules; US3-AS4 IS before CONTAINS, then the folded operand ascending, then among identical rules the payee with the highest id (YR-65); US3-AS5 "don't rename" first; US3-AS6 the same name (folded) else a new payee; EC:rules never rename past transactions
- [x] T025 [US3] Add `setPayeeRenameRule`, `removePayeeRenameRule` and `setRenameOnImport` in `packages/domain/src/actions/payees.ts`, and the IS rule written when an imported payee is corrected (R5)
      Cases (`payees.test.ts`): US3-AS1 correcting "AMZN MKTP US*2K4" to Amazon creates an IS rule a later import follows; a manual transaction creates none; transfer and system payees take no rule (`payee.system`); a duplicate rule by operandKey is refused
- [x] T026 [US3] Add `combinePayees` and change `deletePayee` in `packages/domain/src/actions/payees.ts`
      Cases (`payees.test.ts`): US3-AS7 every transaction, schedule and rule moves to the kept or new payee; US3-AS8 deleting a payee with transactions needs a replacement; transfer and system payees refused
- [x] T027 [US3] Declare data-model.md Payee.categorization and Payee.defaultCategoryId in `packages/domain/src/ontology/objects.ts` (with the store's migration), add `setPayeeCategorization` and the default's upkeep in `packages/domain/src/actions/payees.ts` and `transactions.ts`, and `payeeSuggestions` in `packages/domain/src/engine/payees.ts` (R6, L-109)
      Cases (`payees.test.ts`, `transactions.test.ts`): US3-AS9 a transaction entered last but dated earliest sets the default; an edit sets it; Ready to Assign sets it; a split and an uncategorised entry do not; a new transaction without a category takes it, imported or entered; `chosen` holds through edits and stays after returning to `history`; `off` leaves new transactions uncategorised; FR-013 up to five other distinct categories, Ready to Assign included, uncategorised left out, newest by date
- [x] T028 Close US3 with review

---

## Phase 6: User Story 4 - Accounts close, reopen and give way as YNAB allows (Priority: P2)

**Goal**: the account lifecycle rules.

**Independent Test**: on a test plan, each Action gives the balances and refusals quickstart.md states.

- [x] T029 [US4] Add `closeAccount` and `reopenAccount` in `packages/domain/src/actions/accounts.ts` (R8)
      Cases (`accounts.test.ts`): US4-AS1 −100 adjustment dated today, cleared, Manual Balance Adjustment payee, memo "Closed Account", Ready to Assign, then closed; FR-014 a card in debt categorised to Ready to Assign (L-112), a loan's adjustment with debt type balanceAdjustment and no category, a tracking account's with none; US4-AS2 reopened with history intact; US4-AS3 a closed account's schedules are not entered
- [x] T030 [US4] Change `deleteAccount` in `packages/domain/src/actions/accounts.ts`
      Cases (`accounts.test.ts`): US4-AS4 any transaction other than the starting balance refuses; only the starting balance → deleted with it, its payment category, transfer payee, BlockedImportIds and importSettings; every feature 001/002 refusal still holds (schedule, incoming transfer, paired loan category, payment category's uses); US4-AS5 a type change refused (`account.type`)
- [x] T031 [US4] Add `moveTransactions` in `packages/domain/src/actions/bulk.ts`
      Cases (`bulk.test.ts`): US4-AS6 into tracking drops categories; into a budget account requires one, except a transfer side whose other side is budget (both carry none, the staying side's category dropped); a budget-to-budget transfer side into tracking leaves the other side uncategorised; the other side re-pointed with its account's new-transaction cleared state; a reconciled one moves and stays reconciled; a matched partner moves along; refusals: `move.target` for a loan or closed account, `transfer.self`, `import.duplicate` (L-114)
- [x] T032 [US4] Add `replaceWithLoanAccount` in `packages/domain/src/actions/accounts.ts`
      Cases (`accounts.test.ts`): US4-AS7 the old account zeroed by the closing adjustment, closed, " (Original)" appended (L-113), schedules cancelled, payment category's target removed; the new loan account created
- [x] T033 Close US4 with review

---

## Phase 7: User Story 5 - Many transactions changed at once (Priority: P2)

**Goal**: bulk edits as one grouped operation.

**Independent Test**: each bulk step on a test plan changes every selected transaction or none.

- [x] T034 [US5] Add the bulk field edits as a batch with one `groupId` in `packages/domain/src/actions/bulk.ts` (R9)
      Cases (`bulk.test.ts`): US5-AS1 ten approved together in one operation; US5-AS2 a selection with an approved one refuses rejecting, nothing changes; US5-AS3 `bulk.cardPayment` and `bulk.payeeRename`; FR-017 clear, unclear, flag, memo, categorise, delete
- [x] T035 [US5] Add `duplicateTransactions` in `packages/domain/src/actions/bulk.ts`
      Cases (`bulk.test.ts`): US5-AS4 copies keep date, amount, payee, category, memo, flag, parts, cleared state (reconciled → cleared) and a loan's debt type, start approved, not imported, not matched; a transfer copied with both sides, the other side cleared in a cash account and uncleared elsewhere (L-114)
- [x] T036 [US5] Wire bulk moves through `moveTransactions` in `packages/domain/src/actions/bulk.ts`
      Cases (`bulk.test.ts`): US5-AS5 US4's rules for each transaction; one refused refuses the whole step
- [x] T037 Close US5 with review

---

## Phase 8: User Story 8 - The last open questions about YNAB's figures are settled (Priority: P2)

**Goal**: C-16, C-18 and C-19 closed, the engine following YNAB.

**Independent Test**: the register shows each conflict closed with its Lab verdict.

- [x] T038 [US8] Apply the L-118 verdict to the inflow-from-debt line in `packages/domain/src/engine/breakdowns.ts` and `packages/domain/src/engine/creditCards.ts`
      Cases (`breakdowns.test.ts`, `creditCards.test.ts`): US8-AS1 a cash advance and a payment beyond a card's debt on the debt line; a loan draw to Ready to Assign and a card's income beyond its debt on the inflows line; income onto a card in debt on neither; the lines still sum to Ready to Assign; a payment category's Funded Spending is its activity less the payments from non-card budget accounts, while Payments Made counts every budget-account transfer in, cards included, so a card-to-card payment shows in Payments Made and leaves Funded Spending (the lines need not sum); a payment from a tracking account is not in Payments Made (L-118)
- [x] T039 [US8] Remove the weekly-every-N-weeks handling from auto-assign (partial-week entries and their rounding) in `packages/domain/src/engine/autoAssign.ts`, as no fact can hold such a target (L-119, L-120)
      Cases (`autoAssign.test.ts`): US8-AS2 `setTarget` refuses a weekly target with a frequency other than 1, as a migration too (a new test in `actions/targets.test.ts`, seen red with the check removed); the engine tests that build a weekly target every 2 weeks (`autoAssign.test.ts`, `neededBy.test.ts`) go with the code, each named in the commit; a weekly target's later weeks are one entry each, by its weekday; US8-AS3 no case: the partial week cannot arise
- [x] T040 Close US8 with review

---

## Phase 9: User Story 6 - Undo and redo any step (Priority: P3)

**Goal**: generic undo and redo from the store's prior images.

**Independent Test**: SC-004 as a property over every Action.

- [x] T041 [US6] Add `undoOperation` and `redoOperation` in `packages/domain/src/actions/undo.ts` (R10)
      Cases (`undo.test.ts`): US6-AS1 facts and figures as before, redo brings them back; US6-AS2 a bulk step and an auto-assign as one step (auto-assign through `undoAutoAssign`); US6-AS3 `undo.changed` when another member changed the facts; `undo.done` twice; `undo.unsupported` for Fresh Start, membership and migration writes; FR-018 undoing an import does not block ids; undoing a rejection lifts the block; US6-AS4 a manual assignment's undo deletes the manual_assign movement it recorded and restores the assigned amount, redo brings both back (L-115)
- [x] T042 [US6] Property: every Action, undone then redone, in `packages/domain/src/actions/undo.test.ts`
      Cases: SC-004 over generated plans and every undoable Action
- [x] T043 Close US6 with review

---

## Phase 10: User Story 7 - Fresh Start and Plan Reset (Priority: P3)

**Goal**: the two plan lifecycle Actions.

**Independent Test**: on a test plan, the new and archived plans hold what FR-019 lists.

- [x] T044 [US7] Add `freshStart` in `packages/domain/src/actions/plan.ts` (R11)
      Cases (`plan.test.ts`): US7-AS1 the carried list (every account, closed ones closed, a 0.00 cleared Starting Balance dated today for each open one, groups and categories with hidden state, targets, schedules a closed account's included, account and category notes, loan terms, payees and their renaming rules, settings, flag names, expected income, members), all under new ids and the given name; no other transactions and no assignments; US7-AS2 old plan keeps its id, renamed "<name> (Archived on YYYY-MM-DD)" (L-116); US7-AS3 no plan copy exists
- [x] T045 [US7] Add `planReset` in `packages/domain/src/actions/plan.ts`
      Cases (`plan.test.ts`): US7-AS4 resetAssigned from the furthest month back, then resetAvailable on the current month, card payment categories kept; EC:cash overspending covered (spec Edge Cases, corrected)
- [x] T046 Close US7 with review

---

## Phase 11: User Story 9 - The migration brings imports, matches and payee rules across (Priority: P1)

**Goal**: SC-001 on the active real plan.

**Independent Test**: `reconcile` on both real plans reports 0 differences, with the counts R13 lists.

- [x] T047 [US9] Carry import fields, matched partners (from the API delta), implied IS rules and the Credit Card Interest category in `packages/ynab-migration/src/map.ts` and `ynab-client.ts` (R13)
      Cases (`map.test.ts`, synthetic fixtures): import id, imported payee names, match and approval carried; a match whose partner the delta lacks → matchedTransactionId kept, no MatchedPartner; implied IS rules, the latest correction winning; YNAB's interest category mapped to `creditCardInterest`; an amount off the plan's step, which YNAB's API accepts and keeps, carried as YNAB holds it, the migration actor exempt from `amount.precision` (YR-74) (built early, at T022, whose Lab run needed it); then T022's comparison on the archived Lab rerun without its hand step for the interest category: 0 differences
      Done 2026-12-21: the rerun gave 28 readings, 0 differences, the interest category mapped
- [x] T048 [US9] Reconcile the new fields and add `reconcile --resend-imports` in `packages/ynab-migration/src/reconcile.ts` and `cli.ts` (contracts/migration-cli.md)
      Cases (`reconcile.test.ts`, `cli.test.ts`): US9-AS2 a resent import id creates nothing; US9-AS3 an imported payee differing from its name yields an implied rule; the rules limitation message; the unread-partner count
- [x] T049 [US9] Run the migration and reconciliation on both real plans with the owner's token (local only, nothing copied into the repo)
      Cases: US9-AS1 / SC-001 the active plan's 292 import ids, 280 imported payee names, 34 matches and 7 unapproved carried exactly; `--resend-imports` creates 0; the archived plan 0 differences; reports internally consistent (SC-003)
      Done 2026-12-21: the active plan, freshly exported at server knowledge 11496, carried 292 import ids, 280 imported payee names, 34 matches with all 34 partners, 159 blocked import ids and 77 implied rules; 1 unapproved, as YNAB now holds (7 on 2026-12-20, approved since); `reconcile --resend-imports`: 451 resent, 0 created, 0 partners unread, 0 differences. The archived plan, which holds no import: 0 differences. The run found that the history read needs a start date (dc8f315) and that a transfer payee implied a rule on a re-run (fixed beside this note)
- [x] T050 Close US9 with review

---

## Phase 12: Polish & Cross-Cutting Concerns

- [x] T051 Add timing tests (tag `bench`) in `packages/domain/src/engine/engine.bench.test.ts`: a 1,000-row import under 1 s, each report over 12 months of a 6,000-transaction plan under 1 s, undo under 100 ms
- [x] T052 Validate quickstart.md end to end and correct anything a run contradicts, in `specs/003-engine-completion-ii/quickstart.md`
- [x] T053 Write `docs/decisions/0009-*.md` (MADR) superseding 0006's feature table (R14), and move any other decision later features must not reopen out of research.md; link it from `CLAUDE.md`
- [x] T054 Close the feature

---

## Dependencies & Execution Order

- **Foundational (T001–T003)** → **Lab (T004–T006)** → US1 → US2 → US3 → US4 → US5 → US8 →
  US6 → US7 → US9 → Polish.
- T005 and T006 need the owner's token in `local-data/.env` and the logged-in YNAB web app;
  they write only to the Lab plan, and L-116 only with the owner's approval at that moment. A
  story whose cases wait on a Lab verdict starts once T006 records it; its other cases need
  only T001–T003.
- US3's T024 completes US1's payee resolution. US5 needs US4's `moveTransactions`. US6 needs
  every Action it undoes. US9 needs US1 and US3, and T049 needs the owner's token.

## Parallel Opportunities

- Foundational: T002 and T003 are independent of each other and of T001.
- Inside each story: none (feature-cadence: one slice at a time, in order).

## Implementation Strategy

1. **MVP = US1**: the household's plan holds 292 API imports and 34 matches; imports are the
   rule the app needs first.
2. Then the reports (US2), payees (US3), the account lifecycle (US4), bulk edits (US5), the
   settled conflicts (US8), undo (US6) and Fresh Start and Plan Reset (US7).
3. US9 proves imports, matches and rules against both real plans; the feature is done when
   reconciliation reports 0 differences (SC-001).
4. Every story closes with its review before the next begins; the feature closes with the
   full checks, converge, and one whole-branch review.

---

## Phase 13: Convergence

- [x] T055 Settle FR-005's "no approved transaction returns to awaiting approval" against `updateTransaction` in `packages/domain/src/actions/transactions.ts`, which accepts `approved: false` on an approved transaction (and on both sides of a transfer, `transaction-edits.test.ts` "shares approved with a whole transfer's pair"), while register YR-32 records YNAB's web app and API unapproving (lab session 7, 2026-12-12): either refuse it outside the migration with a test seen red, or correct FR-005 and US1-AS8 to the register, per FR-005, US1-AS8 (contradicts) (owner's list)
- [x] T056 Remember a file import's mapping and options per account: nothing writes `Account.importSettings` today (only inserts of `null` in `packages/domain/src/actions/accounts.ts`, `facts-builder.ts`, `ynab-migration/src/parity/map.ts`; no Action input accepts it, and its schema is an untyped `z.record(z.string(), z.unknown())`). Give it the CSV mapping and the OFX/QIF options as its type, and an Action that stores the last ones used ([FBI] "Remember setting for this account"), with tests, per FR-001, research R15, data-model Account.importSettings (partial)
- [x] T057 Export `resolvePayee` and `payeeSuggestions` from `packages/domain/src/index.ts`, which today exports only `foldText` from `engine/payees.ts`, though contracts/functions.md lists both as Functions screens and the API call, per contracts/functions.md, US3-AS9 (partial)
- [x] T058 Reconcile the plan's "one committed SQL migration" with the five this feature committed (`packages/store/drizzle/0012_import_fields.sql` to `0016_matched_partner_entered_before_optional.sql`): squash them before the PR, or correct plan.md to say why they stay apart (a squash rewrites what local databases already applied), per plan: Storage (contradicts) (owner's list)
- [x] T059 Correct spec.md's Edge Case "A file import dated before the account's starting date: left out unless the member includes it" to FR-006 and Lab L-122 (such a row is imported; ours imports it, `imports.ts` `earliestFileDate`), per EC:starting-date cut-off, FR-006 (contradicts) (owner's list)

## Phase 14: Owner's list, closed after the feature (2026-12-21)

- [x] T060 Hand-matching at another amount (Lab L-131, L-132): a split is refused as YNAB refuses it; a transfer takes the bank's amount and its other side moves; a reconciled entry takes it and stays reconciled (58ae5ab)
- [x] T061 QIF dates: Quicken's space-padded day, month or year read; a two-digit year after "/" follows the POSIX pivot (932454f)
- [x] T062 Rows of one import inheriting a category (Lab L-133): only an approved transaction sets a payee's default, approving one sets it, so an import's rows, awaiting approval, set none (8a9b71e, 6a66ad0)
- [x] T063 A match against a scheduled occurrence takes its ids from the caller, kept: ids are client-generated (constitution V) and ordered (decision 0005); the caller runs the same engine (constitution IV), so it knows which rows match a schedule
- [x] T064 Deleting or rejecting an import takes `blockedAt`, kept: the engine reads no clock (constitution IV)
- [x] T065 A second correction moves the IS rule, as YNAB does (Lab L-134); the correction that creates it also renames the text's unapproved imports still under the old payee (fb8462f)
- [x] T066 Suggested categories newest date first, as YNAB orders them (Lab L-135)
- [x] T067 A migrated payee's default follows its latest-dated approved categorised transaction: YNAB's API lists by date and exposes neither the default nor entry order (YR-66)
- [x] T068 Payees already in a database without a default: none in the local database (0 of 1,246 payees lack one their approved history implies, 2026-12-21); no backfill
- [x] T069 Auto-assign's underfunded for a card counts a payment from another card out of its funded spending, as YNAB's client does (L-118; `autoAssign.test.ts`)
- [x] T070 Net Worth blank cells read as zero by the comparator, kept: compared exactly, any figure of ours there is still reported
- [x] T071 A display tie matches either neighbour, kept: matching it exactly needs YNAB's binary-float display, which constitution I rules out (YR-80)
- [x] T072 A matched partner missing from YNAB's history refuses the run, kept as a guard: the migration reads the history from 1900 (YR-86), so it is not expected
- [x] T073 Renaming rules the API does not expose are copied from Manage Payees at cutover (decision 0009; printed by the migration)
