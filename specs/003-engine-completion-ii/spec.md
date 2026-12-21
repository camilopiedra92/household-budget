# Feature Specification: Engine Completion II — Every YNAB Rule Outside the Budgeting Maths

**Feature Branch**: `003-engine-completion-ii`

**Created**: 2026-12-20

**Status**: Draft

**Input**: User description: "Engine completion II: every remaining YNAB rule outside the budgeting maths, no screens, before the app (continues decision 0006; a new decision record supersedes 0006's feature table, moving the app and later features one number up). [...] In scope, one user story each: reports; file-based import with import ids and matching; payee renaming rules; combining, hiding and auto-filling payees; Fresh Start and making a copy of a plan; general undo and redo; bulk transaction operations; account lifecycle rules; settling register conflicts C-16, C-18 and C-19. [...] Out of scope: screens, sign-in and sync, the public API, direct bank linking through aggregators, payee geolocation, per-account notices computed on YNAB's server, Days of Buffering, and multi-currency plans."

## Clarifications

### Session 2026-12-20

As in feature 002, each point is a YNAB behaviour decided by constitution VI's order of evidence, not
asked of the owner. Each answer names its standing: **settled**, **hypothesis** (with the Lab reading
that settles it), or **kept ours**.

- Q: Is the 10-day matching window inclusive?
  → A: Yes, up to and including 10 days either side (api.ynab.com: "a date +/-10 days from the imported
  transaction date"; [FBI]: "within ten days").
  Standing: hypothesis on the boundary. The Lab imports at 10 and at 11 days.
- Q: When several entered transactions qualify for one import, which one matches?
  → A: The one with the closest date, and on a tie the earliest entered.
  Standing: hypothesis, because [MATCH] is silent. The Lab enters two candidates and imports once.
- Q: What does a match leave in the register?
  → A: One transaction. The entered one stays live and takes the import's id and imported payee; the
  imported row is kept as its matched partner, so unmatching restores it.
  Standing: settled by the active plan. Its 34 matched transactions are live, carry the import id, and
  each name a partner that the API no longer lists as a live transaction (counted 2026-12-20).
- Q: In what cleared state does an imported transaction arrive?
  → A: Cleared, as bank activity.
  Standing: hypothesis for a file row. The articles are silent, and the active plan's 292 imports are all
  reconciled today, so they cannot show the state on arrival; L-117's file import settles it. An API row
  keeps what it brings, and one that brings neither cleared nor approved arrives uncleared and awaiting
  approval (L-117, observed 2026-12-20).
- Q: How long does an undo stay available, and to whom?
  → A: An undo reverses one recorded Action of the member who took it. It is refused if another member
  has since changed the same facts. How long the undo history lasts is the app's choice: YNAB's web app
  loses it on refresh ([UNDO]).
  Standing: kept ours for the conflict refusal, which follows constitution V because plans here are
  edited offline on several devices.

## Evidence consulted

Before this spec (constitution VI):

- **support.ynab.com, 17 articles read on 2026-12-20**. They are cited inline by these short keys:
  - [FBI] [File-Based Import](https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo)
  - [MATCH] [Approving and Matching](https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i)
  - [RENAME] [Renaming Rules](https://support.ynab.com/en_us/how-to-rename-payees-BkotNUSyo)
  - [PAYEES] [Add, Edit and Delete Payees](https://support.ynab.com/en_us/how-to-add-edit-and-delete-payees-rkxMu4Skj)
  - [FRESH] [Plan Resets and Fresh Starts](https://support.ynab.com/en_us/plan-resets-and-fresh-starts-HkXYR_c0q)
  - [IVE] [Income v Expense](https://support.ynab.com/en_us/income-v-expense-Byu1BYWRq)
  - [SB] [Spending Breakdown](https://support.ynab.com/en_us/spending-breakdown-H1H7YxmD0)
  - [TRENDS] [Spending Trends](https://support.ynab.com/en_us/spending-trends-H1inlhzAc)
  - [NW] [Net Worth](https://support.ynab.com/en_us/net-worth-BkwQO5WA5)
  - [CLOSE] [Close or Delete Accounts](https://support.ynab.com/en_us/how-to-close-or-delete-an-account-in-ynab-ry_409Gko)
  - [CHTYPE] [Changing an Account Type](https://support.ynab.com/en_us/changing-an-account-type-a-guide-HJRnSXWko)
  - [TYPES] [Account Types](https://support.ynab.com/en_us/account-types-an-overview-BkmGM0qCq)
  - [EDIT] [Edit and Delete Transactions](https://support.ynab.com/en_us/how-to-edit-and-delete-transactions-BJG4oS1s)
  - [UNDO] [Undo and Redo](https://support.ynab.com/en_us/how-to-fix-mistakes-with-undo-and-redo-HJzO5CfA9)
  - [CATS] [Categories](https://support.ynab.com/en_us/adding-removing-and-customizing-categories-a-guide-HJFO5j909)
  - Also read: Reflect in YNAB, and Plan Settings.
- **api.ynab.com**, OpenAPI v1.95.0:
  - `import_id` and its format;
  - matching of imported transactions;
  - `matched_transaction_id`, `import_payee_name` and `import_payee_name_original`;
  - the order in which a payee name is resolved;
  - the duplicate-`import_id` refusal (HTTP 409, `duplicate_import_ids`).
- **The owner's independent analysis** (`~/Development/ynab_info`):
  - docs 02 §5–6: the transaction import fields, the payee `auto_fill_*` fields and `be_payee_rename_conditions`;
  - docs 05 §4.5 and §6: imported and matched transactions, and the report tokens;
  - docs 07 §1.2 and §6;
  - docs 08: auto-fill at level B, renaming evaluated on the server at level C;
  - docs 10 §6–7: undo and redo through change sets.
- **The real plans' use of these rules**, counted on 2026-12-20 with counts only:
  - The active plan holds 1,654 transactions. 292 of them carry an `import_id`, and none of those ids is in YNAB's file-import format, so they all came in through the API. 280 carry an imported payee name, 34 are matched, and 7 await approval.
  - Of the active plan's 13 accounts, 2 are closed. Of the archived plan's 11 accounts, 6 are closed.
  - The archived plan holds 5,495 transactions and no imports. It is the archive a Fresh Start left behind.

Each rule's standing goes to `docs/ynab-reference.md`.

## User Scenarios & Testing _(mandatory)_

The people in these stories are the household members who own and share plans. As in feature 002, the
feature has no screens. Each story is exercised through the plan's Actions and its derived figures, and is
checked against:

- YNAB's documented behaviour;
- behaviour observed in the Lab plan;
- YNAB's own data for the two real plans.

### User Story 1 - Imported transactions arrive once and match what was entered (Priority: P1)

A household member's bank activity reaches the plan as imported transactions. This can come from a bank
file (OFX, QFX, QIF or CSV) or from an automation that sends transactions with an import id, as the
household's automation does today. Each imported transaction:

- arrives once and only once;
- awaits approval;
- keeps the bank's payee text;
- pairs with a transaction the member already entered, or with a scheduled one, when the two agree, so
  nothing is counted twice.

**Why this priority**: 292 of the active plan's transactions were imported this way and 34 were matched.
Without this rule the household's daily entry path double-counts or loses money.

**Independent Test**: Build the plan's facts, import a file and a batch carrying import ids into them,
and compare the outcome with:

- YNAB's documented examples;
- the Lab plan, given the same file and the same API batch;
- the imported and matched transactions of the active real plan.

The outcome compared: which transactions were created, which were skipped, which matched, and with which
fields.

**Acceptance Scenarios**:

1. **Given** a bank file with a −294.23 outflow dated 2015-12-30 and another of the same amount and date,
   **When** it is imported into an account, **Then** they are given the import ids
   `YNAB:-294230:2015-12-30:1` and `YNAB:-294230:2015-12-30:2` (api.ynab.com, `import_id`).
2. **Given** the same file imported again, **When** it is imported, **Then** nothing new is created,
   because an import id already present in that account is never created twice. This holds even if the
   earlier transaction was deleted or rejected ([FBI]; [MATCH]: "Once a transaction is rejected or
   deleted, it won't import again"; api.ynab.com 409 and `duplicate_import_ids`).
3. **Given** a manually entered −50.00 dated the 3rd, **When** an import of −50.00 dated the 12th reaches
   the same account, **Then** the two are matched into one transaction:
   - it keeps the bank's amount, and the member's payee, memo, date and category;
   - it records the import id and the imported payee;
   - it is cleared, unless reconciled (L-106, observed 2026-12-20);
   - it is approved when the import is a file row ([MATCH]); a match made by an API row awaits approval,
     whatever approval the row brings (L-106, observed 2026-12-20).
     A reconciled transaction matches too, and stays reconciled (L-106).
     If the dates are 11 days apart, the two are not matched (boundary: L-106, observed 2026-12-20).
4. **Given** a scheduled transaction whose next occurrence is the 5th, **When** an import of the same
   amount dated the 7th arrives, **Then** the import matches that occurrence ([MATCH]). An occurrence
   dated after today is not matched: the import arrives on its own and the schedule stays (L-123,
   observed 2026-12-21, 5 days early, through the API and a file).
5. **Given** an imported transaction, **When** it arrives, **Then** it awaits approval and already counts
   in every figure ([MATCH]: "it still impacts your plan"). It carries the category its row brings,
   else the payee's default category, else none (User Story 3; L-109, observed 2026-12-20).
6. **Given** two matched transactions, **When** a member unmatches them, **Then** the import and the
   entered transaction stand apart again: the entered one with the amount, cleared state and approval it
   had before the match, even if they were edited since, and every other edit kept; the import as it was
   when matched (research R4; L-107, observed 2026-12-20).
7. **Given** an imported transaction and an entered one in the same account, with different amounts and
   dates far apart, **When** a member matches them by hand, **Then** they match, and the bank's amount is
   kept ([MATCH]): a transfer's other side moves with it, a reconciled entry stays reconciled, and a
   split, or a split part's other side, is refused until its amount is changed (L-131, L-132, observed
   2026-12-21).
8. **Given** an unapproved import, **When** it is rejected, **Then** it is removed and its import id
   never imports into that account again. An approved transaction can be deleted but not rejected, and
   no import step returns it to awaiting approval ([MATCH]), except an entered transaction an API row
   matches (FR-004, L-106); a member may still mark it unapproved by hand, as YNAB's web app and API do
   (YR-32). Rejecting such a pending match removes only the import and blocks its id: the entered
   transaction stays as it was before the match (L-123, observed 2026-12-21).
9. **Given** an approved transfer, **When** one side is approved, **Then** both sides are approved
   ([MATCH]).
10. **Given** an account reconciled with its last reconciled transaction dated the 20th, **When** a file
    holds transactions dated the 16th and the 17th, **Then** the 16th is left out and the 17th is
    imported, unless the member asks to include older ones ([FBI]: "dated more than three days prior to
    the last reconciled transaction aren't imported").
11. **Given** a CSV whose single amount column is mapped to both inflow and outflow, **When** it is
    imported, **Then** the sign decides the direction, and "swap inflow and outflow" flips it ([FBI]).

---

### User Story 2 - Reports show where the money went and what the household is worth (Priority: P1)

A household member asks the plan, for any range of months:

- what was spent, by category group and category (Spending Breakdown, Spending Trends; [TRENDS]: no
  payee drill-down);
- what came in and went out, by payee and category, with averages and net income (Income v Expense);
- what the household owns and owes at each month's end (Net Worth).

The plan answers exactly as YNAB's reports would.

**Why this priority**: decision 0004 holds YNAB until reconciliation and reports exist. Reports are the
last daily-use figures YNAB computes that this engine does not.

**Independent Test**: For the Lab plan and both real plans, compute every report over:

- each preset range: the last 3, 6 and 12 months, year to date, the previous year, and all dates;
- a custom range.

Compare each report with the web app's Reflect figures for the Lab plan. YNAB's API publishes no report
figure, so for the real plans the check is internal consistency only (SC-003).

**Acceptance Scenarios**:

1. **Given** income of 3,000 categorised to Ready to Assign and a −40 reconciliation adjustment to Ready
   to Assign, **When** Income v Expense is computed for the month, **Then** income is 2,960, listed by
   payee ([IVE]: income is every transaction categorised as Inflow: Ready to Assign).
2. **Given** spending of −120 and a refund of +20 in Clothing, **When** Income v Expense is computed,
   **Then** Clothing's expense is 100 and the refund is not income ([IVE]).
3. **Given** a card payment, a starting balance and activity in a tracking account, **When** Income v
   Expense is computed, **Then** none of them count. A transfer between a budget account and a tracking
   one counts on the budget side: categorised, as an expense of its category ([IVE]); uncategorised, under
   Uncategorized (L-121, YR-80).
4. **Given** a range of several months, **When** Income v Expense is computed, **Then** each row has
   these columns:
   - one per month;
   - an average;
   - a total.
     Net income = income − expenses in every column ([IVE]).
5. **Given** categories whose inflows exceed their outflows in the range, **When** the Spending Breakdown
   is computed, **Then** they are listed apart as positive inflow categories. The others are ranked by
   their share of spending. Hidden categories are included, credit card interest is excluded, and
   categories with no activity are left out ([SB]).
6. **Given** a preset range other than Last Year, **When** any report is computed, **Then** it includes the current, unfinished month ([SB]); Last Year is the previous calendar year (FR-010, L-121).
7. **Given** accounts of every type, **When** Net Worth is computed, **Then** each month shows:
   - assets;
   - debts;
   - net worth = assets − debts.
     Each figure comes from balances on the month's last day, or today's balances for the current month.
     Tracking and loan accounts are included ([NW]; [TYPES]).
8. **Given** Spending Trends over a range, **When** it is computed, **Then** spending in cash and credit
   accounts is grouped by category group and category. The only tracking activity included is
   categorised transfers from cash and credit accounts to tracking accounts ([TRENDS]).

---

### User Story 3 - Payees rename themselves, combine, and fill in what is usual (Priority: P2)

A household member corrects an imported payee once, and every later import of that bank text arrives
under the corrected name. They can combine duplicate payees into one, hide payees they no longer use,
and start a transaction from a payee's usual category.

**Why this priority**: 280 imported payee names in the active plan pass through this rule. Without it,
every import needs correcting by hand.

**Independent Test**: Give payees renaming rules, import texts against them, and combine, hide and delete
payees. Compare each outcome with YNAB's articles and the Lab plan. Compare the derived rules with the
active plan's imported payee names and the payee each one ended up with.

**Acceptance Scenarios**:

1. **Given** an imported payee "AMZN MKTP US*2K4" that a member corrects to "Amazon", **When** a later
   import arrives with the same text in any case, **Then** it arrives as "Amazon". The correction created
   an IS rule ([RENAME]: rules "are not case-sensitive"; IS rules "are automatically created when you edit
   the payee").
2. **Given** a CONTAINS rule "netflix" on payee Netflix, **When** "PAYPAL *NETFLIX.COM 123" is imported,
   **Then** it arrives as Netflix. "XILFTEN" does not match, because CONTAINS is an ordered substring with
   no wildcards ([RENAME]).
3. **Given** several rules on one payee, **When** an import matches any of them, **Then** the payee
   applies (OR) ([RENAME]).
4. **Given** the same rule on two payees, **When** an import matches it, **Then** the rule of the payee
   created most recently wins ([RENAME]; Lab L-108). Of different matching rules, an IS rule wins over
   any CONTAINS rule, then the operand first in folded order (Lab L-108, YR-65).
5. **Given** an imported text marked "don't rename", **When** it is imported again, **Then** it keeps its
   own name, and correcting it creates no rule until that payee is deleted ([RENAME]).
6. **Given** an import with no matching rule, **When** its payee is resolved, **Then** it takes the payee
   with that exact name, or a new payee (api.ynab.com: rename rule, then same name, then new payee).
7. **Given** three payees combined under a new name, **When** the combine is applied, **Then** every
   transaction and schedule of the three uses the new payee ([PAYEES]).
8. **Given** a payee with transactions, **When** it is deleted, **Then** the member picks a replacement
   payee or no payee, and its transactions move to that choice ([PAYEES]). Transfer and payment payees
   cannot be hidden, renamed or deleted on their own: they follow their account ([PAYEES]).
9. **Given** a payee whose transaction was last entered or edited with category Groceries, whatever its
   date, **When** a new transaction is started with that payee or arrives without a category, **Then**
   it takes Groceries; amount and memo stay empty. A member may instead fix the payee's category, which
   later edits do not change, or turn auto-categorising off, which leaves new transactions
   uncategorised. The plan also lists up to five other categories used with the payee (L-109, observed
   2026-12-20; [MATCH]).

---

### User Story 4 - Accounts close, reopen and give way as YNAB allows (Priority: P2)

A household member closes an account they no longer use, reopens it, deletes one entered by mistake, or
replaces an account with one of another type by moving its transactions. Each happens exactly as YNAB
allows.

**Why this priority**: 8 of the household's 24 accounts are closed. Each closure changed the plan's
figures, and the engine must reproduce that.

**Independent Test**: Close, reopen and delete accounts, and move transactions between account types, in
our plan and in the Lab plan. Compare balances, Ready to Assign and schedules.

**Acceptance Scenarios**:

1. **Given** a checking account holding 100, **When** it is closed, **Then** a −100 balance adjustment
   dated today brings it to 0 first, and Ready to Assign falls by 100 ([CLOSE]: "that $100 will be
   deducted from Ready to Assign").
2. **Given** a closed account, **When** it is reopened, **Then** its history is intact and it is open
   again ([CLOSE]).
3. **Given** a closed account with schedules, **When** their dates pass, **Then** none of them is entered.
   "Enter now" still works, and no new schedule can be added to it ([CLOSE]).
4. **Given** an account with any transaction other than its starting balance, **When** deleting it is
   asked, **Then** it is refused with a reason. An account with no history is deleted ([CLOSE]).
5. **Given** any account, **When** its type is changed, **Then** it is refused, because YNAB keeps an
   account's type for life ([CHTYPE]).
6. **Given** transactions moved from a checking account to a tracking account, **When** they are moved,
   **Then** they lose their category and leave the plan from the earliest moved date on. Moved the other
   way, each needs a category ([CHTYPE]).
7. **Given** a liability tracking account replaced by a new loan account, **When** the replacement is
   applied, **Then** the old account is zeroed and closed with " (Original)" added to its name (L-113, observed 2026-12-20), its schedules
   are cancelled, and its payment category's target is removed ([CHTYPE]).

---

### User Story 5 - Many transactions changed at once (Priority: P2)

A household member selects several transactions and, in one step, does any of these: approve or reject,
mark cleared or uncleared, flag, set the memo, categorise, move to another account, duplicate, or delete.
The step applies all or nothing, and only where YNAB allows it.

**Why this priority**: weekly approval of imports is a bulk step. Without it, each import is approved one
at a time.

**Independent Test**: Apply each bulk operation to mixed selections. Check that every transaction changes,
or none do, and compare with the Lab plan.

**Acceptance Scenarios**:

1. **Given** ten unapproved imports, **When** they are approved together, **Then** all ten are approved
   in one operation, and one undo reverses it whole ([MATCH]: bulk approve; [UNDO]).
2. **Given** a selection that includes an approved transaction, **When** rejecting is asked, **Then** the
   whole step is refused with a reason ([MATCH]: transactions can be rejected only before they're
   approved).
3. **Given** a selection, **When** it is categorised as a credit card payment, or its payee is renamed,
   **Then** it is refused, because YNAB allows neither in bulk ([EDIT]).
4. **Given** a selection, **When** it is duplicated, **Then** each copy keeps the original's date,
   amount, payee, category, memo, flag, split parts and cleared state, a reconciled one becoming cleared,
   and starts approved, not imported and not matched ([EDIT]: duplicate; L-114, observed 2026-12-20).
5. **Given** a selection moved to another account, **When** it is moved, **Then** User Story 4's rules
   for the target account apply to each transaction ([EDIT]: move to account; [CHTYPE]).

---

### User Story 6 - Undo and redo any step (Priority: P3)

A household member undoes the last steps they took in the plan, in reverse order, and redoes them, as
YNAB's web app allows for every action in the plan and the registers ([UNDO]).

**Why this priority**: today only auto-assign can be undone (YR-60). Every other mistake must be repaired
by hand.

**Independent Test**: Apply each Action, undo it, and check the facts equal those before it. Redo it, and
check they equal those after it.

**Acceptance Scenarios**:

1. **Given** any Action a member took, **When** it is undone, **Then** the plan's facts and every derived
   figure are as they were before it, and redo brings them back ([UNDO]).
2. **Given** a bulk step or an auto-assign, **When** it is undone, **Then** it is undone as one step
   ([UNDO]; YR-60).
3. **Given** a step undone, **When** another member has since changed the same facts, **Then** the undo
   is refused with a reason rather than overwrite their change (constitution V).
4. **Given** an undo, **When** it is applied, **Then** it is recorded like any Action, so it syncs and
   can be audited (constitution V), and it reverts the facts rather than offsetting them: undoing a
   manual assignment removes the movement it recorded, so Recent Moves no longer lists it, and redo
   brings it back (L-115, observed 2026-12-21).

---

### User Story 7 - Fresh Start and Plan Reset (Priority: P3)

A household member starts over:

- **Fresh Start** keeps the plan's structure in a new plan and leaves the old one archived.
- **Plan Reset** returns every unspent assigned amount to Ready to Assign.

**Why this priority**: the archived real plan is the product of a Fresh Start. The household will do it
again.

**Independent Test**: Run each on a plan with history. Compare what is kept with YNAB's article and the
archived real plan.

**Acceptance Scenarios**:

1. **Given** a plan with history, **When** a Fresh Start runs, **Then** the new plan holds:
   - every account, closed ones still closed, and for each open one a 0.00 Starting Balance dated today,
     cleared (Lab L-116);
   - the categories and groups, hidden ones hidden;
   - the targets;
   - the schedules;
   - expected income;
   - the account and category notes, loan terms and renaming rules (L-116);
   - the payees, with no history for auto-categorisation to learn from (L-116).
     It holds no other transactions and no assignments, under the name the person gives, and every
     record in it is new. It cannot be backdated ([FRESH]).
2. **Given** a Fresh Start, **When** it completes, **Then** the old plan keeps its identity, is renamed
   "<name> (Archived on YYYY-MM-DD)" (L-116), and stays fully usable ([FRESH]).
3. **Given** a plan, **When** a copy of it is asked for, **Then** there is none: YNAB offers none
   ([FRESH]: "Can I copy or duplicate my entire plan in YNAB? No."), and Fresh Start is the way.
4. **Given** a current month with 400 of unspent assigned money and assignments in future months, **When**
   a Plan Reset runs, **Then** the 400 and every future assignment return to Ready to Assign, and card
   payment categories keep theirs ([FRESH]).

---

### User Story 8 - The last open questions about YNAB's figures are settled (Priority: P2)

Three of YNAB's figures still rest on our hypothesis (register C-16, C-18, C-19). Each is settled in the
Lab and the engine follows what YNAB shows.

**Why this priority**: a figure on a hypothesis may differ from YNAB. Each one lies in a path the
household uses: inflows to cards, weekly targets.

**Independent Test**: For each conflict, run its Lab recipe, record the reading in the register, and
check the engine's tests follow it.

**Acceptance Scenarios**:

1. **Given** C-16's recipe (Lab L-118), **When** it runs in the Lab, **Then** the register records what fills YNAB's
   "inflow from debt accounts" line, and the Ready to Assign breakdown shows it as YNAB does: the line
   holds what transfers on a credit card account add to Ready to Assign (new debt moved into a budget
   account, a payment beyond what the card owes), and the Ready to Assign inflows line holds the rest
   of the month's income, a loan's draw filed to Ready to Assign included; income filed to Ready to
   Assign on a card in debt is on neither. A card payment category's Funded Spending is its activity
   less the payments from non-card budget accounts, and its Payments Made every budget-account
   transfer into the card, another card's included (L-118, observed 2026-12-21).
2. **Given** a weekly target repeating every 2 or more weeks (C-18, Lab L-119), **When** YNAB is asked
   for one, **Then** none can be made: the web app's weekly target takes only a weekday, its custom
   target repeats by months or years, and the API's weekly frequency takes no interval (observed
   2026-12-21). Ours refuses one too, a migration included, so the engine keeps no rule for it.
3. **Given** a partly covered week of such a target (C-19, Lab L-120), **When** it is sought, **Then**
   it cannot arise, as such a target cannot exist; C-19 closes with C-18.

---

### User Story 9 - The migration brings imports, matches and payee rules across (Priority: P1)

The migration carries each real plan's:

- import ids and imported payee names;
- matches;
- approval states;
- the renaming rules they imply.

After the migration, the next import behaves as YNAB's would.

**Why this priority**: without the import ids, the household's automation would re-create 292
transactions at cutover.

**Independent Test**: Migrate both real plans. Check that every import id, imported payee name, match and
approval state equals YNAB's. Check that re-sending any already imported transaction creates nothing.

**Acceptance Scenarios**:

1. **Given** the active plan, **When** it is migrated, **Then** its 292 import ids, 280 imported payee
   names, 34 matches and 7 unapproved transactions are carried exactly (constitution VI: the migration
   reproduces YNAB's plan; counts of 2026-12-20).
2. **Given** a migrated plan, **When** an already imported transaction is sent again, **Then** it is
   refused as a duplicate (api.ynab.com: 409 and `duplicate_import_ids`).
3. **Given** a migrated imported transaction whose payee differs from its imported payee name, **When**
   the migration runs, **Then** an IS rule from that imported text to that payee exists. It is the one
   YNAB would have created when the payee was corrected ([RENAME]); the latest correction wins.

### Edge Cases

- An import whose amount and date match two entered transactions: it matches the one with the closest
  date (L-106, observed 2026-12-20), then the earliest entered (Clarifications; hypothesis).
- A zero-amount row in a file: imported. [FBI] states the recent change, while its own error text still
  says the opposite. Settled by L-117 (2026-12-20).
- A split cannot match several imports: matching is one-to-one ([MATCH]).
- Matching across accounts never happens. Manual matching needs one account register ([MATCH]).
- A split transaction is a match candidate by its total, for one import only (L-106, observed 2026-12-20).
- A reconciled transaction is a match candidate. The amounts are equal, so nothing locked changes, and it
  stays reconciled (L-106, observed 2026-12-20: the hypothesis that it is never a candidate was wrong).
- The same import id sent from two devices: the first applied creates it, the second is reported as a
  duplicate. Both operations stay in the operation log as the audit record (constitution V).
- An import into a closed account is created, and the account stays closed (FR-006).
- A file import dated before the account's starting date: imported, as YNAB does against its article
  ([FBI] says it is left out; Lab L-122, observed 2026-12-21, YR-77). Only the reconciled cut-off applies
  (FR-006).
- A matched transaction deleted: its import id stays blocked in that account ([FBI]).
- Renaming rules never rename past transactions: they apply only to later imports ([RENAME]).
- Closing a card that holds debt: the adjustment's effect on the card's payment category is settled in
  the Lab, as [CLOSE] states only a positive balance.
- A Plan Reset in a month with cash overspending: the reset covers it, as YNAB's "Reset Available
  Amounts" sets every category's available to zero and leaves Ready to Assign holding the cash
  ([FRESH]; client `SetAvailableAmountToZero`). Corrected during T045: the earlier reading, that the
  overspending stays, had no source.
- Undo of a step whose facts another member has since changed: refused (User Story 6).
- Net Worth with a future-dated transaction, or a closed account: whether they count is settled in the
  Lab, as [NW] is silent.

## Requirements _(mandatory)_

### Functional Requirements

**Import and matching**

- **FR-001**: The plan MUST import transactions from OFX, QFX, QIF and CSV files into one account,
  honouring each file option YNAB offers:
  - for CSV: column mapping, a single signed amount column, no header row, swap inflow and outflow,
    and a date format; the mapping is remembered per account;
  - for OFX, QFX and QIF: importing memos, swapping payee and memo, swapping inflow and outflow.
    ([FBI])
- **FR-002**: Every imported transaction MUST carry an import id that is unique within its account. A
  file's rows MUST get `YNAB:<milliunits>:<ISO date>:<occurrence>`, where occurrence counts the rows of
  the same amount and date within that import, from 1. An import id already present in the account, including one deleted or rejected,
  MUST never be created again, and the import MUST report which ids it skipped (api.ynab.com; [FBI];
  [MATCH]).
- **FR-003**: An imported transaction MUST:
  - as a file row, await approval and arrive cleared (L-117, observed 2026-12-20); as an API row, keep the
    approved and cleared values it brings (api.ynab.com accepts both on create), awaiting approval and
    uncleared when it brings none (L-117, observed 2026-12-20);
  - count in every figure;
  - keep the payee text as imported and the original statement text. A file row's payee text is the
    statement text with each word's first letter upper-case and the rest lower-case ("LAB117 NEW" →
    "Lab117 New"); an API row's is kept as sent (L-117, L-106, observed 2026-12-20). YNAB's server also
    drops some letter-and-digit words from a file row's text ("T016 FILE ALPHA" → "File Alpha", "AB12
    CD34 GAMMA" → "Ab12 Gamma"; L-122, observed 2026-12-21) by a rule not yet known: open conflict C-22;
  - take its payee as research R5 orders it: the payee whose name is the text, if renaming is off for
    it; else the matching renaming rule that YR-65 ranks first; else the payee with that name, compared as rules
    are (L-108); else a new
    payee;
  - carry the flag and category its row brings, when it brings them (api.ynab.com accepts both on
    create; a file row brings neither);
  - take the payee's default category (FR-013) when it brings none.
    (api.ynab.com; [MATCH]; L-109)
- **FR-004**: An imported transaction MUST match an unmatched transaction that is not imported, reconciled
  or not (L-106), in the
  same account, with the same amount, dated within 10 days either side, inclusive; among several,
  the closest date, then the earliest entered (Clarifications). That transaction may be
  user-entered or a scheduled occurrence dated today or before (L-123). The match:
  - keeps the bank's amount, and the entered payee, memo, date and category;
  - records the imported payee, and the import id: on the live row for a file row, on the matched
    partner alone for an API row, where it still makes a re-send a duplicate (L-122, observed
    2026-12-21);
  - approves the result when the import is a file row ([MATCH]); a match made by an API row leaves it
    awaiting approval, whatever approval the row brings (L-106, observed 2026-12-20);
  - keeps the entered transaction live and the imported row as its matched partner, so unmatching
    restores both; the live row becomes cleared, unless reconciled, whatever the import brings (L-106,
    observed 2026-12-20).
    Matching MUST be one-to-one. An imported transaction's state on arrival follows FR-003.
    (api.ynab.com; [MATCH])
- **FR-005**: A household member MUST be able to:
  - match an imported transaction with an entered one in the same account whatever their dates and
    amounts, keeping the bank's amount and the entered one's cleared state and approval (L-107);
  - unmatch any match, restoring both sides to how they were when matched;
  - approve;
  - reject an unapproved transaction, which removes it and blocks its import id; a pending match
    gives up only its import, the entered transaction restored as before the match (L-123).
    Approving one side of a transfer MUST approve both. No import step MUST return an approved
    transaction to awaiting approval, except an entered one an API row matches (FR-004); a member's own
    edit may mark it unapproved, on both sides of a transfer, as YNAB's web app and API do (YR-32, lab
    session 7). Unmatching MUST give the live
    transaction back the amount, cleared state and approval it had before the match, even where they
    were edited since, keep its other edits, and re-create the import with the fields and approval it
    had when matched (R4; L-107, observed 2026-12-20: a cleared state edited after the match was
    reverted, a memo edit stayed). A split keeps its parts as they stand; where its total differs from
    the one before the match, it keeps its total and cleared state too, as does a split part's other
    side whose amount its split changed (L-126, L-128 and L-129, observed 2026-12-21; its approval is
    kept as well, which L-126 could not tell apart). ([MATCH])
- **FR-006**: A file import MUST leave out rows dated more than three days before the account's last
  reconciled transaction, unless the member asks to include them ([FBI]; L-122, observed 2026-12-21: 4
  days before skipped, 3 days before imported). A row dated before the account's starting balance is
  imported (L-122, observed 2026-12-21, where [FBI] says it is not). An import with an import id (the
  API's path) applies no cut-off (L-117, observed 2026-12-20: rows dated 10 days before the last
  reconciled one and 5 days before the starting balance were created). An import into a closed account MUST be created, leaving the account
  closed (L-117, observed 2026-12-20, through the API). A file the parser cannot read MUST be refused whole, listing every bad line (kept ours, R15).

**Reports**

- **FR-007**: Income v Expense MUST, for a range of months and over cash and credit accounts:
  - count as income every amount categorised to Ready to Assign, by payee;
  - count as expenses every other amount, by group and category, refunds netted, an inflow left in a
    category netting it below zero; uncategorised amounts as one row of their own; the Credit Card
    Interest category left out (L-110, observed 2026-12-20);
  - leave out transfers between budget accounts, card payments, starting balances (a transaction whose payee is the plan's Starting Balance payee and whose category is Ready to Assign or none), and the rows of tracking accounts themselves; a transfer between a budget account and a tracking one counts on the budget side, under its category or, with none, Uncategorized (L-121; YR-80);
  - give monthly columns, an average and a total, with net income = income − expenses in each; the
    average is the total divided by the months in the range, the current month included, exact: YNAB rounds it, as every report figure, only for display (L-110: 35.00 over 3 months shown 11.67; L-121: one month's −51.925 shown −51.92 and three months' −1,694.834 shown −564.94; YR-80).
    ([IVE])
- **FR-008**: Spending Breakdown and Spending Trends MUST, for a range:
  - give each category's spending, grouped by category group, from cash and credit accounts;
  - in the Spending Breakdown, list apart the categories whose inflows exceed their outflows ([SB]);
    Spending Trends does not: a month whose inflows exceed its outflows shows negative spending (L-110,
    observed 2026-12-20: −5.00);
  - leave uncategorised amounts out of Spending Trends (L-110: its total equals the categories' alone);
  - include hidden categories;
  - exclude the plan's Credit Card Interest category, a system category YNAB creates and never deletes
    ([CATS]; L-110: one per plan, created on first use, listed by the API from then on, left out of
    every report and its filters), and categories with no activity;
  - give Spending Trends a per-month column, an average and a total, as Income v Expense;
  - filter by category and account.
    ([SB]; [TRENDS])
- **FR-009**: Net Worth MUST give, for each month in a range, assets, debts and their difference.
  Balances are taken on the month's last day, or today for the current month, over every account type,
  with filtering by account ([NW]). Each account counts by the sign of its balance: positive to assets,
  negative to debts, whatever its type. A closed account counts with its balance, which closing brings
  to zero (L-111, observed 2026-12-20: a checking account at −535.17 counted as a debt, a closed one at
  −1.17 too).
- **FR-010**: Every report MUST offer YNAB's preset ranges: this month, the last 3, 6 and 12 months and
  year to date, each ending at the current month; the previous calendar year; and all dates, from the
  plan's first month to the current month (L-121, observed 2026-12-21: the seven presets of Reflect). It MUST
  also offer a custom range; a range that ends before it starts MUST be refused. A range never starts
  before the plan's first month: earlier months are left out, not shown empty, and averages divide by the
  months shown; a range wholly before the first month shows the first month alone (Lab L-121, observed
  2026-12-21: "Last Year" in a plan begun in October 2026 shows October 2026).

**Payees**

- **FR-011**: The plan MUST hold renaming rules per payee, of kind IS or CONTAINS:
  - matching is case-insensitive: both texts are lower-cased, accented capitals included, with no
    Unicode normalisation, so a decomposed letter does not match its composed form; accents are
    significant (L-108, YR-64);
  - several rules on one payee combine with OR;
  - when an imported text matches several rules, an IS rule wins over a CONTAINS rule, then the operand
    first in folded order, then, among identical rules on different payees, the one on the payee created
    most recently (L-108, YR-65).
    Correcting an imported transaction's payee MUST create or update an IS rule. Rules MUST apply only to
    later imports, but for one a correction creates: it also gives its payee to the text's other
    unapproved imports still under the corrected one's old payee; moving the rule renames none (L-134).
    ([RENAME])
- **FR-012**: A household member MUST be able to:
  - turn renaming off for an imported text, which makes it a payee of its own whose renaming is off;
  - combine payees, moving every transaction, schedule and renaming rule to the kept name; a rule identical to one the kept payee holds is kept once, where YNAB lists it twice (L-108; kept ours, YR-82);
  - hide payees;
  - delete a payee, moving its transactions to a replacement or to no payee.
    Transfer and payment payees MUST follow their account and refuse being renamed, hidden or deleted on
    their own. ([RENAME]; [PAYEES])
- **FR-013**: Each payee MUST carry a categorisation setting, as YNAB's Manage Payees offers (L-109):
  - **history** (the default): its default category is the category of its transaction last entered or
    edited with one, whatever that transaction's date; Ready to Assign counts, a split does not change
    it, nor does an uncategorised one, nor one awaiting approval until it is approved (L-133);
  - **chosen**: a category the member picks, which later entries and edits do not change; returning to
    history keeps it until the next entry or edit;
  - **off**: no default.
    A transaction created without a category, imported or entered, MUST take the payee's default. The
    plan MUST also give up to five other distinct categories used with the payee, Ready to Assign
    included, uncategorised left out; their order is open (L-109 fits date order once and frequency
    once). Amount and memo are not filled in: YNAB's web app offers no such setting (L-109), although
    its data model holds `auto_fill_amount` and `auto_fill_memo` (ynab_info docs 02, level B).

**Accounts**

- **FR-014**: Closing an account holding a balance MUST first record an adjustment that brings it to
  zero: payee Manual Balance Adjustment, memo "Closed Account", cleared, dated the member's today. For
  a budget account, positive or negative, a card in debt included, it MUST be categorised to Ready to
  Assign; on a loan or tracking account it carries no category, and on a loan its debt type is balance
  adjustment (L-111 and L-112, observed 2026-12-20 on a checking account, a card in debt, an auto loan
  and a tracking asset). A closed account MUST enter no
  scheduled occurrence and accept no new schedule, and it MUST reopen with its history intact. ([CLOSE])
- **FR-015**: An account MUST be deletable only while it holds no transaction other than its starting
  balance, which is deleted with it. Its type MUST never change. Moving transactions into a tracking
  account MUST drop their categories, and moving them into a budget account MUST require one, except a transfer side whose other side is
  also in a budget account: then neither side carries a category, and the staying side's category is
  dropped (feature 001's `transfer.category`). A move MUST refuse: a loan or closed target account,
  which YNAB's move menu does not offer; a transfer onto its own other side; and an import id already
  present or blocked in the target account. A reconciled transaction MUST move, keeping its cleared
  state. A moved transfer's other side is re-pointed to the target account and takes that account's
  new-transaction cleared state (cleared in a cash account, else uncleared), and a matched transaction
  moves with its partner. A transfer between two budget accounts whose side moves into a tracking
  account leaves the other side uncategorised (L-114, observed 2026-12-20; the refusals of a transfer
  onto itself and of an import id were not exercised). Deleting an account MUST keep every refusal features 001 and 002 give (a schedule or part,
  another account's transfer, a live paired loan category, and its payment category's assignments,
  targets, snoozes or transactions); only its own starting balance no longer refuses it. Its starting
  balance, payment category, transfer payee, blocked import ids and import settings go with it. ([CLOSE]; [CHTYPE])
- **FR-016**: Replacing a liability tracking account with a new loan account MUST, for the old account:
  zero it, close it, add " (Original)" to its name, cancel its schedules, and remove its payment category's
  target ([CHTYPE]). The zeroing is the closing adjustment of FR-014. The new loan account takes the old
  name, a starting balance of the old balance dated today, and a paired category, existing or new (L-113,
  observed 2026-12-20).

**Bulk, undo and lifecycle**

- **FR-017**: Approving, rejecting, clearing, unclearing, flagging, setting the memo, categorising,
  moving, duplicating and deleting MUST each apply to a selection as one all-or-nothing operation. A
  duplicate MUST copy date, amount, payee, category, memo, flag, split parts and cleared state, a
  reconciled one becoming cleared, and start approved, with no import fields and no match; a loan
  transaction's debt type is copied; a duplicated transfer creates a new transfer with both sides, the
  other side taking its account's new-transaction cleared state (L-114, observed 2026-12-20). Bulk
  renaming of payees and bulk categorising as a card payment MUST be refused. ([EDIT]; [MATCH])
- **FR-018**: Every Action a household member takes MUST be undoable and redoable as one step:
  - an undo MUST restore the facts it changed;
  - it MUST be recorded as an Action;
  - it MUST be refused when another member has since changed those facts.
    Undoing an import removes what it created and reverses its merges, without blocking import ids.
    Undoing a rejection or a deletion restores the transaction and lifts its import id's block. Fresh
    Start, membership changes and the migration's writes are not undoable, as no YNAB undo reaches them
    ([UNDO]; [FRESH] offers no rollback).
- **FR-019**: Fresh Start MUST (Lab L-116, observed 2026-12-21, unless marked):
  - create a plan, under the name the person gives, with new identities for everything in it, holding
    the old plan's settings, every account (closed ones closed, loan terms kept), a 0.00 Starting Balance
    dated today and cleared for each open account (to Ready to Assign on a budget account), groups and
    categories (hidden ones hidden, card payment categories included), targets, schedules (a closed
    account's too), account and category notes, payees and their renaming rules; flag names, expected
    income and members are carried too ([FRESH]; the Lab plan had none to observe);
  - create no other transactions and no assignments;
  - rename the old plan "<name> (Archived on YYYY-MM-DD)", which keeps its identity and stays usable.
    It MUST NOT be backdated. ([FRESH])
- **FR-020**: Plan Reset MUST return the current month's unspent assigned money and every future
  assignment to Ready to Assign, leaving card payment categories' money in place ([FRESH]).

**Evidence and migration**

- **FR-021**: Conflicts C-16, C-18 and C-19 MUST be settled in the Lab, with the engine following YNAB.
  Every rule of this feature MUST have its row in `docs/ynab-reference.md` with its standing.
- **FR-022**: The migration MUST carry every import id, imported payee name, original statement text,
  match and approval state. It MUST also carry the IS rules implied by imported transactions whose payee
  differs from the imported name, the latest correction winning. YNAB's API publishes no renaming rule
  and no "don't rename" setting, so the owner re-enters CONTAINS rules, hand-made IS rules and "don't
  rename" payees from YNAB's Manage Payees at cutover. A match whose partner the API does not return is
  carried without it, and unmatching it is refused. Re-running the migration on an unchanged plan MUST
  change nothing.

### Key Entities

- **Import**: one run of a file or a batch into one account. It reports what it created, skipped and
  matched.
- **Imported transaction fields**: import id (unique per account), imported payee name, original
  statement text, the matched transaction, and awaiting approval.
- **Blocked import id**: an import id deleted or rejected in an account, which never imports there again.
- **Renaming rule**: a payee's IS or CONTAINS text, with its creation order. A payee may refuse renaming.
- **Report** (derived): Income v Expense, Spending Breakdown, Spending Trends and Net Worth, for a range
  and filters.
- **Undo step**: the inverse of a recorded Action, with the facts it restores.
- **Fresh Start**: the act that creates a plan from another's structure and archives the original.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: For the active real plan, the migration carries all 292 import ids, 280 imported payee
  names, 34 matches and 7 unapproved transactions with 0 differences. Re-sending every one of the 292
  creates nothing.
- **SC-002**: For the Lab plan, the same bank file and API batch imported in YNAB and in ours give the
  same created, skipped and matched transactions, comparing date, amount, payee, category, memo,
  cleared, approved, flag, import id, imported payee names and match.
- **SC-003**: For every month of the Lab plan, the four reports match the web app's Reflect figures to the
  milliunit for every preset range (Lab L-121). YNAB's API publishes no report figure, so the real plans
  have no report oracle; their reports are checked for internal consistency only: Net Worth's net equals
  the sum of the account balances the reconciliation proves, and Income v Expense's and the spending
  reports' per-category figures equal the category activity it proves, less transfers to tracking where
  excluded.
- **SC-004**: Every Action, undone, leaves facts equal to those before it, and redone, equal to those
  after it (a property over generated plans).
- **SC-005**: Every case YNAB refuses (a duplicate import id, rejecting an approved transaction, deleting
  an account with history, changing a type, a bulk payee rename) is refused with a reason and stores
  nothing.
- **SC-006**: C-16, C-18 and C-19 are closed in the register, and no rule of this feature lacks a register
  row and its evidence.
- **SC-007**: Every rule has acceptance examples from YNAB's documentation or its register row, written as
  tests that failed before the rule existed (constitution VI).

## Assumptions

- Direct bank linking through aggregators stays out of scope. Its imports would arrive through the same
  import rules (FR-002 to FR-006), so the rules are built once.
- The household's automation keeps sending import ids. Feature 008's public API will call FR-002 to
  FR-005's Actions, the one write path (constitution III).
- The four web reports are mirrored. The mobile "Income vs. Spending" verdict (±5%) is a presentation of
  Income v Expense, left to the app feature that shows it.
- Undo spans what a member did in the plan. Its depth and whether it survives a reload are the app's
  concern. The engine guarantees each step's inverse.
- Payee geolocation, per-account notices (level C, server side), Days of Buffering (absent from YNAB) and
  multi-currency plans stay out, as in feature 002.
- Plan copy is not built: YNAB offers none ([FRESH]). Register row YR-17 is closed by Fresh Start.
- A new decision record supersedes decision 0006's feature table. The app and the later features each
  move one number up before this feature's PR opens.
- The Lab plan stays the only plan written to. A Fresh Start, which creates a plan and archives the one it
  runs on, is run only on the Lab plan, with the owner's approval at that moment, never on a real plan.
  YNAB cannot copy a plan, so there is no disposable copy to run it on.
