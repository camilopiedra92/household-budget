---
description: "Tasks for feature 001: budget foundation"
---

# Tasks: Budget Foundation — Plan Model, Budgeting Rules and YNAB Migration

**Input**: Design documents from `/specs/001-budget-foundation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: logic gets tests, written first, one case at a time (constitution VI, feature-cadence
preset). Each task names the cases it covers and their test file. Tests sit beside their code
as `*.test.ts`.

**Case ids**:

- `USn-ASm`: User Story n, Acceptance Scenario m (spec.md).
- `EC:<name>`: an Edge Case bullet in spec.md.
- `FR-nnn` / `SC-nnn`: spec requirements and success criteria.
- `H1`…`H6`: research.md R8.
- `YR-n` / `C-n`: a row or an open conflict in docs/ynab-reference.md.

**Order**: phases follow the spec's priorities: US1 (P1) → US4 (P2) → US3 (P3) → US2 (P4).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies). Never used inside a story.
- **[Story]**: The user story the task belongs to.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: the workspace, the toolchain and the one check command (research R4, R11).

- [x] T001 Create the pnpm workspace root: `package.json` (scripts `check`, `check:fast`, `migrate`, `reconcile`, `ynab-snapshot`, `ynab-lab`; no `packageManager` field), `pnpm-workspace.yaml` (`packages/*`), `mise.toml` (node 26), `.gitignore` (`local-data/`, `node_modules/`, `dist/`, `coverage/`), and the empty packages `packages/domain`, `packages/store`, `packages/ynab-lab`, `packages/ynab-migration`, each with its own `package.json` and `src/`
- [x] T002 Configure TypeScript 6.0.3 in strict mode in one root `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`), type-checked with `tsc --noEmit`: nothing is compiled, because Node 26 runs the TypeScript sources directly
- [x] T003 Configure ESLint 10, type-aware typescript-eslint 8.75 and Prettier 3.10 in `eslint.config.ts` and `.prettierrc.json`. Add the purity rule for `packages/domain/**` (`no-restricted-imports` for `node:*`, `fs`, `path`, `crypto`, `@electric-sql/*`, `drizzle-orm`, `ynab`; `no-restricted-globals`/`no-restricted-properties` for `Date`, `fetch`, `Math.random`, `crypto`, `process`)
      Also enable `@typescript-eslint/ban-ts-comment` (a description is required) and `@eslint-community/eslint-comments/require-description`, so an escape hatch without its reason fails (constitution IX)
      Cases (`eslint.config.test.ts`): constitution IV, a domain file importing `node:fs` fails lint; a domain file calling `Date.now()` fails lint; the same code under `packages/store` passes; constitution IX, an `eslint-disable` or `@ts-expect-error` without a description fails lint, and one with a description passes
- [x] T004 Configure Vitest 5.1 (workspace projects for the three packages) and fast-check 4.11 in `vitest.config.ts`. `check` runs `prettier --check`, `eslint`, `tsc -b` and `vitest run`; `check:fast` excludes the benchmark (tag `bench`)
- [x] T005 [P] Add CI in `.github/workflows/ci.yml`: mise-installed node, `pnpm install --frozen-lockfile`, `pnpm check`, and gitleaks over the full history (FR-026, constitution VII)
- [x] T006 [P] Add a `## Commands` section to `CLAUDE.md` naming `pnpm check` (what CI runs) and `pnpm check:fast`, plus a `## Where things live` line for `local-data/` (never committed)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: money, time, the ontology, the store and the Action machinery that every story
uses.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete, with one
exception: US1 needs only T007–T012 (see Dependencies).

- [x] T007 Implement `Money` (branded safe-integer milliunits; `add`, `sub`, `neg`, `sum`, `MoneyOverflow` naming its context) in `packages/domain/src/money/money.ts`
      Cases (`money.test.ts`): FR-008; R2 an addition beyond ±(2^53−1) throws `MoneyOverflow`; `EC:edge amounts` 10^13 milliunits sums exactly; constitution I, a non-integer input is rejected at entry
- [x] T008 Implement `allocate(total, weights)` with largest-remainder allocation in `packages/domain/src/money/allocate.ts`
      Cases (`allocate.test.ts`): R2 property, the parts always sum to the total; with total and weights up to 10^13 milliunits, every part equals the largest-remainder share computed with bigint intermediates (products reach about 10^26, far beyond 2^53); ties resolve deterministically by index; a negative total allocates with the same guarantee
- [x] T009 Implement plan precision (`stepOf(currencyDecimals)`, `fitsStep`) and exact text-to-milliunit parsing (symbol, separators and position given as a format; no floating point) in `packages/domain/src/money/precision.ts` and `packages/domain/src/money/parse.ts`, per data-model.md `Plan.currencyDecimals`
      Cases (`precision.test.ts`, `parse.test.ts`): US4-AS1, 10.50 does not fit 0 decimals and 10.505 does not fit 2; FR-002, a multiple of the step fits; contracts/migration-cli CSV rule, `$238243.10` parses to 238243100 and `-$5.00` to −5000; a malformed value is an error, never a number
- [x] T010 Implement `IsoDate` and `YearMonth` (parse, compare, `monthOf`, `addMonths`, `monthsBetween`) in `packages/domain/src/time/time.ts` (research R3)
      Cases (`time.test.ts`): `addMonths('2026-12', 1)` is `2027-01`; `monthOf('2026-02-28')` is `2026-02`; an invalid date (`2026-02-30`) is rejected; ordering of dates is lexicographic
- [x] T011 Implement the ontology field builders (`f.id`, `f.text`, `f.bool`, `f.int`, `f.money`, `f.date`, `f.month`, `f.enum`, `f.ref`, `f.json`, optional variants), each carrying a Zod 4.6 validator and a column spec, in `packages/domain/src/ontology/fields.ts` (research R5)
      Cases (`fields.test.ts`): each builder accepts a valid value and rejects an invalid one; `f.money` rejects a non-safe-integer; `f.ref` records its target type; an optional field accepts absence
- [x] T012 Declare the Object Types and Link Types in `packages/domain/src/ontology/objects.ts`, field for field from data-model.md: - `Person.id`, `Person.displayName` - `Plan.id`, `Plan.name`, `currency`, `currencyDecimals`, `currencyFormat`, `dateFormat`, `flagNames`, `timeZone`, `firstMonth`, `ownerId` - `PlanMember.planId`, `personId` - `Account.id`, `Account.planId`, `Account.name`, `type`, `onBudget`, `closed`, `note`, `lastReconciledAt`, `loanDetails` - `CategoryGroup.id`, `CategoryGroup.planId`, `CategoryGroup.name`, `kind`, `hidden`, `sortOrder` - `Category.id`, `Category.planId`, `Category.groupId`, `Category.name`, `kind`, `linkedAccountId`, `hidden`, `sortOrder`, `note` - `Payee.id`, `Payee.planId`, `Payee.name`, `Payee.transferAccountId`, `Payee.hidden` - `Transaction.id`, `Transaction.planId`, `Transaction.accountId`, `date`, `amount`, `payeeId`, `categoryId`, `transferAccountId`, `transferTransactionId`, `cleared`, `approved`, `flagColor`, `debtTransactionType`, `memo` - `Subtransaction.id`, `Subtransaction.transactionId`, `amount`, `categoryId`, `transferAccountId`, `transferTransactionId`, `payeeId`, `memo` - `Assignment.planId`, `Assignment.categoryId`, `month`, `amount` - `MoneyMovement.id`, `MoneyMovement.planId`, `MoneyMovement.month`, `fromCategoryId`, `toCategoryId`, `amount`, `movedAt`, `source`, `note`, `groupId`, `performedBy` - `MoneyMovementGroup.id`, `MoneyMovementGroup.planId`, `month`, `note`, `createdAt`, `performedBy` - `MonthNote.planId`, `MonthNote.month`, `MonthNote.note` - `Operation.id`, `Operation.planId`, `action`, `actor`, `input`, `changes`, `appliedAt` - `MigrationSource.planId`, `MigrationSource.ynabPlanId`, `serverKnowledge`, `lastRunAt`

      Cases (`objects.test.ts`): `Account.type` accepts exactly the 13 listed types and `onBudget` follows from type; `CategoryGroup.kind` and `Category.kind` accept only their enums; `Transaction.cleared` and `flagColor` accept only their enums; `MoneyMovement.amount` must be > 0

- [x] T013 Derive the Drizzle 0.45.4 tables from the ontology in `packages/store/src/schema.ts`; configure drizzle-kit 0.31.11 in `packages/store/drizzle.config.ts`; generate and commit the first SQL migration in `packages/store/drizzle/`. Constraints: primary keys; foreign keys within a plan; unique (`Assignment.planId`, `categoryId`, `month`); `BIGINT` for every money field; no column for a derived figure (constitution II)
      Cases (`schema.test.ts`, on PGlite 0.6.3): every ontology field has exactly one column of the mapped type; every `f.money` column is `bigint`; migrating an empty database then re-running the migration is a no-op; a CI step regenerates the migration and fails on any diff (constitution III)
- [x] T014 Implement the Action machinery in `packages/domain/src/actions/define.ts` and `packages/domain/src/actions/errors.ts`: `defineAction({ name, input, preconditions, apply })`; the `Result` envelope and the stable error codes of contracts/actions.md
      Cases (`define.test.ts`): invalid input returns a Zod-derived error and no changes; a failing precondition returns its code and no changes; `apply` runs only after every precondition passes
- [x] T015 Implement `applyAction` / `applyBatch` in `packages/store/src/apply.ts`. Each runs in one transaction that locks the plan row, checks for a prior `Operation.id`, runs the preconditions against loaded facts, writes the changes, and writes an Operation with `Operation.changes` holding the prior rows of updated and deleted facts (data-model.md)
      Cases (`apply.test.ts`, PGlite): FR-019, a refused Action stores nothing; US4-AS5 / FR-020, the same operation id twice stores once and returns the first result; FR-021, the Operation row holds actor, input and the prior state of an updated row; US2-AS5 / FR-024, a batch whose fifth Action fails leaves every table as before; FR-021a, a second batch on the same plan waits for the first to commit
- [x] T016 Implement `loadPlanFacts(planId)` in `packages/store/src/load.ts`, returning the engine's input shape
      Cases (`load.test.ts`, PGlite): FR-004, facts of another plan are never returned; an empty plan loads with its system categories
- [x] T017 Implement `createPlan` in `packages/domain/src/actions/plan.ts`: the plan (data-model.md `Plan.currencyDecimals`, `Plan.timeZone`, `Plan.firstMonth`) plus the internal group with exactly one `readyToAssignInflow` and one `uncategorized` category (data-model.md `Category.kind`)
      Cases (`plan.test.ts`): FR-001, one person creates two plans; FR-002, `currencyDecimals` outside 0–3 is refused; a new plan defaults `currencyDecimals` to the ISO 4217 minor unit; an unknown IANA zone is refused

**Checkpoint**: Foundation ready.

---

## Phase 2b: YNAB behaviour lab (blocks the engine rules of US1)

**Purpose**: settle every open conflict in docs/ynab-reference.md against real YNAB before
the engine encodes it (constitution VI, research R13). The lab is its own package because it
**writes** to YNAB, and only to the household's dedicated "Lab" plan; the migration never
writes (FR-027).

- [x] T017a Create `packages/ynab-lab` with a minimal YNAB public-API client over the `ynab` 5.1.0 SDK in `packages/ynab-lab/src/client.ts`. It reads the token and the lab plan id from `local-data/.env`, and every write goes through one guard that refuses any plan id other than the configured lab
      Cases (`client.test.ts`, fake fetch): a write to a plan other than the lab is refused before any request; the token never appears in errors or logs; a 429 surfaces its retry time
- [x] T017b Implement the scenario runner in `packages/ynab-lab/src/runner.ts`, with every recipe of docs/ynab-reference.md "Lab scenarios" as typed data in `packages/ynab-lab/src/scenarios.ts` (recipe, readings, expected verdict or `pending`). Each scenario runs alone: it deletes the previous scenario's transactions and resets assignments first, then performs its steps and takes every reading twice, a few seconds apart, keeping it only if both agree. The `pnpm ynab-lab` command prints each reading and compares it with the recorded verdict
      Cases (`runner.test.ts`, fake API): the clean-up removes earlier transactions and zeroes assignments; two disagreeing readings are reported as unstable, not as a verdict; a recorded verdict that the fake API no longer gives fails with both values; a `pending` scenario prints its readings without failing
- [x] T017c Run `pnpm ynab-lab` against the Lab plan (owner's token, local only). Record every verdict (L-1 to L-11 and C-9) in docs/ynab-reference.md, with readings as synthetic lab numbers only. Correct research R8 (H2, H3, H3b, H4, H5, H6) and the spec's acceptance scenarios where YNAB disagrees, each correction citing its scenario. Mark each conflict settled or, if YNAB cannot be made to show the case, untested with the reason

---

## Phase 3: User Story 1 - Budgeting rules compute YNAB's numbers (Priority: P1) 🎯 MVP

**Goal**: the pure engine derives every figure YNAB shows from facts (FR-007 to FR-018).

**Independent Test**: build facts in memory and compare `monthFigures` / `accountBalances` with
each cited scenario.

- [x] T018 [US1] Compute the month range and rollover (H1, research R8 Range) in `packages/domain/src/engine/monthFigures.ts`
      Cases (`monthFigures.test.ts`): FR-009, FR-008; `EC:hidden categories`, a hidden category's history still counts; US1-AS8, 100 left rolls into next month; `EC:empty plan`, figures run from `firstMonth` to today's month, all 0; `EC:month with no facts`, balances carry forward; the range extends to the last month with a non-zero assignment
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T019 [US1] Compute cash and credit overspending and the deduction from next month (H2/H3, YR-35) in `packages/domain/src/engine/monthFigures.ts`, the credit part from `creditCards.ts` (one per-card, per-date pass yields both the payment movements and the credit overspending)
      Cases (`creditCards.test.ts`, US1-AS3 in `readyToAssign.test.ts`): US1-AS3, −50 shown, reset to 0, next Ready to Assign −50; US1-AS13, 50 cash + 20 credit, so cash 50, credit 20, red; US1-AS15 (Lab L-1): card ends in credit, so cash overspending 30 and the payment category unchanged; US1-AS16 (Lab L-12): Uncategorized −30 of which 20 cash, next Ready to Assign −50; US1-AS17 (L-24, L-25): on one date the funded outflow takes the card's credit first, whatever the entry order; L-26: funded first, not larger first; US1-AS18 (L-27): on separate dates each outflow uses the card's balance on its own date; L-13, L-15, L-23, L-28 as further cases; FR-013, each overspent category reports its kind; extend T026's conservation property and benchmark to plans with cards (`invariants.test.ts`: conservation with cards, and a fully funded card's payment category equals its debt)
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T020 [US1] Compute Ready to Assign (H5) in `packages/domain/src/engine/readyToAssign.ts`
      Cases (`readyToAssign.test.ts`): FR-010, H5 `availableToBudget − fundedInFuture`; an inflow of 100 to Ready to Assign on a credit card raises Ready to Assign by 100 and leaves the payment category unchanged; US1-AS4, 1,000 in with 600 + 300 assigned shows 100; US1-AS14, this month 0 with the future month negative; `EC:future assignments`, negative in every month whose availableToBudget is negative; H5 (C-3, primary hypothesis), a split part and a negative amount categorised to Ready to Assign count, signed; US1-AS7, moving money leaves Ready to Assign unchanged; `EC:Ready to Assign negative`, not clamped; `EC:no category` on a cash account lowers next month's Ready to Assign
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T021 [US1] Compute credit card funding and payment-category activity (H2/H3 per card and date, YR-35; H3b; H4) in `packages/domain/src/engine/creditCards.ts`
      Cases (`creditCards.test.ts`): FR-011; US1-AS1, 80 funded moves to the payment category; US1-AS2, 20 funded, 60 credit overspending, next month 0, Ready to Assign unchanged; US1-AS9, a payment reduces the payment category and no spending category; US1-AS10, a refund returns 40; `EC:already overspent`, nothing funded; `EC:starting debt`, the payment category starts empty; `EC:payment beyond available`, the payment category goes negative and starts next month at 0 without lowering Ready to Assign (C-2, primary hypothesis); H3b, two cards in one category-month are funded in proportion to their credit outflows, and the parts sum exactly (`allocate`); a refund lowers the payment category only by the debt it pays down (L-4, L-14, L-17), and only after its own date's spending (L-13 −30 against L-28 0); US1-AS16, −20; US1-AS17, −10; US1-AS18, +20 (L-27); L-29, 0; FR-006, a line-of-credit purchase behaves as a credit card purchase
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T022 [US1] Apply splits and transfers to activity in `packages/domain/src/engine/activity.ts`
      Cases (`activity.test.ts`): FR-018 moves aside, FR-016; US1-AS6, a 300 split moves each category by its part; US1-AS11, a budget↔budget transfer changes no category; US1-AS12, a budget→loan transfer counts under its category; `EC:split part transfer`, a transfer part follows FR-015; `EC:inflow to a category`, raises that category's available, not Ready to Assign
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T023 [US1] Compute the Uncategorized category (H6) in `packages/domain/src/engine/monthFigures.ts`
      Cases (`monthFigures.test.ts`): `EC:no category`, the amount is Uncategorized activity on budget accounts (split parts included) and rolls over by H1. Its effect on Ready to Assign is a T020 case for cash accounts and a T019 case for cards (C-5, C-10)
      Every rule in this task carries a comment citing the YNAB support article it implements (constitution IV). Where no article covers it, the comment cites its docs/ynab-reference.md row (`YR-n`, or `C-n` while open), and later the oracle comparison that settled it (SC-005).
- [x] T024 [US1] Compute account balances in `packages/domain/src/engine/accountBalances.ts`
      Cases (`accountBalances.test.ts`): FR-012, cleared includes reconciled, uncleared separate, total = both; balances as of a date exclude later transactions; FR-005, a loan balance is the sum of its transactions; tracking accounts are computed the same way
- [x] T025 [US1] Guard derived sums in `packages/domain/src/engine/monthFigures.ts` and `accountBalances.ts`
      Cases (`overflow.test.ts`): `EC:edge amounts`, a sum leaving the safe range throws `MoneyOverflow` naming the category or account; 10^13 milliunits computes exactly
- [x] T026 [US1] Add the money-conservation property and the performance benchmark in `packages/domain/src/engine/invariants.test.ts` and `packages/domain/src/engine/monthFigures.bench.test.ts`
      Cases: R8 invariant as written there (payment categories excluded, availableToBudget), for generated plans; SC-007, 6,000 transactions over 48 months, 13 accounts and 100 categories: median of 20 runs after one warm-up under 1 s (tag `bench`)
- [x] T026b [US1] Add a local-only parity check of the engine against the independent analysis's dataset (`~/Development/ynab_info/evidence/data/`, docs/ynab-reference.md). Node I/O lives in `packages/ynab-migration/scripts/parity-ynab-info.ts`, the pure payload→facts mapper in `packages/ynab-migration/src/parity/map.ts`, and the comparison in `packages/ynab-migration/src/parity/compare.ts`. The mapper keeps only facts and drops `cash_amount`, `credit_amount` and every derived field (constitution II), so the check is not circular. The script compares cells (assigned, activity, available, cash/credit overspending), monthly Ready to Assign, payment-category activity and account balances. Output goes only to the terminal or `local-data/`, and the script never runs in CI (constitution VII). A mismatch is either fixed in the engine with a regression case, or recorded in docs/ynab-reference.md as the rule plus a synthetic reproduction, with no real names or amounts
      Cases (`parity/map.test.ts`, synthetic payload in the same shape): the mapper turns a two-month synthetic payload into facts whose engine figures equal the payload's derived values; derived fields in the payload never reach the facts; a seeded mismatch is reported with both values
- [x] T027 Close US1 with review
      Outcome 2026-12-12, two fix rounds, each re-checked by a fresh context:
      F1 HIGH (split-part transfers on cards were refused) fixed in 5fc33d5, Lab L-50 and L-51;
      F2 (same-date order) observed as L-52, cited, and pinned by a test in 294634a; F5 to F7
      fixed in d4b0230 (money helpers in parity, spec C-2 and the empty plan's months, AS7
      asserts available) and C-2's condition carried into the spec in 294634a. Closed without
      code: F3 (L-41 stays open in YR-10), F4 (needs the private dataset; not verifiable here),
      the invariants' payments-beyond-debt term (its order is observed by L-52; the generator
      has no splits).

---

## Phase 4: User Story 4 - Invalid facts are refused, never stored (Priority: P2)

**Goal**: every Action in contracts/actions.md, with its preconditions, applied through the
store.

**Independent Test**: submit each invalid fact and confirm the refusal code and unchanged
facts.

- [x] T028 [US4] Implement `createAccount`, `updateAccount` and `deleteAccount` in `packages/domain/src/actions/accounts.ts`: the transfer payee (data-model.md `Payee.transferAccountId`), the payment category for `creditCard`/`lineOfCredit` (data-model.md `Category.linkedAccountId`), and `Account.loanDetails` for loan types only
      Cases (`accounts.test.ts`): FR-006, a credit card and a line of credit each get exactly one payment category; FR-005, loan details on a checking account are refused; contracts/actions, `deleteAccount` removes its transfer payee, its payment category and that category's movements; `delete.referenced` while a transaction refers to the account; data-model.md `Account.name` unique among open accounts
- [x] T029 [US4] Implement the category group, category and payee Actions (create, update, delete) in `packages/domain/src/actions/categories.ts` and `packages/domain/src/actions/payees.ts`
      Cases (`categories.test.ts`, `payees.test.ts`): `EC:names`, a name with emoji and trailing space is kept byte for byte; FR-004 / US4-AS3, a category in another plan is refused as `ref.missing`, like a missing one (YA-15, amended 2026-12-12); `deleteCategory` keeps a tombstone and its MoneyMovement rows, and needs `reassignTo` while transactions use it (YR-30, amended 2026-12-12; the task's first text predates YR-30); `EC:category moved between groups`, history follows it
- [x] T030 [US4] Implement `recordTransaction` for single-category transactions in `packages/domain/src/actions/transactions.ts`, per data-model.md `Transaction.date`, `Transaction.amount`, `Transaction.cleared`, `Transaction.flagColor`
      Cases (`transactions.test.ts`): US4-AS1, off-step amount gives `amount.precision`; US1-AS5 / FR-014, a date after the plan's today gives `date.future`; `amount.unsafe` beyond ±(2^53−1); `ref.missing` for an unknown account; FR-017, payee, memo, cleared, approved, flag colour and debt type are kept; a debt type on a non-loan account is refused
- [x] T031 [US4] Implement transfers (pair creation, category rule, loan paired category) in `packages/domain/src/actions/transactions.ts`, per data-model.md `Transaction.transferTransactionId`
      Cases (`transfers.test.ts`): FR-015, a transfer creates its linked pair; US4-AS4, a category on a budget↔budget transfer gives `transfer.category`; US1-AS12, budget→tracking without a category gives `transfer.category`; `loan.pairedCategory` when a paired loan category is used for anything else
- [x] T032 [US4] Implement splits in `packages/domain/src/actions/transactions.ts`, per data-model.md `Subtransaction.amount` and `Subtransaction.transferTransactionId`
      Cases (`splits.test.ts`): US4-AS2, parts totalling 290 of 300 give `split.sum`; one part gives `split.parts`; FR-016, zero and opposite-sign parts are accepted; a transfer part creates its paired whole transaction and is checked for `transfer.category`
- [x] T033 [US4] Implement `updateTransaction` and `deleteTransaction` in `packages/domain/src/actions/transactions.ts`
      Cases (`transactions.test.ts`): updating one side of a transfer keeps its pair in step; deleting a split's parent deletes its parts' pairs; deleting a transfer deletes its pair
- [x] T034 [US4] Implement `assign`, `moveMoney` and `recordMoneyMovement` in `packages/domain/src/actions/assignments.ts`, per data-model.md `Assignment.amount` and `MoneyMovement.amount`
      Cases (`assignments.test.ts`): `assign` writes a `manual_assign` MoneyMovement for the difference (data-model.md `MoneyMovement.source`); an `assign` to the current amount writes none; a decrease writes one from the category to Ready to Assign; an `assign` by a `migration:ynab:*` actor writes none; assigning 0 removes the row and an absent row reads 0; US1-AS7, a move changes both assignments and writes one MoneyMovement; `recordMoneyMovement` writes only history; `category.system` for Uncategorized and Ready to Assign inflow targets
- [x] T034b [US4] Implement `updatePlanSettings`, `setMonthNote` and `recordMoneyMovementGroup` in `packages/domain/src/actions/plan.ts` and `packages/domain/src/actions/assignments.ts`, per data-model.md `Plan.flagNames`, `Plan.currencyFormat`, `MonthNote.note` and `MoneyMovementGroup.id`
      Cases (`plan.test.ts`, `assignments.test.ts`): FR-017a; FR-002, `updatePlanSettings` cannot change `currency` or `currencyDecimals`; a flag name is set per colour; an empty month note removes the row; `recordMoneyMovementGroup` is refused to non-migration actors (`actor.migrationOnly`); MoneyMovementGroup rows join PlanState, and `recordMoneyMovement` refuses an unknown `groupId` (`ref.missing`), which T034 could not check without them
- [x] T035 [US4] Wire every Action through `applyAction` and cover refusal end to end in `packages/store/src/actions.integration.test.ts`
      Cases (PGlite): SC-008, every refusal above leaves 0 facts changed and writes no Operation; US4-AS5, a duplicate operation id is applied once; FR-004, another plan's entity is answered as `ref.missing`
- [x] T036 Close US4 with review

---

## Phase 5: User Story 3 - Several plans per person, each shared by choice (Priority: P3)

**Goal**: plan isolation and owner-controlled membership.

**Independent Test**: two plans in different currencies for one person, one shared with a
second person.

- [x] T037 [US3] Implement `addMember` and `removeMember` in `packages/domain/src/actions/plan.ts`, per data-model.md `PlanMember.personId`
      Cases (`plan.test.ts`): FR-003; US3-AS2, the owner adds a member to one plan only; US3-AS3, a non-owner changing membership gives `membership.notOwner`; removing a non-member is refused
- [x] T038 [US3] Cover plan isolation end to end in `packages/store/src/plans.integration.test.ts`
      Cases (PGlite): US3-AS1, a COP plan and a EUR plan keep separate facts and figures; US3-AS4, every amount in each plan fits that plan's step
- [x] T039 Close US3 with review

---

## Phase 6: User Story 2 - Migrate a YNAB plan with identical figures (Priority: P4)

**Goal**: `ynab-snapshot`, `migrate` and `reconcile` per contracts/migration-cli.md.

**Independent Test**: synthetic YNAB responses migrate and reconcile with 0 differences; the
real run (T046) proves SC-001 to SC-004 and SC-006.

- [x] T040 [US2] Implement the YNAB client (full plan read, delta reads from `last_knowledge_of_server`, months, money movements, currency format) over the `ynab` 5.1.0 SDK in `packages/ynab-migration/src/ynab-client.ts`; the token is read from `local-data/.env` only
      Cases (`ynab-client.test.ts`, synthetic recorded responses): a delta request sends the stored knowledge; a 429 surfaces its retry time (exit 2 path); FR-027, only GET requests are issued and the token never appears in errors or logs
- [x] T041 [US2] Map YNAB entities to Actions for a first migration in `packages/ynab-migration/src/map.ts`: account types, internal categories, transfers, splits, flags, approval, loan details, `budgeted` → `assign` (0 skipped; writes no movement), money movements → `recordMoneyMovement` with YNAB's `source`, `recordMigrationRun` last (data-model.md `MigrationSource.serverKnowledge`); the actor is `migration:ynab:<personId>` (data-model.md `Operation.actor`)
      Cases (`map.test.ts`, synthetic plan): FR-022; US2-AS1 shape, every synthetic entity becomes exactly one Action of the right kind; YNAB ids are kept as ids; a migrated plan ends with exactly YNAB's movements and no extra `manual_assign` rows; names with emoji, accents and any dash survive byte for byte (`EC:names`); a fresh-start plan migrates with its starting balances and no earlier history (`EC:fresh start`); `currencyDecimals`, `currencyFormat` and `dateFormat` come from the plan settings; flag names are rebuilt from transactions and two names for one colour refuse the run (YR-28); month notes, last reconciliation times, hidden payees, debt types and movement groups, notes and performers are carried (FR-017a); migrated movements take source `migration` (YR-29); scheduled transactions are not migrated (Clarifications 2026-12-12)
- [x] T042 [US2] Diff a later YNAB state against stored facts in `packages/ynab-migration/src/map.ts`: updates first, then deletions in the order transactions, categories, groups, payees, accounts
      Cases (`diff.test.ts`): FR-023; US2-AS3 / SC-004, an unchanged plan yields 0 Actions; US2-AS4, one added, one edited and one deleted transaction yield exactly those Actions; `EC:category deleted in YNAB`, recategorising updates come first, then the category becomes a tombstone without new movements (YNAB already recorded its own `category_deletion` movements, migrated with `recordMoneyMovement`; YR-30); `budgeted: 0` equals no row (data-model.md `Assignment.amount`); the migration actor's `deleteCategory` writes no `category_deletion` movements, as `assign` writes none (US4 review F8); a tombstoned loan-paired category does not block `deleteAccount` of its loan, and `reassignTo` refuses a loan-paired category (US4 review F7: paired categories first arrive with the migration)
- [x] T043 [US2] Implement the `migrate` command in `packages/ynab-migration/src/cli.ts`: one `applyBatch`, JSON summary, exit codes 0/1/2
      Cases (`cli.test.ts`, PGlite + synthetic client): the synthetic plan of `map.test.ts` applies with no refusal and ends with exactly its movements and no extra `manual_assign` rows (T041's end-to-end half); US2-AS5, a refused Action mid-batch leaves the plan and `serverKnowledge` unchanged (exit 1); a re-run prints `created 0, updated 0, deleted 0`; SC-006, the run duration is printed
- [x] T044 [US2] Implement the `ynab-snapshot` command in `packages/ynab-migration/src/cli.ts`, writing `months.json`, `server-knowledge.json` and `currency-format.json`
      Cases (`cli.test.ts`): the three files are written from synthetic responses; nothing is written to YNAB
- [x] T045 [US2] Implement `reconcile` in `packages/ynab-migration/src/reconcile.ts`: the delta check (exit 3), CSV parsing via `currency-format.json`, (group, category) byte-exact matching, Register balances up to the export date from the folder name, Ready to Assign from `months.json`, and one line per difference
      Cases (`reconcile.test.ts`, synthetic export): FR-025; US2-AS6, a seeded difference is listed with both values; a key matching two categories is a difference; Register rows after the export date are excluded; a non-empty delta exits 3; an unparsable amount is a difference, not skipped
- [x] T046 [US2] Run the real migration locally (never in CI) per quickstart.md steps 2–5 for both reference plans (US2-AS1 and US2-AS2). Record the outcome (or "untested") of C-1, C-2, C-3, C-4, H3b, H6, the positive-card-balance case and the debt-account inflow in docs/ynab-reference.md, updating each row's status. Record the pending checks in research R7: `deleted: true`, `to_be_budgeted`, and whether the API exposes MoneyMovement `source`. Record any hypothesis corrected, with the export, month and category that decided it (SC-005). Expected: SC-001, SC-002, SC-003 and SC-004 with 0 differences, and SC-006 under 2 minutes. Real output stays in `local-data/`
      Outcome 2026-12-12: both plans reconcile with 0 differences against their fresh exports (SC-001 to SC-003); a re-run changes 0 facts (SC-004); the archived plan migrates into an empty database in 6.5 s (SC-006). Cases and R7 checks recorded in docs/ynab-reference.md and research R7.
- [x] T047 Close US2 with review
      Outcome 2026-12-12, two fix rounds, each re-checked by a fresh context:
      F1 HIGH (a transfer becoming ordinary or moving account left its old side) fixed in
      a3744ce; round 2 made it independent of the delta's order (a8721f4). F2 MEDIUM (a card
      in a delta without its category refused the run) fixed in 6dec7f6; round 2 syncs a delta
      carrying only the payment category (a8721f4). F3 LOW (an intermittent exit 1) traced to
      uncaught transport failures, fixed in 32ba11c and 56bc114. Closed LOW after round 2, no
      wrong result observed: a payment category moved into a user group also gets a redundant
      hidden update (the run is refused by the move either way); a delta carrying only a
      deleted payment category hides it instead of ignoring it (YNAB is not known to send
      that); a non-2xx JSON body that is not YNAB's still escapes the transport as a raw object.
      Raised for T050's review, outside these fixes: two new transfer sides in one delta with
      different memos both take the second memo (the domain Action).

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T048 Validate quickstart.md end to end and correct anything it states that a run contradicts, in `specs/001-budget-foundation/quickstart.md`
- [x] T049 Move decisions that bind later features out of research.md before the PR: the money representation, the facts-only rule and its enforcement, and the ontology derivation pattern, as `docs/decisions/0001-*.md` in MADR shape, linked from `CLAUDE.md`
- [x] T050 Close the feature
      Outcome 2026-12-12. Full checks passed. Converge appended T051 (memo and flag per side;
      built on evidence, not as proposed) and T052 (facts in reconcile; approved by the owner).
      Whole-branch review: F1 HIGH (a delta edit of one side overwrote the other's memo and
      flag) and F2 MEDIUM (an empty memo took the other side's) fixed in e77fa68; F3 LOW (real
      plan ids in quickstart.md) fixed in e77fa68, and removed from history before the first
      push. Found while measuring facts: the other side's debt type was lost (0f90823). Re-check
      of those fixes: a split part's transfer into a loan refused the run (MEDIUM) and
      reconcile's two exceptions were wider than needed (LOW), fixed in ce57130. Both real
      plans migrate into an empty database, re-run with no change, and reconcile with 0
      differences in figures and facts; 363 tests pass.
      Owner's list: empty. Its one item, a split part's pair keeping its own debt type, was
      observed in the Lab on 2026-12-12 with a loan account created for it (L-54, YR-38). What our entry and edits should write is open for feature 002 (YR-38).

---

## Dependencies & Execution Order

- **Setup (T001–T006)** → **Foundational (T007–T017)** → **Lab (T017a–T017c)** → US1 → US4 → US3 → US2 → Polish.
- T017c needs the owner's YNAB personal access token in `local-data/.env`. US1's tasks whose rules the lab has settled (T018 rollover, T020 Ready to Assign, T022 splits and transfers, T023 Uncategorized, T024 balances) start once T017b's first run is recorded; T019 and T021 (card cash/credit) follow YR-35, which the lab settled on 2026-12-12 (C-10); T025–T026 follow the rules they guard.
- US1 needs only money, time and the ontology types (T007–T012), so it can start once those
  are done, while T013–T017 proceed.
- US4 needs T013–T017. US3 needs US4's `applyAction` wiring (T035). US2 needs US1 (figures),
  US4 (Actions) and US3 (plans).
- T046 needs the owner's YNAB token and fresh exports in `local-data/`.

## Parallel Opportunities

- Setup: T005 and T006 alongside T002–T004.
- Foundational: T009 and T010 are independent of each other; T011 must precede T012 and T013.
- Inside each story: none (feature-cadence: one slice at a time, in order).

## Implementation Strategy

1. **MVP = US1**: the engine is proven against YNAB's documented scenarios before anything is
   stored.
2. Then US4 (safe writes), then US3 (plans), then US2 (the real-data proof).
3. Every story closes with its review before the next begins. The feature closes with the
   full checks, converge, and one whole-branch review.

---

## Phase 8: Convergence

- [x] T051 [US2] Keep each side's own memo and flag when migrating a transfer or a split part's pair (FR-017, FR-022, constitution VI) in `packages/domain/src/actions/transactions.ts` and `packages/ynab-migration/src/map.ts`
      Cases (`transaction-edits.test.ts`, `map.test.ts`): an edit with `sideOnly` writes memo and flag on its row alone, for a transfer side and for a split part's pair; a first migration keeps a pair's two flags and a part's and its pair's two memos, and a re-run changes nothing; a delta carrying one side's new flag leaves the other's.
      Converge proposed refusing such a run; the evidence decided otherwise (research R15, lab L-53): the active real plan held 20 such rows. Outcome 2026-12-12: both real plans migrated into an empty database match YNAB on every transaction's memo and flag (1,627 and 5,495, none missing) and reconcile with 0 differences.

- [x] T052 [US2] Compare every transaction and split part with YNAB's read in `pnpm reconcile` (FR-025, research R16) in `packages/ynab-migration/src/reconcile.ts` and `packages/ynab-migration/src/cli.ts`
      Cases (`reconcile.test.ts`, `cli.test.ts`): no difference when the facts are YNAB's; a field YNAB holds otherwise names the transaction, field and both values; a transaction only YNAB holds and one YNAB deleted that we hold; a split part's memo; a split parent's category and a split part's pair's links are not reported; the command prints fact differences from one full read. Approved by the owner on 2026-12-12 (the recommendation after T051). Outcome 2026-12-12: both real plans reconcile with 0 differences; the pre-T051 database reports exactly its 26 lost facts.
