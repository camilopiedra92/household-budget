---
description: "Tasks for feature 002: engine complete"
---

# Tasks: Engine Complete — Every Remaining YNAB Calculation

**Input**: Design documents from `/specs/002-engine-complete/`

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
row (`YR-39` onward) and records agreement, adoption or conflict with the independent
analysis (FR-025). A rule awaiting a Lab question is built from its verdict once T007 records
it; until then its hypothesis is the case, marked as such in the test name.

**Order**: by dependency within the spec's priorities: US1 → US2 (P1) → US4 → US3 → US5 (P2) →
US6 → US7 (P3) → US8 (P1, last because it proves every other story against YNAB).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies)
- **[Story]**: the user story the task belongs to

---

## Phase 1: Setup

**Purpose**: none needed. The workspace, toolchain, CI and Lab package exist from feature 001.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the named roundings, date helpers and ontology types every story uses.

- [x] T001 [P] Add the named roundings in `packages/domain/src/money/rounding.ts`: `ceilToStep` (research R3), `roundHalfAwayToStep` (R8), `roundHalfUpDays` (R8), and exact rational helpers over `BigInt` for loan maths (R9: multiply, divide, power, round half toward +∞, ceil to step)
      Cases (`rounding.test.ts`): property, `ceilToStep` is the least step multiple ≥ the exact quotient, for any sign; property, `roundHalfAwayToStep` is within half a step and ties go away from zero; `roundHalfUpDays` 2.5 → 3, −2.5 → −2; rational power equals repeated multiplication; results outside the safe range throw `MoneyOverflow`
- [x] T002 [P] Add date helpers in `packages/domain/src/time/time.ts`: add months with the day clamped to the month's end, count a weekday's occurrences in a month, months between two months (signed)
      Cases (`time.test.ts`): 31 January + 1 month = 28 February (29 in a leap year); +2 months from 31 January = 31 March; Mondays in a four- and a five-Monday month; months between December and the next February = 2, and −1 backwards
- [x] T003 Declare Target, TargetSnooze and ExpectedIncome in `packages/domain/src/ontology/objects.ts` and regenerate the store's migration in `packages/store/drizzle/`
      Fields and rules: data-model.md Target.categoryId, Target.kind, Target.amount, Target.cadence, Target.cadenceFrequency, Target.day, Target.dueDate, Target.wholeAmount, Target.createdOn; TargetSnooze.categoryId, TargetSnooze.month, TargetSnooze.snoozedAt; ExpectedIncome.month, ExpectedIncome.amount
      Cases (`objects.test.ts`, `schema.test.ts`): cadence outside 0..14 and day outside its range are rejected by the field validators; ExpectedIncome.amount below 0 is rejected; `pnpm check`'s `db:verify` passes with the committed migration
- [x] T004 Declare ScheduledTransaction and ScheduledSubtransaction in `packages/domain/src/ontology/objects.ts` and regenerate the store's migration
      Fields and rules: data-model.md ScheduledTransaction.accountId, .frequency, .dateFirst, .dateNext, .amount, .payeeId, .categoryId, .transferAccountId, .memo, .flagColor; ScheduledSubtransaction.scheduledTransactionId, .amount, .categoryId, .transferAccountId, .payeeId, .memo
      Cases (`objects.test.ts`, `schema.test.ts`): a frequency outside YNAB's 13 is rejected; the store round-trips a schedule with two parts

**Checkpoint**: types and roundings ready.

---

## Phase 2b: YNAB behaviour lab (blocks the rules it settles)

**Purpose**: settle L-80 to L-90 (research R12) in the Lab plan before their rules are
built. Writes go only to the Lab plan.

- [x] T005 Add recipes L-80 to L-90 as typed data in `packages/ynab-lab/src/scenarios.ts`, each with its steps, readings and `pending` verdict. A recipe the public API cannot perform (snooze, the target editor, the web app's date range, reconciliation, loan terms, auto-assign) records its web-app steps for a browser session, as feature 001's recipes did
      Cases (`scenarios.test.ts`): every new recipe has an id, a question naming its research row, and readings; none names a plan other than the Lab's; amounts are synthetic
- [x] T006 Run the recipes through the public API with the owner's token from `local-data/.env`, never printed
      Outcome 2026-12-12: nothing to run. T005 found that every recipe, L-80 to L-90, needs the web app, so all of them go to T007.
- [x] T007 Run the web-app recipes in the Lab plan through the browser, read every reading back, and record each verdict in docs/ynab-reference.md (synthetic numbers only). Where a verdict differs from its hypothesis, correct the spec's scenario, research.md and the data model in the same commit, citing the Lab id. A case YNAB cannot be made to show is recorded untested, with the reason
      Outcome 2026-12-12: all eleven ran; verdicts are rows L-80 to L-90 and register rows YR-39 to YR-50 in docs/ynab-reference.md, with open conflicts C-11 (the interest basis against the real plans' entries) and C-12 (whether Update Balance's interest is a transaction the API lists; re-read on or after 2027-01-01). Corrected: yearly schedules step from the previous date (L-80); an estimate exists in a loan's first month on the balance before its first payment, and terms are keyed by month (L-84, L-89); a card's adjustment goes to Ready to Assign with feature 001's effect (L-82). Untested, with the reason: a card in credit (the web app reads a card's bank figure as owed) and the interest rounding (whole amounts).

---

## Phase 3: User Story 1 - Targets say what each category needs (Priority: P1) 🎯 MVP

**Goal**: every target kind and its figures as YNAB computes them (FR-008 to FR-012).

**Independent Test**: build facts in memory and compare `targetFigures` and `costToBeMe` with
each scenario.

- [x] T008 [US1] Add `setTarget` and `removeTarget` with the editor's refusals in `packages/domain/src/actions/targets.ts`
      Fields: data-model.md Target.kind, Target.amount, Target.cadence, Target.cadenceFrequency, Target.day, Target.dueDate, Target.wholeAmount, Target.createdOn (the creation-month keep-or-reset rule of research R2, L-85)
      Cases (`targets.test.ts`): US1-AS10; FR-012 each refusal in research R2 with `target.invalid` or `target.category`; a yearly target without a date refused for a person, kept for the migration actor; R2 an edit that keeps the cadence and amount keeps the creation month, any other resets it; removeTarget deletes its snoozes; a replay by operation id applies nothing
- [x] T009 [US1] Compute a target's period, due date and months left in `packages/domain/src/engine/targets.ts`
      Cases (`targets.test.ts`): US1-AS2, a yearly 600 due in December created in January has C = 12 in January; US1-AS4, custom 300 every 6 months, C = 6 at the period's start; R3 a repeating target's due date moves by whole cadence steps; `EC:due date passed`, C ≤ 0 asks for nothing
- [x] T010 [US1] Compute funded, left, need and underfunded for needed-for-spending and balance targets in `packages/domain/src/engine/targets.ts`
      Cases (`targets.test.ts`): US1-AS1, set aside another 600 with 200 left over needs 600, refill up to needs 400; US1-AS5, balance by date spreads the rest over the months left; US1-AS8, the apps' underfunded in a future month ignores earlier funding while the API's does not; R3 the overspent negative-assign branch; `EC:refill on an overspent category` (L-88); FR-009 both underfunded figures
- [x] T011 [US1] Compute weekly targets in `packages/domain/src/engine/targets.ts`
      Cases (`targets.test.ts`): US1-AS3, 25 on Mondays needs 100 in a four-Monday month and 125 in a five-Monday month
- [x] T012 [US1] Compute percentage complete, expected completion and the creation-month gate in `packages/domain/src/engine/targets.ts`
      Cases (`targets.test.ts`): US1-AS5, 400 of 1,000 is 40% and asks for nothing undated; expected completion ceil(left / assigned); US1-AS9, every figure 0 before the creation month; a zero denominator gives 0%
- [x] T013 [US1] Compute monthly savings, card and debt payment targets in `packages/domain/src/engine/targets.ts`
      Cases (`targets.test.ts`): US1-AS7, a card's specific monthly amount is met whatever the balance; pay-off by date targets the card's debt at the month's end; US6-AS4, a debt target needs its payment amount
- [x] T014 [US1] Add `snoozeTarget` and the snooze's effect in `packages/domain/src/actions/targets.ts` and `packages/domain/src/engine/targets.ts`
      Field: data-model.md TargetSnooze.month
      Cases (`targets.test.ts`): US1-AS6; FR-010 refused outside the current month, on a card target, and when the target is not valid that month (`target.snooze`); the target part of underfunded is 0 while overspending still counts (L-87); next month asks again
- [x] T015 [US1] Compute the month's total of targets and record expected income in `packages/domain/src/engine/costToBeMe.ts` and `packages/domain/src/actions/targets.ts`
      Field: data-model.md ExpectedIncome.amount
      Cases (`costToBeMe.test.ts`): FR-011, a monthly refill counts its full amount, a weekly one amount × weekdays, any other its need; snoozed targets still count; hidden categories and targets created later do not; next month's total is given only when higher; expected income never changes Ready to Assign
- [x] T016 Close US1 with review

---

## Phase 4: User Story 2 - Scheduled transactions arrive on their date (Priority: P1)

**Goal**: schedules, their dates, upcoming figures and entry (FR-003 to FR-007).

**Independent Test**: build schedules in memory, advance today, and compare dates, upcoming
figures and entered transactions with each scenario.

- [x] T017 [US2] Add `createScheduledTransaction`, `updateScheduledTransaction` and `deleteScheduledTransaction` in `packages/domain/src/actions/schedules.ts`
      Fields: data-model.md ScheduledTransaction.dateNext, ScheduledTransaction.accountId, ScheduledSubtransaction.amount
      Cases (`schedules.test.ts`): FR-003 every field and frequency; US2-AS6, a next date outside the accepted range is refused with `schedule.date` (L-86); a closed account is refused with `schedule.closedAccount`; parts must sum to the amount (`split.sum`); transfers follow feature 001's `transfer.category`; US2-AS5, an edit changes only future occurrences; a deletion keeps entered transactions
- [x] T018 [US2] Compute `nextDate` and `occurrences` for the 13 frequencies in `packages/domain/src/engine/schedules.ts`
      Cases (`schedules.test.ts`): US2-AS1, twice a month from the 5th gives the 5th and 20th; an anchor on the 20th gives the 5th and 20th; an anchor on the 31st gives the 16th and the month's last day; US2-AS2, monthly on the 31st falls on the 30th and returns to the 31st; daily, weekly, every other week, every 4 weeks; every other month to every other year; never gives one date; `EC:29 February` gives the 28th from the first common year and stays there; yearly and every other year step from the previous date (L-80)
- [x] T019 [US2] Compute upcoming figures in `packages/domain/src/engine/schedules.ts`
      Cases (`schedules.test.ts`): US2-AS3, 80 next week changes no figure and shows 80 upcoming with count 1 and its first date; a split spreads by part; occurrences after the month's end are not counted; FR-005 a schedule changes no figure before its date
- [x] T020 [US2] Add `dueOccurrences` and `enterScheduledOccurrence` in `packages/domain/src/engine/schedules.ts` and `packages/domain/src/actions/schedules.ts`
      Field: data-model.md ScheduledTransaction.dateNext
      Cases (`schedules.test.ts`): US2-AS4, entered uncleared and awaiting approval, cleared in a cash account, approved in a loan account; a never schedule ends; US2-AS5, enter now dates it today and approves it; FR-006 a hidden category leaves it uncategorized; an occurrence more than 12 months overdue is skipped and the schedule advances; none in a closed account; `schedule.stale` when the date is not `dateNext`; a replay applies nothing; `EC:awaiting approval` counts in figures (L-81); `EC:scheduled transfer and split` follow feature 001's rules once entered
- [x] T021 Close US2 with review

---

## Phase 5: User Story 4 - Ready to Assign and available explained line by line (Priority: P2)

**Goal**: the two breakdowns (FR-001, FR-002).

**Independent Test**: for generated plans, the lines add up to `monthFigures`' totals.

- [x] T022 [US4] Compute `readyToAssignBreakdown` in `packages/domain/src/engine/breakdowns.ts`
      Cases (`breakdowns.test.ts`): US4-AS1 every line; US4-AS2, a zero line marked as not applying; assigned in future counts min(this month's total, later assigned) only while both are positive (R13); property, the lines add up to Ready to Assign for generated plans (SC-004)
- [x] T023 [US4] Compute `availableBreakdown` in `packages/domain/src/engine/breakdowns.ts`
      Cases (`breakdowns.test.ts`): US4-AS3; cash left over is the previous available only if positive; a card payment category shows activity in place of the spending lines; property, the lines add up to available (SC-004)
- [x] T024 Close US4 with review

---

## Phase 6: User Story 3 - Auto-assign proposes what YNAB would (Priority: P2)

**Goal**: every option's proposal, its order and caps, apply and undo (FR-013 to FR-016).

**Independent Test**: build facts with targets, schedules, overspending and history, and
compare each option's proposal with each scenario.

- [x] T025 [US3] Compute `categoryAverages` in `packages/domain/src/engine/averages.ts`
      Cases (`averages.test.ts`): US3-AS3 and US7-AS3, first used in month 2, month 4 averages months 2 and 3; at most the last 12 months; empty months in the divisor; half away from zero to the step; a card payment category averages payments and has zero spent and assigned averages
- [x] T026 [US3] Compute the proposals other than underfunded in `packages/domain/src/engine/autoAssign.ts`
      Cases (`autoAssign.test.ts`): US3-AS4 each of assigned last month, spent last month, average assigned, average spent, reset available, reset assigned; reduce overfunding never leaves available after upcoming outflows below zero; US3-AS6, paid last month and average paid on a card category; SC-006 each option's proposal equals YNAB's in L-90
- [x] T027 [US3] Compute the underfunded proposal, its order and caps in `packages/domain/src/engine/autoAssign.ts`
      Cases (`autoAssign.test.ts`): US3-AS1, 100 available against 150 underfunded assigns 100 in the Clarifications' order, the last entry partly; US3-AS2, a selection funds in full past Ready to Assign; a weekly target is one entry per remaining week; a snoozed target adds only overspending and upcoming; hidden categories are skipped (`EC:auto-assign`); SC-006 the order and partial last entry equal YNAB's in L-90
- [x] T028 [US3] Add `applyAutoAssign` and `undoAutoAssign` in `packages/domain/src/actions/auto-assign.ts`
      Cases (`auto-assign.test.ts`): FR-015, one MoneyMovementGroup with the option's source; US3-AS5, undo reverses every assignment as a new group; `autoAssign.changed` when a category changed since; `autoAssign.empty`; a replay applies nothing
- [x] T029 Close US3 with review

---

## Phase 7: User Story 5 - Reconcile an account with the bank (Priority: P2)

**Goal**: reconciliation and the loan balance update (FR-021, FR-022).

**Independent Test**: reconcile in-memory accounts and compare states, balances and Ready to
Assign with each scenario.

- [x] T030 [US5] Compute `reconciliationAdjustment` and add `reconcileAccount` in `packages/domain/src/engine/reconciliation.ts` and `packages/domain/src/actions/reconciliation.ts`
      Cases (`reconciliation.test.ts`): US5-AS1, cleared become reconciled and uncleared stay; US5-AS2, a 10 inflow adjustment raises Ready to Assign by 10, dated today, reconciled, with YNAB's payee; a tracking account's adjustment has no category; US5-AS3, a card in debt: categorised to Ready to Assign, Ready to Assign unchanged (L-82); a card 20 in credit reconciled against 25: a +5 adjustment raises Ready to Assign by 5 (L-97); FR-021, a lone zero starting balance dated today takes the difference (L-82); `EC:reconcile twice` adds nothing the second time (L-83); `reconcile.account` on a loan
- [x] T031 [US5] Add `updateLoanBalance` and the reconciled lock in `packages/domain/src/actions/reconciliation.ts` and `packages/domain/src/actions/transactions.ts` (T034 adds its interest and escrow entries)
      Cases (`reconciliation.test.ts`): FR-021, measured against the working balance, with no category, and every transaction, uncleared included, becomes reconciled; US5-AS4, no Action sets a reconciled transaction back to cleared or uncleared; `reconcile.account` on a non-loan
- [x] T032 Close US5 with review

---

## Phase 8: User Story 6 - Loans accrue interest and project their payoff (Priority: P3)

**Goal**: loan terms, monthly interest and escrow, and the payoff projection (FR-018 to
FR-020).

**Independent Test**: record payments and balance updates on in-memory loans and compare
estimates, written entries and the projection with each scenario.

- [x] T033 [US6] Add `setLoanTerms` and the term in effect on a date in `packages/domain/src/actions/accounts.ts` and `packages/domain/src/engine/loans.ts`
      Cases (`loans.test.ts`): FR-018, terms keyed by the month they apply from; a change made in a month replaces that month's entry and applies to the whole month (`EC:terms change mid-month`, L-89); the latest entry not after the month's first day wins
- [x] T034 [US6] Compute `loanInterest` (the month's estimate) and write unwritten estimates in `updateLoanBalance`, in `packages/domain/src/engine/loans.ts` and `packages/domain/src/actions/reconciliation.ts`
      Cases (`loans.test.ts`, `reconciliation.test.ts`): US6-AS1, 10,000 at 12% estimates 100 for a month with a payment and recording it writes nothing; the formula per L-84's verdict; US6-AS2, 0 before the month's first payment, and 100 on a loan opened this month at 10,000 and 12% once paid; escrow beside interest (L-84); FR-021, a rate changed in the same update still leaves the balance at the lender's figure (YR-49); US6-AS5, a balance update writes one reconciled interest entry per unwritten month dated its first day (or the starting balance's date), and escrow when set, before the adjustment; a month already written gets none; a replay writes nothing
- [x] T035 [US6] Compute `loanPayoff` and `paymentForPayoffDate` in `packages/domain/src/engine/loans.ts`
      Cases (`loans.test.ts`): US6-AS3, months and date for a payment, net of escrow (L-84: 40, 39 and 52 months; 13 for 1,000 at 6% paying 100 with 20 escrow); a larger payment and a one-time extra give the earlier date and the interest saved; a payment equal to or below the first month's interest is "never"; the payment for a date is the exact closed form rounded up to the step, and paying it reaches zero by that date
- [x] T036 Close US6 with review

---

## Phase 9: User Story 7 - Averages and Age of Money (Priority: P3)

**Goal**: Age of Money per month (FR-017). Averages were built in T025, where auto-assign
first needs them.

**Independent Test**: build in-memory plans and compare each month's Age of Money with each
scenario.

- [x] T037 [US7] Compute `ageOfMoney` in `packages/domain/src/engine/ageOfMoney.ts`
      Cases (`ageOfMoney.test.ts`): US7-AS1, none with ten or fewer outflows that drew from income; US7-AS2, the rounded mean of the last ten amount-weighted ages; transfers and card payments are outflows, a transfer between budget accounts is not income; same-day ties follow entry order; `EC:outflow exceeds the pool`; a month with no outflow keeps the previous figure
- [x] T038 Close US7 with review

---

## Phase 10: User Story 8 - The migration brings targets, schedules and loans across (Priority: P1)

**Goal**: carry targets, snoozes and schedules, and reconcile YNAB's published figures (FR-023,
FR-024).

**Independent Test**: migrate a fake YNAB plan twice; reconcile it against fake YNAB months.

- [x] T039 [US8] Map targets and snoozes in `packages/ynab-migration/src/map.ts`
      Fields: data-model.md Target.kind, Target.amount, Target.cadence, Target.cadenceFrequency, Target.day, Target.dueDate, Target.wholeAmount, Target.createdOn, TargetSnooze.month
      Cases (`map.test.ts`): each `goal_type` and cadence maps per research R2 and R11; `goal_snoozed_at` gives the snooze's month; a card's pay-off target keeps `goal_target`; YNAB's starter target with `goal_target` 0 and no `goal_creation_month` (Lab L-96) is mapped as YNAB counts it, settled in the Lab first; a target removed or a snooze cleared in YNAB is removed on a rerun; SC-002 and US8-AS2 a rerun applies nothing, and a changed target applies only that change
- [x] T040 [US8] Read and map schedules in `packages/ynab-migration/src/ynab-client.ts` and `packages/ynab-migration/src/map.ts`
      Cases (`map.test.ts`, `ynab-client.test.ts`): every frequency and its parts with YNAB's ids; YNAB's `date_first` and `date_next` kept as given; a schedule deleted in YNAB is deleted; SC-002 and US8-AS2 a rerun applies nothing, and a changed schedule applies only that change; a migrated loan's interest and escrow entries arrive as facts and a rerun writes none
- [x] T041 [US8] Compare YNAB's published figures in `packages/ynab-migration/src/reconcile.ts` (from the plan read, with no month requests and no cache: research R11)
      Cases (`reconcile.test.ts`, fake API): US8-AS1; FR-024, each of `goal_target_date`, `goal_months_to_budget`, `goal_under_funded`, `goal_overall_funded`, `goal_overall_left`, `goal_percentage_complete`, `date_next` and `age_of_money` is reported per month, category or schedule when it differs; a loan's YNAB balance is compared with the engine's estimates added (R11, L-84); the request count is printed before any call; an unchanged plan reuses the cache at the cost of the months list's delta request
- [x] T042 [US8] Extend the local-only parity check in `packages/ynab-migration/src/parity/compare.ts` to the figures YNAB's API does not publish: need this month, expected completion, upcoming figures and averages (research R11)
      Cases (`parity/compare.test.ts`, synthetic payload): each figure's mismatch is reported with both values; output goes only to the terminal or `local-data/` (constitution VII)
- [x] T043 [US8] Migrate and reconcile both real plans (owner's token, local only, each plan in its own hour); fix every difference at its root cause with a regression case, or record a YNAB rule the Lab must settle; run the parity check against the independent analysis's dataset; for every month of both plans assert the breakdowns add up (SC-004); confirm loan balances, interest entries and minimum payments equal YNAB's (US6). US8-AS1, SC-001, SC-002
      Done 2026-12-20: active plan 0 differences (export of 2026-12-20, knowledge 11395);
      archived plan 0 but Age of Money June 2026 on (8 months, C-21, kept ours: YNAB's stored
      figures it never recomputed); breakdowns add up in all 69 months (56 + 13, 4,482
      category-months); parity dataset 10 of 10 Age of Money months, every figure 0 differences;
      loans: estimate on the month's opening balance, half up to the cent (Lab L-103), reruns
      change nothing.
- [x] T044 Close US8 with review
      Review 2026-12-20 (diff 54647e1..e5225fa): F1 MEDIUM, a loan opened without YNAB's
      Starting Balance payee had no interest in its first month: fixed (6d8b10a); its re-check
      found a same-day payment taken for the opening on random ids: fixed (cc5196f), re-checked
      clean. F2-F5 spec, register and citation drift: fixed (3b940a6, cc5196f). F6 LOW, Money
      subtracted outside the money module: fixed. Closed with reason: a same-day escrow or
      interest entry sorting before an opening with no Starting Balance payee, unreachable (app
      ids carry entry order, migrated loans carry that payee; not new). AS1 met but for C-21's
      8 Age of Money months on the archived plan, kept ours by the owner. After the close
      (2026-12-20): those were stale figures; once an edit made YNAB recalculate, the archived
      plan reconciles with 0 differences (C-21 settled), so AS1 is met in full.

---

## Phase 11: Polish & Cross-Cutting Concerns

- [x] T045 Add timing tests (tag `bench`) for every new Function on one month of a 6,000-transaction synthetic plan with 40 schedules, and Age of Money over all its months, each under 1 s, in `packages/domain/src/engine/engine.bench.test.ts`
- [x] T046 Validate quickstart.md end to end and correct anything a run contradicts, in `specs/002-engine-complete/quickstart.md`
- [x] T047 Move decisions later features must not reopen out of research.md before the PR: where YNAB's client code stands in the order of evidence (R0), and exact rational loan maths with no float (R9), as `docs/decisions/0007-*.md` and `0008-*.md` in MADR shape, linked from `CLAUDE.md`
- [x] T048 Close the feature
      2026-12-20: full checks green; converge found no gap. Whole-branch review, its fixes
      re-checked clean: HIGH 1, deletes a schedule or target still used failed in the store
      (b308ae1); MEDIUM 2, a migration re-run refused schedules in closed accounts (49e1306);
      MEDIUM 4, a split's transfer counted in Age of Money (a48b01b); MEDIUM 6, no auto-assign
      past the plan's last month (fa42066); LOW 8 to 11 fixed (citations, R8, the money
      module, the timing tests' work). Closed with reason: LOW 7, a next date is a fact of the
      entry history, checked on its sequence; LOW 3 and 5 pending in the Lab (owner's list, R7
      and R4).

---

## Dependencies & Execution Order

- **Foundational (T001–T004)** → **Lab (T005–T007)** → US1 → US2 → US4 → US3 → US5 → US6 → US7
  → US8 → Polish.
- T006 and T007 need the owner's token in `local-data/.env` and the logged-in YNAB web app;
  they write only to the Lab plan. A story whose cases wait on a Lab verdict (L-80 to L-90)
  starts once T007 records it; its other cases need only T001–T004.
- US3 needs US1 (targets' underfunded) and US2 (upcoming). US5 and US6 need only the
  foundation. US8 needs every other story, and T043 needs the owner's token.

## Parallel Opportunities

- Foundational: T001 and T002 are independent of each other and of T003–T004.
- Inside each story: none (feature-cadence: one slice at a time, in order).

## Implementation Strategy

1. **MVP = US1**: targets are the figure the household uses most (78 categories).
2. Then schedules (US2), which auto-assign needs, the breakdowns (US4), auto-assign (US3),
   reconciliation (US5), loans (US6) and Age of Money (US7).
3. US8 proves every story against both real plans; the feature is done when its
   reconciliation reports 0 differences (SC-001).
4. Every story closes with its review before the next begins; the feature closes with the
   full checks, converge, and one whole-branch review.
