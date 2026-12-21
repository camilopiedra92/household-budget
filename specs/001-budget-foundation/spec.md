# Feature Specification: Budget Foundation — Plan Model, Budgeting Rules and YNAB Migration

**Feature Branch**: `001-budget-foundation`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Budget foundation: plan model, budgeting rules and YNAB migration. A household (two people today) replaces paid YNAB with its own app. Each person owns several plans (a shared household plan, personal plans, one per trip), each in a single currency and shared only with the people its owner chooses. This first feature delivers no screens: it delivers the plan model, the budgeting rules that compute every number YNAB shows, and a migration that brings a full YNAB plan across. The migration is the proof that the rules are right. [...] Out of scope for this feature: screens, sign-in, sync between devices, the public API, scheduled transactions, targets, reconciliation and reports (later features); bank connections and multi-currency plans (not planned)."

## Clarifications

### Session 2026-12-12

- Q: Should a transaction dated in the future work as YNAB does it, as a scheduled
  transaction, and so move to the scheduled-transactions feature? → A: Yes. As in YNAB, an
  entry dated after today is a scheduled transaction and does not affect the plan; this
  feature refuses transactions dated after today, and scheduled transactions (with their
  migration) arrive with their own feature.

## User Scenarios & Testing _(mandatory)_

The people in these stories are the household members who own and share plans. This feature
has no screens, so each story is exercised through the plan's operations and verified against
YNAB's documented behaviour or YNAB's own exported figures.

### User Story 1 - Budgeting rules compute YNAB's numbers (Priority: P1)

A household member records the facts of their money: accounts, categories, transactions,
assignments and moves between categories. The plan answers, for any month, every figure YNAB
would show: each category's assigned, activity and available amounts, Ready to Assign, each
account's balance, and which categories are overspent and how.

**Why this priority**: every later feature (screens, sync, API, targets, reports) shows these
numbers. If they are wrong, nothing built on them can be trusted.

**Independent Test**: build a plan from facts alone, then compare each derived figure with the
outcome YNAB's documentation gives for the same situation.

**Acceptance Scenarios**:

1. **Given** 100 assigned to Groceries this month, **When** 80 is spent from Groceries on a
   credit card, **Then** Groceries shows 20 available and that card's payment category gains
   80 available.
2. **Given** 20 assigned to Groceries this month, **When** 80 is spent from Groceries on a
   credit card, **Then** the payment category gains 20 and Groceries shows -60 as credit
   overspending; when the month rolls over, Groceries starts next month at 0, next month's
   Ready to Assign is unchanged, and the 60 remains as card debt not covered by the payment
   category ([Handling Overspending](https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi)).
3. **Given** 0 assigned to Dining this month, **When** 50 is spent from Dining out of a
   checking account, **Then** Dining shows -50 as cash overspending this month, starts next
   month at 0, and next month's Ready to Assign is 50 lower.
4. **Given** an inflow of 1,000 to Ready to Assign, **When** 600 is assigned this month and
   300 next month, **Then** Ready to Assign shows 100, because money assigned to any month
   has a job.
5. **Given** today is 12 December, **When** a transaction dated 13 December is recorded,
   **Then** it is refused: an entry dated after today is a scheduled transaction in YNAB
   and does not affect the plan
   ([Scheduled Transactions](https://support.ynab.com/en_us/scheduled-transactions-a-guide-BygrAIFA9)).
6. **Given** a transaction of 300 split into 100 Groceries, 150 Household and 50 Gifts,
   **When** the month's figures are computed, **Then** each category's activity moves by its
   own part.
7. **Given** 200 available in Vacation, **When** 50 is moved from Vacation to Car Repair,
   **Then** Vacation shows 150 and Car Repair gains 50, and Ready to Assign is unchanged.
8. **Given** 100 available in Groceries at the end of a month, **When** the next month
   begins, **Then** Groceries starts that month with 100 available (positive balances roll
   over).
9. **Given** a payment of 500 from checking to a credit card, **When** figures are computed,
   **Then** the card's payment category available decreases by 500, checking decreases by
   500, the card's balance moves 500 towards zero, and no spending category changes.
10. **Given** a refund of 40 to Groceries on a credit card that owes at least 40 from
    earlier spending, **When** figures are computed,
    **Then** Groceries available increases by 40 and the card's payment category decreases
    by 40.
11. **Given** a transfer between two budget accounts, **When** figures are computed,
    **Then** both balances change and no category or Ready to Assign changes.
12. **Given** a transfer from a budget account to a tracking or loan account, **When** it is
    recorded with a category, **Then** that category's activity reflects it
    ([Transfer Transactions](https://support.ynab.com/en_us/transfer-transactions-a-guide-HJOsZz4Jj));
    recorded without one, it is kept and counts under Uncategorized (corrected 2026-12-12 by
    Lab L-94, where YNAB's web app saves it flagged "This needs a category").
13. **Given** 0 available in Dining, **When** 50 is spent from checking and 20 on a credit
    card in the same month, **Then** cash spending counts first: 50 is cash overspending and
    20 is credit overspending, the category is shown as cash-overspent (red), and next
    month's Ready to Assign is 50 lower. The split of the amounts is hypothesis H2 in
    research R8, decided by the oracle
    ([Handling Overspending](https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi)).
14. **Given** Ready to Assign is 0 this month and more is assigned in a future month than the
    plan holds, **When** figures are computed, **Then** that future month's Ready to Assign is
    negative while this month's stays 0
    ([When Ready to Assign is Negative](https://support.ynab.com/en_us/when-ready-to-assign-is-negative-an-overview-HylZA0zCc)).
15. **Given** 0 available in Dining and a credit card with nothing owed, **When** in one month
    50 is spent from checking and a refund of 20 on that card is categorised to Dining (the
    card ends in credit), **Then** Dining shows -30, all of it cash overspending, the card's
    payment category is unchanged, and next month's Ready to Assign is 30 lower (Lab L-1,
    observed 2026-12-12).
16. **Given** scenario 15 (the card ends 20 in credit), **When** 30 more is spent on that card
    the same day with no category, **Then** the card's payment category goes to -20,
    Uncategorized shows -30 of which 20 is cash overspending, and next month's Ready to Assign
    is 50 lower (Lab L-12, observed 2026-12-12).
17. **Given** 40 assigned to Travel, 0 to Dining, and a credit card at 0, **When** on one day
    a refund of 50 is categorised to Gifts and the card is used for 30 in Dining and 40 in
    Travel, in either order, **Then** Travel takes the refund's 50 first: Dining shows -30 of
    which 10 is cash overspending, the payment category moves -10, and next month's Ready to
    Assign is 50 lower, 40 assigned plus 10 (Lab L-24, L-25, observed 2026-12-12).
18. **Given** the same, **When** the refund is on the 1st, Dining's 30 on the 5th and Travel's
    40 on the 10th, **Then** Dining spent the card's credit on its own date: Dining -30, all
    cash overspending, the payment category moves +20, and next month's Ready to Assign is 70
    lower (Lab L-27, observed 2026-12-12). Scenarios 15 to 18 follow register YR-35.

---

### User Story 2 - Migrate a YNAB plan with identical figures (Priority: P4)

A household member brings an existing YNAB plan across: accounts, category groups and
categories (hidden ones included), payees, every transaction with its splits, transfers,
flags, cleared state and memos, and every month's assignments. Afterwards the plan shows,
for every category and every month, exactly the figures YNAB shows.

**Why this priority**: it moves the household off YNAB, and it is the strongest proof of
Story 1: years of real data, judged by YNAB's own numbers. It comes last because it writes
through the operations of Story 4 into the plans of Story 3.

**Independent Test**: migrate a plan, then run the reconciliation against YNAB's plan and
register exports for the same plan and date; it must report zero differences.

**Acceptance Scenarios**:

1. **Given** the shared household plan (the 2026 fresh start) with a fresh export and its
   snapshot, **When** it is migrated, **Then** for every category and every month in YNAB's plan export
   the assigned, activity and available figures match exactly, and every account's balance
   matches YNAB's.
2. **Given** the archived shared household plan (June 2022 to its archiving on 2026-03-02)
   with a fresh export and its snapshot, **When** it is migrated, **Then** the same exact match holds for every category and
   month in that export.
3. **Given** a plan that has already been migrated, **When** the migration runs again on
   the same YNAB plan, **Then** nothing in the plan changes.
4. **Given** a plan in YNAB that changed after its first migration (a transaction added,
   one edited, one deleted), **When** the migration runs again, **Then** the plan reflects
   exactly those changes and the figures again match YNAB.
5. **Given** a migration that fails part-way, **When** it stops, **Then** the plan is left
   exactly as it was before the run began.
6. **Given** a completed migration, **When** the reconciliation finds any difference,
   **Then** it lists each differing category, month and figure, with YNAB's value and the
   plan's value.

---

### User Story 3 - Several plans per person, each shared by choice (Priority: P3)

Each person owns several plans: a shared household plan, personal plans, one per trip. Each
plan has one currency and its own accounts, categories and transactions. The owner chooses
who else is a member.

**Why this priority**: it is how the household actually budgets, but a single plan already
proves Stories 1 and 2.

**Independent Test**: create two plans in different currencies for one person, share one
with a second person, and check that each plan's facts and figures are independent and that
membership is recorded as chosen.

**Acceptance Scenarios**:

1. **Given** a person who owns a plan in COP, **When** they create a second plan in EUR,
   **Then** each plan holds only its own facts, and amounts in one never appear in the
   other's figures.
2. **Given** a plan owner, **When** they add another person as a member, **Then** that
   person is recorded as a member of that plan only.
3. **Given** a member who is not the owner, **When** they try to change the plan's
   membership, **Then** the change is refused.
4. **Given** a plan, **When** its currency and decimal places are set, **Then** every amount
   in the plan is in that currency and is held exactly to the plan's precision.

---

### User Story 4 - Invalid facts are refused, never stored (Priority: P2)

Whatever records a fact (a later screen, the API, the migration), a fact that breaks a rule
is refused with a reason, and nothing about it is stored.

**Why this priority**: every write, the migration's included, goes through the operations
whose refusals this story defines, so it comes right after the rules of Story 1.

**Independent Test**: submit each kind of invalid fact and check that it is refused with its
reason and that the plan's facts are unchanged.

**Acceptance Scenarios**:

1. **Given** a plan set to 0 decimal places, **When** a transaction of 10.50 is recorded,
   **Then** it is refused because the amount does not fit the plan's precision; in a plan set
   to 2 decimal places, 10.505 is refused the same way.
2. **Given** a transaction of 300, **When** it is split into parts totalling 290, **Then**
   it is refused because the parts do not add up to the total.
3. **Given** a category in one plan, **When** a transaction in another plan uses it,
   **Then** it is refused exactly as if the category did not exist.
4. **Given** a transfer between two budget accounts, **When** it is recorded with a
   category, **Then** it is refused, because such transfers carry no category.
5. **Given** a fact recorded twice with the same identity, **When** the second arrives,
   **Then** it is recognised as the same fact and stored once.

### Edge Cases

- A credit card spend in a category that is already overspent: all of it is credit
  overspending, and none of it moves to the payment category.
- A credit card with a starting balance owed: the debt exists, but the payment category
  starts with nothing in it.
- A payment to a credit card beyond its payment category's available: the payment category
  goes negative
  ([When Your Credit Card Payment Category is Red](https://support.ynab.com/en_us/when-your-credit-card-payment-category-is-red-a-guide-SJDSr3Q1i)).
  The part that payments from cash made reduces next month's Ready to Assign like cash
  overspending; the part that refunds took back resets without it (where both made it,
  payments count first: ours, unobserved); a payment beyond the
  card's debt also reaches this month's Ready to Assign (docs/ynab-reference.md C-2, settled
  by Lab L-38, L-39 and L-45 on 2026-12-12).
  A card with a positive balance shows that balance as it is, and later spending on it is
  funded by the normal rule (FR-011); anything beyond this is decided by the oracle.
- An inflow assigned to a regular category instead of Ready to Assign: it raises that
  category's available, not Ready to Assign.
- A transaction with no category on a budget account: its amount is activity of the plan's
  Uncategorized category. Whether a negative available there is cash or credit overspending
  when the spending was on a card is open (docs/ynab-reference.md C-5); on a cash account it is
  cash overspending (hypothesis H6 in
  research R8, decided by the oracle; recorded as untested if the reference plans have no
  uncategorised transactions).
- More assigned than is available (Ready to Assign negative): the negative figure is shown,
  not clamped.
- Assignments in future months: they reduce what is left to assign now. Assigning more than
  the plan holds shows as a negative Ready to Assign in every month whose available-to-budget
  total is negative (research R8, H5).
- A month with no transactions or assignments: categories carry their balances forward.
- Hidden categories and categories that no longer receive money: their history still counts.
- A category deleted in YNAB: YNAB has already moved its transactions to the category the
  user chose. The migration receives those as updates, then deletes the category, and the
  figures follow the target category.
- A category that moved between groups: its history follows it.
- A split part that is itself a transfer: FR-015's rules apply to that part (see FR-016).
- Entries dated after the export date in the reference register (2027 and 2028): they are
  YNAB scheduled transactions, not transactions, and this feature neither migrates them nor
  compares them.
- A loan account with a paired category: that category may be used only for payments to
  that loan.
- Names with emoji, accents and dashes of any kind.
- A plan created by a YNAB fresh start: it begins with starting balances and no earlier
  history.
- Amounts at the edge of what a plan can hold: 10,000,000,000 COP (10^13 milliunits) is
  accepted and computed exactly. An amount outside ±(2^53−1) milliunits is refused
  (`amount.unsafe`). A derived sum that would leave that range fails with an error naming
  the account or category; it never returns a wrong value.
- A plan with no transactions or assignments: its figures run from the plan's first month to
  the month after today's, all 0 (docs/ynab-reference.md YR-36: YNAB lists the month after
  its last month).

## Requirements _(mandatory)_

### Functional Requirements

**Plan model**

- **FR-001**: A person MUST be able to own any number of plans.
- **FR-002**: Each plan MUST have exactly one currency and a number of decimal places (0–3),
  both set when the plan is created. A migrated plan takes them from YNAB's currency format
  (the reference COP plans use 2: both exports show amounts such as 238243.10). A new plan
  defaults to the currency's ISO 4217 minor unit, and the owner may choose fewer. Every
  amount MUST be a whole multiple of the plan's smallest step.
- **FR-003**: A plan's owner MUST be able to add and remove members. Only the owner may
  change membership.
- **FR-004**: Each plan MUST hold its own accounts, category groups, categories, payees,
  transactions, assignments and money moves. No fact MAY refer to anything in another plan.
  A reference to another plan's entity MUST be refused with the same answer as a reference
  to one that does not exist.
- **FR-004a**: System categories MUST be kept as YNAB keeps them (register YR-34): Ready to
  Assign, Uncategorized and their group MUST NOT be edited; a card's payment category and the
  Credit Card Payments group MAY only be hidden, and a payment category takes its card's name
  whenever the card is renamed; no category MAY be created in or moved into a system group.
- **FR-005**: Accounts MUST be one of YNAB's types: budget accounts (checking, savings,
  cash, credit card, line of credit), tracking accounts (asset, liability), or loan accounts
  (mortgage, auto, student, personal, medical, other debt), with the behaviours YNAB documents
  for each type ([Account Types](https://support.ynab.com/en_us/account-types-an-overview-BkmGM0qCq)).
  Loan accounts MUST keep their loan details (interest rate, minimum payment, escrow where
  present) and MAY have one paired category, usable only for payments to that loan
  ([Loan Accounts](https://support.ynab.com/en_us/loan-accounts-a-guide-HkNSkPHJi)).
  In this feature a loan account's balance is the sum of its transactions. Interest
  calculation, escrow handling and payoff projections are out of scope. If YNAB's balance for
  a migrated loan differs from that sum, the account-balance reconciliation (SC-001) shows
  it, and this requirement is revised.
- **FR-006**: Every account of type credit card or line of credit MUST have exactly one
  payment category, created with the account. Spending on either type is credit spending.
  Spending on any other budget account is cash spending.

**Facts and derived figures**

- **FR-007**: The plan MUST persist only facts: definitions (accounts, groups, categories,
  payees, membership), transactions and their split parts, assignments per category and
  month, and money moves. Every balance and figure MUST be derived from those facts whenever
  it is asked for.
- **FR-008**: All amounts MUST be exact, counted in thousandths of a currency unit, with no
  rounding error in addition or subtraction. Any division MUST follow a stated rounding rule
  whose parts add up exactly to the whole.
- **FR-009**: For any month, the plan MUST give each category's assigned, activity and
  available amounts, following YNAB's documented rules: positive available rolls over; cash
  overspending resets to zero the following month and reduces that month's Ready to Assign;
  credit overspending does not reduce Ready to Assign and remains as debt on the card. These
  rules apply to standard categories, and the rollover rule also applies to credit card
  payment categories. Of a negative payment-category available, the part that payments from
  cash made reduces the next month's Ready to Assign; the part that refunds took back does not
  (docs/ynab-reference.md C-2, settled 2026-12-12). The Ready to Assign inflow
  category has no available amount, because its amounts feed Ready to Assign (FR-010). The
  Uncategorized category follows the edge case above. The exact computations are research
  R8, H1 to H6.
- **FR-010**: For any month, the plan MUST give Ready to Assign as YNAB defines it,
  including money assigned to future months, overspending carried in from earlier months,
  and inflows to Ready to Assign that land on a credit card or line of credit ("inflow from a
  debt account"). The computation is research R8, H5.
- **FR-011**: Spending on a credit card from a category with money available MUST move the
  funded part to that card's payment category; refunds MUST move it back; payments to the
  card MUST reduce the payment category. The funded part is the card's net spending in the
  category that month, capped by what the category holds after its cash spending (research
  R8, H3). When one category is spent on several cards in one month, how the funded part is
  shared among the cards is hypothesis H3b, decided by each card's payment-category figures in
  both exports.
- **FR-012**: For any date and every account type, the plan MUST give: cleared balance = the
  sum of transactions marked cleared or reconciled dated on or before that date; uncleared
  balance = the sum of uncleared ones; total = cleared + uncleared.
- **FR-013**: The plan MUST identify, per month, which categories are overspent and whether
  the overspending is cash or credit.
- **FR-014**: A transaction MUST NOT be dated after the plan's today. "Today" is the
  current date in the plan's time zone. A future entry is a scheduled transaction, as in
  YNAB, and belongs to the scheduled-transactions feature. The migration is exempt: it carries
  what YNAB holds, and YNAB dates an API-created account's starting balance by its server's
  UTC date, after the plan's today in the evening west of UTC. (Corrected 2026-12-14, Lab
  L-100, register YR-57.)
- **FR-015**: Transfers MUST be recorded as a linked pair, one in each account. A transfer
  between two budget accounts carries no category. A transfer between a budget account and
  a tracking or loan account carries a category on its budget side, or none, which YNAB
  shows as "This needs a category" and counts under Uncategorized. (Corrected 2026-12-12 by
  Lab L-94: YNAB's web app saves it without one; this requirement had refused it.)
- **FR-016**: A transaction MAY be split into two or more parts, each with its own category
  or transfer, amount and memo. A part may be zero, positive or negative, whatever the
  parent's sign. The parts MUST add up exactly to the transaction's amount. A part that is a
  transfer follows FR-015: its pair is a whole transaction in the other account, linked to
  that part, and the category rule is checked per part. Deleting the parent deletes its
  parts' pairs.
- **FR-017**: Transactions MUST keep their payee, memo, cleared state (uncleared, cleared,
  reconciled), approval state, flag colour, date and, on loan accounts, their debt type
  (payment, interest, escrow…). Flag names are a plan setting, one name per colour.
- **FR-017a**: The plan MUST keep its currency and date display formats, a note per month,
  and each account's last reconciliation time. Money moves MUST keep their note, who made
  them and the group (one user action) they belong to.
- **FR-018**: Moving money between categories in a month MUST change the available amounts
  of both categories and nothing else.

**Writing facts**

- **FR-019**: Every change to a plan's facts MUST go through a named operation that checks
  its rules before anything is stored. A refused operation MUST store nothing and MUST give
  its reason.
- **FR-020**: Every operation MUST carry an identity chosen by whoever issues it, so that
  the same operation received twice is applied once.
- **FR-021**: Every applied operation MUST be recorded with who issued it, when, its input,
  and the fact changes it applied, including the full prior state of anything it updated or
  deleted. A migration is recorded with the member who ran it.
- **FR-021a**: While an operation or a migration batch is being applied to a plan, any other
  write to that plan MUST wait until it finishes. In this feature only the migration writes;
  rules for concurrent edits from devices arrive with sync.

**Migration**

- **FR-022**: A household member MUST be able to migrate a YNAB plan they can access,
  including all facts listed in FR-004 to FR-018 (FR-017a included) and hidden categories and payees.
- **FR-023**: Migration MUST be repeatable: running it again on an unchanged YNAB plan
  changes nothing, and on a changed one it applies exactly the differences, deletions of
  transactions, categories, groups, payees and accounts included. A deletion that would leave
  another fact pointing at the deleted one refuses the whole run. The point the migration has
  reached in YNAB's history is saved in the same all-or-nothing step, so a failed run is
  repeated from the same point.
- **FR-024**: Migration MUST be all-or-nothing: a run that fails leaves the plan as it was.
- **FR-025**: A reconciliation MUST compare the migrated plan with YNAB's exported figures
  and account balances, and every transaction and split part with YNAB's read of the plan,
  field by field, and list every difference with both values. Zero differences is the
  migration's acceptance condition.
- **FR-026**: Real data MUST stay on the household's own machine and MUST NOT be published
  with the project. That covers the YNAB access token, the exports, saved YNAB responses, the
  local database files, and the output of migration and reconciliation runs (which contain
  real names and amounts and go only to the local terminal or local files). Automated checks
  on shared infrastructure never read real data.
- **FR-027**: The migration MUST only read from YNAB, never write to it. The access token is
  never printed, logged, or passed on a command line.

### Key Entities

- **Person**: someone who can own plans and be a member of others.
- **Plan**: a budget with one currency, one time zone, one owner and any number of
  members.
- **Account**: where money lives; a budget, tracking or loan account, open or closed.
- **Category Group**: an ordered grouping of categories; can be hidden.
- **Category**: a job for money; belongs to one group; can be hidden; a credit card's
  payment category is linked to its credit card or line of credit.
- **Payee**: who a transaction is with; a transfer payee stands for another account.
- **Transaction**: a dated amount in one account, with payee, category or transfer, memo,
  cleared state and flag; may have split parts.
- **Split Part**: one portion of a transaction, with its own category or transfer, amount
  and memo.
- **Assignment**: the amount assigned to a category for a month.
- **Month Note**: a note attached to a plan's month.
- **Money Move Group**: one user action that moved money in several rows.
- **Money Move**: the history of an amount moved between Ready to Assign and a category, or
  between two categories, within a month, with its source (history only; never part of a
  figure).
- **Operation Record**: the record of one applied change: what, by whom, when, and its
  identity.
- **Derived figures** (computed, never stored): category assigned, activity and available
  per month; Ready to Assign per month; overspending per category and month; account
  balances.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: After migrating the shared household plan, 100% of its category-month cells
  (assigned, activity, available) match YNAB's plan export exactly, and 100% of its account
  balances match. The verdict counts only when YNAB recorded no change to the plan between
  the export and the migration's read. The reconciliation checks this and refuses to judge
  otherwise; a fresh export is then taken.
- **SC-002**: The same exact match, under the same condition, for the archived plan (June 2022
  to its archiving on 2026-03-02).
- **SC-003**: Ready to Assign for every month of both migrated plans, past months included,
  matches YNAB's month figures saved together with the export.
- **SC-004**: Re-running a migration on an unchanged YNAB plan changes 0 facts.
- **SC-005**: Every rule in FR-009 to FR-018 has at least one acceptance example. Each example
  cites the YNAB support article it comes from or, where research R8 records that no article
  covers it, the oracle comparison (export, month, category) that decided it.
- **SC-006**: Migrating the archived reference plan (5,655 transactions) into an empty plan
  takes under 2 minutes from start to exit on the owner's development Mac, YNAB's response
  time included.
- **SC-007**: For a synthetic plan with 6,000 transactions over 48 months, 13 accounts and 100
  categories, the figures for the latest month are computed in under 1 second (median of 20
  runs after one warm-up) on the same machine.
- **SC-008**: Every invalid operation in User Story 4 is refused with its reason, and leaves
  0 facts changed.

## Assumptions

- The household's YNAB account still holds both plans (the active 2026 fresh start and the
  older plan behind the 2026-02-09 export, which YNAB keeps after a fresh start), and the
  household can give the migration access to them.
- Rule behaviour is decided by constitution VI's order of evidence: YNAB's own figures for our
  plans, then support.ynab.com, then the independent analysis's level-A rules as primary
  hypothesis; docs/ynab-reference.md records each rule's standing.
- The plan export files (Plan.csv and Register.csv) are the reference figures. They are kept
  on the household's machine, outside the project.
- People exist in this feature only as identities that own plans and are members of them.
  Signing in arrives in a later feature.
- Targets, scheduled transactions and reconciliation sessions are not migrated in this
  feature. Their features will add them, migration included. The cleared and reconciled
  state of each transaction is migrated now.
- Each plan has one currency. Charges in another currency are recorded already converted,
  as the household does in YNAB today, with the original amount noted in the memo.
- The household has two people today; the model does not limit the number of members.
- A migrated plan takes its time zone from the household's location (America/Bogota for the
  reference plans), because YNAB itself works on the device's local date.
- The household's YNAB account holds 12 plans across COP, USD and MXN (checked 2026-12-12);
  migration works on any one of them, one at a time.
- YNAB's month figures expose Ready to Assign per month (`to_be_budgeted`). That this equals
  what the YNAB app shows has not been observed yet; it is checked once for the current and
  one past month of each reference plan before SC-003 is judged, and the check is recorded in
  research R7.
- The owner's independent reverse engineering of YNAB (`~/Development/ynab_info`) is a strong
  reference for rule detail, not an authority; research R8 sets its place in the order of
  evidence and R12 records where it agrees and disagrees.
- Where the support documentation lags behind the app, YNAB's current behaviour, as shown by
  its own figures for the reference plans, is what this app reproduces.
