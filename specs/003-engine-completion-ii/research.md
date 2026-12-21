# Research: Engine Completion II

Sources consulted before this plan (constitution VI), each cited where it decides:

- **support.ynab.com**: the 17 articles listed in the spec under "Evidence consulted", re-read for this
  plan.
- **api.ynab.com**: OpenAPI v1.95.0, read on 2026-12-20 from YNAB's published SDK spec, covering:
  - `import_id`, its format and the matching it triggers;
  - `matched_transaction_id`, `import_payee_name` and `import_payee_name_original`;
  - payee-name resolution;
  - HTTP 409 and `duplicate_import_ids`.
- **The independent analysis** (`~/Development/ynab_info`):
  - docs 02 §5–6 (transaction import fields, payee `auto_fill_*`, `be_payee_rename_conditions`);
  - docs 05 §4.5 and §6;
  - docs 08 (auto-fill at level B, renaming at level C);
  - docs 10 §6–7 (`ChangeSetManager` and undo through change sets);
  - its `payees` module and tests.
  - `evidence/data` and `evidence/har` were not opened.
- **The real plans**, read-only, counts and shapes only, on 2026-12-20:
  - the active plan's import ids, matches, approval and cleared states;
  - the closed accounts of both plans;
  - the archived plan's name, as left by a Fresh Start.

Labels below are as in feature 002 (R0, [decision 0007](../../docs/decisions/0007-ynab-client-code-in-the-order-of-evidence.md)):

- **settled**: an oracle or the Lab agrees;
- **hypothesis**: with the Lab reading that settles it (R12);
- **kept ours**: a deliberate difference, with its reason.

## R1. Architecture: extend features 001 and 002

- **Decision**:
  - New facts are Object Types or fields in the one ontology, written only through Actions.
  - Bank-file parsing, import-id assignment, match finding, payee resolution and the reports are pure
    Functions in `packages/domain`.
  - File import and API import both end in `importTransactions`, whose input is a list of statement
    rows.
- **Rationale**: constitution III requires one write path. The household's automation sends import ids
  today, and feature 008's API will reach the same Action.
- **Alternatives**:
  - A separate import service that writes rows directly: it would bypass the Actions' preconditions.
  - Parsing on the server only: the app imports files offline on the device (constitution V).

## R2. Bank-file parsers

- **Decision**:
  - **OFX 1.x (SGML) and 2.x (XML)**: own pure parsers in `packages/domain/src/import`, reading
    `STMTTRN` records (`DTPOSTED`, `TRNAMT`, `NAME`, `MEMO`, `FITID`). QFX is OFX.
  - **QIF**: an own parser of `D`/`T`/`P`/`M`/`^` records, with the date order given as an option,
    because QIF dates are ambiguous.
  - **CSV**: `csv-parse`'s synchronous parser, then YNAB's column mapping:
    - date, payee, memo, outflow and inflow columns;
    - one signed column mapped to both inflow and outflow;
    - no header row;
    - swap inflow and outflow;
    - a date format.
  - Amounts go from decimal text to milliunits through `money` parsing, never a float.
- **Rationale**:
  - OFX and QIF are small, stable grammars. The npm parsers for them are unmaintained or Node-bound.
  - `csv-parse` is maintained and tested, and CSV quoting is where hand-written parsers fail.
  - Reuse order: installed dependency before new code.
- **Check** (done in T009, 2026-12-21): `csv-parse` was not installed after all; T009 added `~7.0.3`
  to `packages/domain`, approved by the owner. Its `csv-parse/sync` entry calls the global `Buffer` when
  it loads, so it fails in a browser; the package's own `csv-parse/browser/esm/sync` bundles a Buffer
  and is the one imported, on the device and the server alike. `csv.test.ts` loads it in a Node process
  with `Buffer` deleted (it goes red with `csv-parse/sync`). Its types do not describe the records
  `info` and `raw` return without `columns` (they wrap each record), so a record's first line is
  counted in `on_record` from where the previous one ended and the empty lines skipped since.
- **Alternatives**:
  - `ofx-js` or `node-ofx-parser`: Node streams or unmaintained.
  - A new CSV dependency (`papaparse`): duplicates an installed one.

## R3. Import ids and duplicates

- **Decision**:
  - A file's row gets `YNAB:<milliunits>:<ISO date>:<occurrence>`. The occurrence counts the rows of the
    same amount and date within the import, from 1. **Settled**: api.ynab.com's example.
  - An API row keeps the id it brings, at most 36 characters.
  - An id already on a live transaction of the account is skipped and reported.
  - An id deleted or rejected in the account is kept in **BlockedImportId** and skipped forever after.
    **Settled**: [FBI], [MATCH].
- **Rationale**: transactions are hard-deleted here (feature 001). A separate fact keeps the block
  without a tombstone column every Function would have to filter out.
- **Alternatives**: a deleted flag on Transaction. Every engine Function would have to exclude it, and
  one forgotten filter is a wrong figure.

## R4. Matching

- **Decision**:
  - **Candidates**: an imported row matches an unmatched, non-imported transaction in the same account
    with the same amount, dated within 10 days either side, inclusive. A scheduled occurrence counts as
    a candidate on its next date. Matching one enters the occurrence as `enterScheduledOccurrence`
    does, under ids the import row carries, then merges as below (an inference: [MATCH] says the
    import matches the occurrence, not how it is stored). Considered: deriving the entered
    occurrence's id from the row's; rejected, every created id comes in the input (constitution V).
  - **Within one import**: rows are read in order against the state the rows before them left, so
    one transaction is matched once and an earlier row's category is the payee's latest (FR-013).
  - **Order**:
    1. The closest date.
    2. Then the earliest entered, by transaction id, which carries entry order (decision 0005).
  - **Merge**: the entered transaction stays the live row. It becomes cleared unless reconciled,
    whatever the import brings (L-106), and takes:
    - the bank's amount;
    - the import id, for a file row; an API row's stays on the MatchedPartner alone and still makes a
      re-send a duplicate (Lab L-122, observed 2026-12-21);
    - the imported payee name and the original statement text;
    - `matchedTransactionId`;
    - approval, when the import is a file row ([MATCH]). A match made by an API row leaves the live row
      awaiting approval, whatever approval the row brings (L-106: rows sent with approved true, false and
      none all came back unapproved).
  - **MatchedPartner**: the imported row's own fields as they were when matched (approval included),
    kept under its
    id, with the entered one's prior amount, cleared state and approval. A hand match keeps the entered
    one's cleared state and approval, takes the bank's amount, and shows the import id on the live row
    (L-107). Unmatching:
    - restores the entered transaction's prior amount, cleared state and approval, even where edited
      since; its other edits stay (FR-005; L-107: a cleared state edited after the match was reverted,
      a memo edit stayed);
    - removes its import fields;
    - re-creates the import as it was when matched, approval included: an import matched on arrival
      comes back awaiting approval, one approved before a hand match comes back approved (L-107).
  - **Not candidates**: transactions already matched. A reconciled transaction is a candidate and stays
    reconciled; a split is a candidate by its total (L-106).
  - **Scheduled occurrence**: it is entered on its date and then merged.
- **Standing**:
  - Window and conditions: **settled** by api.ynab.com and [MATCH].
  - Inclusive boundary (10 days matches, 11 does not), the closest date first, a split by its total, a
    reconciled candidate, and the live row cleared and awaiting approval after an API match: **settled**
    by Lab L-106 (2026-12-20, through the API). The earliest entered after equal dates: **hypothesis**.
  - Through the API, a live row shows no import id once matched, yet the id stays taken: resending it is
    refused with 409 (L-106). The active plan's Direct Import matches show it on the live row; the model
    keeps it there, which is what duplicate detection needs.
  - The live row: **settled** by the active plan. Each of its 34 matched transactions is live, carries
    the import id, and names a partner the API lists as gone.
  - Unmatch's result and the hand match: **settled** by Lab L-107 (2026-12-20). An amount edited after
    the match was not tried; it is restored as the cleared state was, the same field set.
- **Alternatives**:
  - Keeping both rows with one marked excluded: every Function would have to filter it (as R3).
  - Deleting the imported row with no snapshot: unmatching would lose the bank's data.

## R5. Payee resolution and renaming rules

- **Decision**:
  - **PayeeRenameRule**: payee, operator `is` or `contains`, operand and its folded key.
  - **Resolution** of an imported text, case-insensitive:
    1. If a payee whose own name equals the text has `renameOnImport` off, it wins: "don't rename"
       (**settled** by [RENAME]).
    2. Otherwise, the matching rule ranked first wins: IS before CONTAINS, then the folded operand
       in ascending order, then the payee created most recently, by payee id descending (monotonic
       UUIDv7, decision 0005). **Settled** by Lab L-108 (YR-65); the last step is [RENAME]'s.
    3. Otherwise, the payee with that exact name.
    4. Otherwise, a new payee.
  - Correcting the payee of an imported transaction creates or updates the IS rule for its imported
    text. A manual transaction with no imported text creates none: **settled** by construction, as
    rules match only imported text ([RENAME]).
  - **Combine** moves transactions, subtransactions, schedules and renaming rules to the kept payee. Lab L-108 saw YNAB keep a moved rule identical to one the kept payee holds, listed twice; ours keeps it once (**kept ours**, YR-82): a second identical rule on one payee changes no import's payee, and the unique key (`payeeId`, `operator`, `operandKey`) stays.
- **Standing**:
  - IS and CONTAINS, case, OR, and the most recently created payee winning among identical rules:
    **settled** by [RENAME] and Lab L-108. The hypothesis that the most recent rule wins was wrong.
  - Rule, then name, then new: **settled** by api.ynab.com. The name comparison folds as rules
    do: **settled** by Lab L-108 for case.
  - IS over CONTAINS, and different operands in folded order: **adopted** from Lab L-108 (YR-65), the
    only rule tried that fits all nine contests; three of them rest on different operands.
- **Alternatives**: regular expressions. YNAB takes no wildcards ([RENAME]).

## R6. Payee suggestions (auto-fill)

- **Decision**:
  - **Payee** gains `categorization` (`history`, `chosen` or `off`, YNAB's `ynab`, `userDefined` and
    `off`, read in Manage Payees' radio values) and `defaultCategoryId`.
  - In `history`, every Action that creates or edits a non-split transaction of the payee with a
    category, Ready to Assign included, writes that category to `defaultCategoryId`. Its date does not
    matter. `setPayeeCategorization` with `chosen` writes the member's category and freezes it; `off`
    leaves it but stops its use.
  - A transaction created without a category, imported or entered, takes `defaultCategoryId` unless
    the setting is `off`.
  - `payeeSuggestions` gives up to five other distinct categories used with the payee, Ready to Assign
    included, uncategorised left out, newest by date first. **Kept ours** for the order, which L-109
    left open.
  - Amount and memo are never filled in. **Settled** by L-109.
- **Standing**: **settled** by Lab L-109 (2026-12-20), except the suggestions' order.
- **Rationale**: the default follows the order of entries and edits. That order survives in no fact,
  because an edit overwrites its transaction, so the default is a fact of its own. Constitution II
  stores facts; this one is YNAB's own stored `auto_fill_subcategory_id` (ynab_info docs 02, level B).
- **Alternatives**:
  - deriving the default from the Operation log: migrated plans have no log, and the engine would read
    the log's format;
  - the most recent category by date, the earlier hypothesis: L-109 refuted it, because a transaction
    dated earliest but entered last set the default.
- **Migration**: YNAB's API publishes neither setting nor default. Each migrated payee starts in
  `history` with the category of its newest-dated non-split categorised transaction. `chosen` and
  `off` payees are re-entered at cutover, like CONTAINS rules (R13).

## R7. Reports

- **Decision**: four pure Functions over a range of months and filters:
  - **`incomeVsExpense`** ([IVE]):
    - income is every amount categorised to Ready to Assign, by payee;
    - expenses are every other categorised amount in cash and credit accounts, by group and category,
      refunds netted;
    - transfers between budget accounts, card payments and starting balances (Starting Balance payee, category Ready to Assign
      or none) are left out; a transfer between a budget account and a tracking one counts on the budget side, under its category or Uncategorized (L-121, T022; the inflow direction adopted, not observed);
    - monthly columns and a total;
    - the average is the total divided by the months in the range, the current month included, as an exact fraction (L-110 confirmed the divisor; L-121, T022's comparison, showed YNAB keeps the plain quotient and rounds it only for display: three months' −1,694.834 shown −564.94, where rounding to the cent or the milliunit first would not give it);
    - uncategorised amounts as one row; the Credit Card Interest category left out (L-110).
  - **`spendingBreakdown`** and **`spendingTrends`** ([SB], [TRENDS]): each category's net in the range,
    the Spending Breakdown listing apart the categories whose inflows exceed their outflows ([SB],
    settled; Trends nets them into the month, settled by L-110); hidden categories included; credit card
    interest and inactive categories excluded; Trends also leaves uncategorised amounts out (L-110).
  - **`netWorth`** ([NW]): per month end (today for the current month), each account's working balance from transactions dated on or before that day, each amount at the plan's step (YR-79), a loan's with the estimates YNAB's client writes (YR-80); assets, debts, net.
  - **Ranges**: presets resolved against today, each but Last Year including the current month ([SB]); none starts before the plan's first month (FR-010, L-121).
- **Standing**:
  - The inclusions and exclusions: **settled** by the articles.
  - The average's divisor: **settled** by Lab L-110 (2026-12-20).
  - Closed accounts and signs in Net Worth: **settled** by Lab L-111 (2026-12-20). A closed account counts
    with its balance, zero once closed; each account counts to assets or debts by its balance's sign.
  - Future-dated transactions: none exists. YNAB's API refuses a future date, and its web app makes a
    future-dated entry a scheduled transaction (L-111). A month counts the transactions dated on or
    before its last day.
- **Rationale**: every figure is a sum of facts already in the engine (`categoryFlows`,
  `accountBalances`). Nothing is stored.

## R8. Account lifecycle

- **Decision**:
  - **`closeAccount`**: when the working balance is not 0, it first records an adjustment of minus the
    balance, memo "Closed Account", dated the member's today and cleared (**settled** by Lab L-111 and
    L-112, 2026-12-20).
    - Its payee is the plan's "Manual Balance Adjustment" payee: a new `payeeKind`, created on first
      use (**settled**, same Labs).
    - On a budget account, a card in debt included, it is categorised to Ready to Assign ([CLOSE];
      **settled** by L-112).
    - On a loan or tracking account it carries no category; on a loan its debt type is
      `balanceAdjustment` (**settled** by L-112).
    - YNAB's web app offers Close only once the account holds more than its starting balance, and
      Delete before then (L-111). **Kept ours**: `closeAccount` accepts both, as an account holding only
      its starting balance closes harmlessly, and the choice between the two is the interface's.
  - **`reopenAccount`** clears `closed`.
  - **`deleteAccount`** (feature 001) changes: feature 001 refused any account a transaction refers to.
    Now an account whose only transaction is its starting balance is deleted with it, as YNAB's web
    steps do ([CLOSE]); any other history still refuses it.
  - **Types never change**: `updateAccount` refuses `type` ([CHTYPE]).
  - **`moveTransactions`** (R9): into a tracking account, it drops categories; into a budget account,
    each transaction needs one. **Settled** by Lab L-114 (2026-12-20), against the hypothesis:
    - a reconciled transaction moves and stays reconciled (we had it refused);
    - a budget-to-budget transfer side moved into tracking leaves the other side uncategorised (we had
      the move take its category as input);
    - the other side of a moved transfer is re-pointed and takes its account's new-transaction cleared
      state: cleared in a cash account, which is the web app's default there, uncleared elsewhere;
    - a matched transaction moves with its partner;
    - YNAB's menu offers no loan and no closed account as a target, so the Action refuses them
      (`move.target`).
  - **`replaceWithLoanAccount`** applies [CHTYPE]'s steps: create the loan account with the old
    balance, then adjust the old account to zero, close it, add " (Original)" to its name, delete its
    schedules, and remove its payment category's target. **Settled** by Lab L-113 (2026-12-20): the
    suffix is " (Original)"; the zeroing is FR-014's closing adjustment (Manual Balance Adjustment, memo
    "Closed Account", no category); the loan takes the old name and starts from the old balance, dated
    today, with a paired category the member picks or creates. Whether history beyond the starting
    balance moves, as YNAB's dialog says, was not tested: the old account held none.
- **Alternatives**: allowing a type change in place. YNAB refuses it, and the figures before and after
  would disagree.

## R9. Bulk operations

- **Decision**:
  - A bulk operation is one envelope batch, all or nothing, as the store already applies batches
    (feature 001, `BatchResult`), with one `groupId` written on each Operation.
  - New Actions where no single Action exists:
    - `moveTransactions`;
    - `duplicateTransactions`: copies keep date, amount, payee, category, memo, flag, parts and cleared
      state, a reconciled one becoming cleared, and start approved, not imported, not matched; a
      transfer is copied with both sides, the other side taking its account's new-transaction cleared
      state; a loan side keeps its debt type. **Settled** by Lab L-114 (2026-12-20); the hypothesis
      "start uncleared" was wrong;
    - `approveTransactions`;
    - `rejectTransactions`.
  - Other bulk edits are batches of `updateTransaction` and `deleteTransaction`.
  - Refusals:
    - a batch renaming payees;
    - a batch categorising into a card payment category;
    - rejecting an approved transaction.
      ([EDIT], [MATCH]) **Settled.**
- **Alternatives**: one "bulk edit" Action with optional fields. It would duplicate every single
  Action's preconditions.

## R10. Undo and redo

- **Decision**:
  - `undoOperation(operationId or groupId)`:
    - reads the Operations' applied changes, which the store already records with each prior row
      (feature 001, FR-021);
    - checks that every touched row still equals what the operation left;
    - writes the inverse changes as a new Operation that names what it undoes.
  - `redoOperation` undoes that undo, under the same check.
  - An Action may declare its own inverse when YNAB records the reversal as facts. `applyAutoAssign`'s
    inverse is `undoAutoAssign`, which records movements (YR-60, kept ours in feature 002). A manual
    assignment has no such inverse: its undo is the general one, which deletes the `manual_assign`
    movement it inserted and restores the assignment. **Settled** by Lab L-115 (2026-12-21), against the
    hypothesis of an opposite movement: after an undo YNAB's Recent Moves no longer lists the
    assignment, and redo lists it again.
  - Refusal: `undo.changed` when another Operation has since changed a touched row.
- **Standing**:
  - What can be undone: **settled** by [UNDO] (every action in the plan and the registers).
  - Refusal on conflict: **kept ours** (constitution V: offline devices).
- **Alternatives**: an in-memory command stack in the app (YNAB's `ChangeSetManager`). It is lost on
  reload and cannot see another device's later change.

## R11. Fresh Start and Plan Reset

- **Decision**:
  - **`freshStart`**: its input carries every new id (constitution V) and the name the person gives.
    It creates a plan with the old plan's settings, every account (closed ones closed, loan terms kept),
    a 0.00 Starting Balance dated today and cleared for each open account, groups, categories with
    their hidden state, targets, schedules (a closed account's included), expected income, account and
    category notes, payees and their renaming rules, as R15 lists. **Settled** by Lab L-116
    (2026-12-21); members, flag names and expected income rest on [FRESH], the Lab having none.
  - It renames the old plan "<name> (Archived on YYYY-MM-DD)", which keeps its identity. **Settled**
    by L-116; YNAB's own archives of the real plans carry the same form.
  - **`planReset`** runs `resetAssigned` from the furthest month back, then `resetAvailable` on the
    current month. Both options already exist in auto-assign (YR-59). It runs as one group, leaving
    card payment categories' money ([FRESH], iOS rule). **Settled** by the article.
  - **Plan copy**: not built. YNAB offers none ([FRESH] FAQ), so YR-17 closes as covered by Fresh
    Start.
- **Owner approval**: Lab L-116 runs a Fresh Start on the Lab plan, which creates a plan in the owner's
  YNAB account. It runs only with the owner's approval at that moment.

## R12. Lab recipes

Each recipe is written in `packages/ynab-lab/src/scenarios.ts` before its rule's code, with a `pending`
verdict, as in feature 002:

| Id    | Question                                                                                                                                                                                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L-106 | Matching at 10 and at 11 days apart. Two candidates for one import. A split, and a reconciled transaction, as candidates.                                                                                                                                          |
| L-107 | Match: the live row's cleared state. Unmatch: what each side becomes (approval, cleared, import id, amount), including after the live row was edited and for an import approved before a hand match.                                                               |
| L-108 | IS against CONTAINS on different payees. Rules after combining payees. Case, accents and composed against decomposed text, in rules and in name matching.                                                                                                          |
| L-109 | Choosing a payee in a new transaction: are amount and memo filled? Which category is suggested after a split, a transfer, a Ready to Assign inflow, an uncategorised use and a backdated entry? How many recent categories are offered, and are repeats collapsed? |
| L-110 | Income v Expense and Spending Trends averages over a 3-month range with a partial current month. Whether Trends lists inflow categories apart. With two cards charged interest: one Credit Card Interest category or one per card, and whether the API lists it.   |
| L-111 | Net Worth with a future-dated transaction and a closed account.                                                                                                                                                                                                    |
| L-112 | Closing a checking account with a positive balance, a card in debt, a loan and a tracking account: the adjustment's payee, category, debt type, cleared state and effect.                                                                                          |
| L-113 | Replacing a liability tracking account with a loan account: the old account's name.                                                                                                                                                                                |
| L-114 | Duplicating an imported, reconciled, flagged transaction, a transfer and a loan transaction with a debt type: the copies. Moving a reconciled transaction, a transfer (to a third account and into tracking) and a matched one.                                    |
| L-115 | Undo of a manual assignment: what Recent Moves shows.                                                                                                                                                                                                              |
| L-116 | Fresh Start on the Lab plan, with the owner's approval: the archive's name and what was carried.                                                                                                                                                                   |
| L-117 | An imported transaction's cleared state on arrival. A zero-amount file row. An import into a closed account. Whether an API import dated before the reconciled cut-off, or before the starting balance, is created.                                                |
| L-118 | C-16: income onto a card in debt and onto a loan, read on the Ready to Assign breakdown.                                                                                                                                                                           |
| L-119 | C-18: a 50.00 target every 2 weeks: underfunded and the auto-assign preview.                                                                                                                                                                                       |
| L-120 | C-19: a weekly target whose partial week does not divide on the step.                                                                                                                                                                                              |
| L-121 | The web app's Reflect figures for all four reports over each preset range (SC-003).                                                                                                                                                                                |

Imports go through the API with import ids, which the household's automation uses and which the Lab
CLI can send. File-based import is observed in the web app with a synthetic OFX file, never a real
statement.

## R13. Migration

- **Decision**: the migration carries:
  - `import_id`, `import_payee_name`, `import_payee_name_original`, `matched_transaction_id` and
    `approved`;
  - each matched partner, read through the API's delta, which also lists deleted transactions:
    **hypothesis**, settled by the real-plan oracle on the migration's first run (constitution VI puts
    YNAB's own data above the Lab), against the 34 matches;
  - the IS rules implied by every imported transaction whose payee's name differs from its imported
    name, the latest correction winning ([RENAME]).

  YNAB's API publishes no renaming rule and no "don't rename" setting. The implied IS rules cover the
  corrections the data shows. CONTAINS rules, hand-made IS rules and "don't rename" payees cannot be
  read, so they cannot be listed: the cutover checklist has the owner copy them from YNAB's Manage
  Payees. Reconciliation prints that limitation beside the implied count.

- **Fallback**: a match whose partner the delta does not return is carried with its
  `matchedTransactionId` and no MatchedPartner; `unmatchTransaction` refuses it (`match.partnerUnknown`).
  Reconciliation reports how many.
- **Reconciliation** compares every carried field. Re-sending every import id creates nothing
  (SC-001).
- **Settled 2026-12-21** (register YR-86): the partners come from the transactions list read since
  server knowledge 0 from 1900-01-01, as without a start date YNAB lists about the last year only (34 of 34 on the active real plan), which the delta of R13's hypothesis is a
  part of; its deleted imports become blocked import ids at the run's time. A matched transaction
  implies no rule. The Credit Card Interest category is the one internal category beside YNAB's
  two fixed ones (L-110).

## R14. Decision record

Decision 0009, in MADR shape, supersedes 0006's feature table:

| Feature | Scope                                                |
| ------- | ---------------------------------------------------- |
| 001     | Ontology, engine, migration (done)                   |
| 002     | Engine complete (done)                               |
| 003     | This feature                                         |
| 004     | Daily-use app                                        |
| 005     | Scheduled transactions: screens                      |
| 006     | Targets and auto-assign: screens                     |
| 007     | Reconciliation, reports, imports and payees: screens |
| 008     | Public API with tokens                               |

Cutover follows 007. 008 moves before cutover under 0004's condition, which now applies: the
household's automation enters transactions through YNAB's API today. 0009 is written before this
feature's PR opens and linked from `CLAUDE.md`. **Written** 2026-12-21: [0009](../../docs/decisions/0009-engine-completion-ii-before-the-app.md); R10 moved to [0010](../../docs/decisions/0010-undo-from-the-operation-log.md), as the app and sync features would otherwise reopen it.

## R15. Checklist resolutions (domain checklist review, 2026-12-20)

- **CSV mapping per account**: `Account.importSettings` (json, optional) keeps the last mapping and
  options per account, as [FBI]'s "Remember setting for this account". **Settled.**
- **OFX/QFX/QIF options**: `parseOfx` and `parseQif` take `importMemos`, `swapPayeeMemo` and
  `swapInflowOutflow` ([FBI]). **Settled.**
- **A file row's payee text**: the statement text, each word with its first letter upper-case and the
  rest lower-case; the original text is kept apart. The file's own transaction id (OFX `FITID`) is not
  used: the import id follows FR-002. An API row's payee text is kept as sent. **Settled** by Lab L-117
  (2026-12-20: "LAB117 NEW" became "Lab117 New", original "LAB117 NEW"); words that are not all
  upper-case were not tried.
- **Flag, category, cleared and approved of an import**: an API row's `flag_color`, `category_id`,
  `cleared` and `approved` are kept when given, as the API
  accepts both on create (**settled** by api.ynab.com), and without them arrives uncleared and awaiting
  approval (**settled** by Lab L-117); a file row brings neither (**settled** by the
  formats), so it gets no flag and the payee's default category (R6).
- **Closing a loan or tracking account**: the adjustment carries no category; on a loan its debt type is
  `balanceAdjustment` (YR-38). **Settled** by Lab L-112.
- **Import into a closed account**: created; the account stays closed. **Settled** by Lab L-117
  (2026-12-20, through the API), against the hypothesis that it is refused.
- **Undoing a rejection or deletion** restores the transaction and lifts its BlockedImportId, as an undo
  restores every fact the step changed (R10).
- **Deleting an account**: every refusal of features 001 and 002 stands (`deleteAccount` in
  `actions/accounts.ts`), except the account's own starting balance, which is deleted with it, along
  with its payment category, transfer payee, BlockedImportIds and `importSettings`.
- **Starting date**: no cut-off. [FBI] leaves out file rows dated before the account's starting balance;
  the Lab imported one (L-122, observed 2026-12-21), and YNAB's behaviour outranks its article.
- **Malformed files**: every parser takes the file's bytes and returns rows or `import.format` listing
  every bad line; nothing partial. Bytes invalid in the chosen encoding, or an OFX `CHARSET` the parser
  does not support, refuse the file as `import.format` (no replacement characters: a payee text altered
  in decoding would break renaming rules). Encoding: OFX 1.x's `CHARSET` header, OFX 2.x's XML prolog, else UTF-8
  with a BOM tolerated. **Kept ours**: YNAB's behaviour on a malformed file is not documented, and a
  partial import would leave a statement half in and invite duplicates.
- **Credit card interest**: YNAB keeps a system category, Credit Card Interest, that cannot be deleted
  ([CATS]). Lab L-110 (2026-12-20) settled the rest: **one per plan**, in the internal group beside
  Ready to Assign and Uncategorized, created the first time a member picks it on a card (the web app
  offers it under "Credit Cards" before it exists), shared by every card, listed by the API from then
  on, absent from the plan screen and from every report. Its spending is not covered by a card payment
  category: it goes negative, like an uncategorised card outflow. The independent analysis's reading
  of one per card (docs/03 §5.3, client `isCreditCardInterestCategory()`) is wrong. `Category.kind`
  gains `creditCardInterest`, unique per plan, created on first use. The migration recognises YNAB's by
  its internal group and name. A credit account carries no debt type (YR-38), so the category is the
  only marker.
- **Case folding**: `String.prototype.toLowerCase()` (Unicode default, locale-independent), no
  normalisation, accents significant: "CAFÉ" matches "café", "café" does not match "CAFE", and a
  decomposed "é" does not match a composed one. **Settled** by Lab L-108 (YR-64); the NFC hypothesis
  was wrong.
- **Concurrent imports**: the server applies operations in order; the second import of an id is skipped
  and reported, and both operations remain in the log (constitution V's audit record).
- **Undo scope**: every Action a person takes, except Fresh Start, membership changes and the
  migration's writes. Undoing an import removes what it created and reverses its merges without
  blocking ids: an undo is not a rejection.
- **Fresh Start carries**: settings, flag names, members, every account (closed ones closed), groups and
  categories with their hidden state, targets, schedules, expected income, account and category notes,
  payees and renaming rules, under new ids (Lab L-116, 2026-12-21; members, flag names and expected
  income from [FRESH]).
- **Archive name**: "<name> (Archived on YYYY-MM-DD)" (Lab L-116).
