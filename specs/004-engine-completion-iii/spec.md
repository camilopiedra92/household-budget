# Feature Specification: Engine Completion III — Loan Pairing, Expected Income and the Plan's Own Data

**Feature Branch**: `004-engine-completion-iii`

**Created**: 2026-12-22

**Status**: Draft

**Input**: User description: "Feature 004, engine completion III: the YNAB rules and plan data still missing before the app. (1) Expected income is one figure per plan that carries over month to month. (2) Loan pairing as YNAB does it: unpair, pairing clears the category's previous target, closing a loan unpairs it, a paired loan is paid only from its paired category (split parts included), a loan may change to another loan type. (3) Account order, starred accounts, saved category views with the preset views computed. (4) Delete a plan and transfer its ownership. (5) Auto-distribute a split's difference exactly, and a card's Interest Charges figure for the month. Engine, ontology, store and migration only; no screens. The app becomes 005 and later features move up one."

## Clarifications

### Session 2026-12-22

As in features 002 and 003, a point that mirrors YNAB is decided by constitution VI's order of
evidence, not asked of the owner. Each answer names its standing: **settled**, **hypothesis** (with
what would settle it), or **kept ours**.

- Q: Does unpairing a loan delete the category's debt payment target, as the article says?
  → A: No. The category keeps it.
  Standing: settled by the Lab (L-138), which outranks the article.
- Q: Does pairing clear the category's target?
  → A: Yes when pairing starts from the loan; no when it starts from the category.
  Standing: settled by the Lab (L-138), one reading of each. A debt payment target was the one
  observed; YNAB offers pairing from a category only when it has one (L-152).
- Q: May a payment to a paired loan carry no category?
  → A: No.
  Standing: settled by the Lab: another category (L-137) and none (L-143) both take the loan out of the payment.
- Q: Is a star the device's or the plan's?
  → A: The plan's. The article says a star is specific to each device; the web app sends it to the
  server with the account (L-141).
  Standing: settled that it is stored with the account; that a second device shows it was not observed.
- Q: What happens to a deleted plan?
  → A: It is kept, unreadable and unchangeable, and its owner can restore it.
  Standing: kept ours. In YNAB only its support staff can restore one; here there is no such staff, and
  constitution V forbids silent loss. Erasing a deleted plan for good is decided with sign-in
  and privacy, in feature 005.
- Q: Which member may receive ownership, and what does the former owner become?
  → A: Any current member of the plan; the former owner stays as a member.
  Standing: settled for the former owner's access (the web app's wording: whoever shares the plan,
  "including yourself", keeps access). Kept ours: YNAB offers anyone in the household group; here the
  person must already share the plan, so no one receives a plan they never accepted.
- Q: Where does a split's remainder go when its first part is 0?
  → A: To the first part, even when it is 0. A part at 0 gets no share of the difference, as [SPLIT] says.
  Standing: settled by the Lab (L-144), which outranks the article.

## Evidence consulted

Before this spec (constitution VI):

- **The Lab plan, web app, 2026-12-22**, recorded in `docs/ynab-reference.md`: L-136 (expected income),
  L-137 (payments to a paired loan), L-138 (pairing, unpairing and the target), L-139 (a loan's type),
  L-140 (closing a paired loan), L-141 (stars), L-142 (a manual balance adjustment). Before the code, the
  hypotheses of research R15 were read there too: L-143 to L-153.
- **support.ynab.com**, cited below by these keys:
  - [VIEWS] [Focused Views](https://support.ynab.com/en_us/focused-views-a-guide-BksnNYqLh)
  - [ACCOUNT] [Edit Account Details](https://support.ynab.com/en_us/edit-account-details-an-overview-S1qj7MuR5)
  - [ADJUST] [Balance Adjustments](https://support.ynab.com/en_us/balance-adjustments-a-guide-rko4OwILs)
  - [CTBM] [Edit Plan and Cost to Be Me](https://support.ynab.com/en_us/plan-and-adjust-with-edit-plan-and-cost-to-be-me-ByR7vpqPyx)
  - [SPLIT] [Split Transactions](https://support.ynab.com/en_us/split-transactions-a-guide-SJLEKwY0q)
  - [INTEREST] [Credit Card Interest](https://support.ynab.com/en_us/credit-card-interest-S1ovly_sMg)
  - [CARD] [Credit Card Activity](https://support.ynab.com/en_us/credit-card-activity-an-overview-Sk2mLluA9)
  - also YNAB Together (ownership) and How to Delete a Plan.
- **api.ynab.com**, OpenAPI v1.95.0: publishes no expected income, account order, star, saved view or
  loan pairing, so a migration cannot carry any of them.
- **The owner's independent analysis** (`~/Development/ynab_info`): docs 02 §2, §7 (accounts, settings,
  expected income), 05 §4 (saved views), and the web client code in its evidence, ranked by decision 0007.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A loan and its category stay in step (Priority: P1)

A household pairs its mortgage with a category. Payments always come out of that category, and the
pairing can be undone when the loan ends or was paired by mistake.

**Why this priority**: today a payment can be recorded in the wrong category and a pairing can never be
undone, so the plan's figures stop matching YNAB's.

**Independent Test**: pair, pay, unpair, re-pair and close loans in a synthetic plan and compare each
result with the Lab readings.

**Acceptance Scenarios**:

1. **Given** a loan paired with category A, **When** a payment from checking to the loan is recorded in
   category B, **Then** it is refused with a reason and nothing is stored (L-137).
2. **Given** the same loan, **When** the payment, or a split part that pays the loan, is recorded in
   category A, **Then** it is stored.
3. **Given** the same loan, **When** the payment has no category, **Then** it is refused.
4. **Given** the same loan, **When** the payment comes from a tracking account, **Then** it is stored
   without a category, as every transfer between accounts outside the plan's budget is.
   Moving that payment to a budget account without giving it the loan's category is refused.
5. **Given** a paired category with a 30.00 monthly debt payment target, **When** the loan is unpaired,
   **Then** the category keeps the target and its history, and both can be paired again (L-138).
6. **Given** a category with a target, **When** a loan is paired with it from the loan, **Then** the
   target is removed; **When** a category with a debt payment target is paired from the category, **Then**
   the target stays (L-138); from a category with no such target it is refused (L-152).
7. **Given** a paired loan owing 1.36, **When** it is closed, **Then** the balance is brought to zero,
   the loan is closed and its category is unpaired; reopening it does not pair it again (L-140).
8. **Given** an Other Debt loan, **When** its type is changed to Personal Loan, **Then** its history,
   terms and pairing stay (L-139); changing it to a card, cash or tracking type is refused.

---

### User Story 2 - Expected income is entered once (Priority: P1)

A person enters what the household expects to earn in a month and compares it with the cost of its
targets, without entering it again every month.

**Why this priority**: we store one figure per month, so the comparison is empty every new month.

**Independent Test**: enter a figure, move to a later month, read the comparison.

**Acceptance Scenarios**:

1. **Given** expected income of 5,000 entered in December, **When** January begins, **Then** the
   comparison still shows 5,000 ([CTBM]).
2. **Given** a figure, **When** it is changed or cleared, **Then** the new figure, or none, applies from
   then on (L-136), and Ready to Assign does not change.
3. **Given** a plan that already holds figures for several months, **When** it is upgraded, **Then** the
   figure of the latest month it holds, a future one included, is kept: it is the last the household
   entered.
4. **Given** a plan with a figure, **When** its owner makes a Fresh Start, **Then** the new plan has it.

---

### User Story 3 - Correct an account's balance by hand (Priority: P2)

A person types the balance an account should have, outside a reconciliation, and the app records the
difference.

**Why this priority**: it is the usual way to update a tracking account, and no Action does it today.

**Independent Test**: set balances on each kind of account and read the entry made.

**Acceptance Scenarios**:

1. **Given** a cash account at 31.00, **When** its balance is set to 32.00, **Then** a cleared 1.00 entry
   dated today, approved and with no memo, is recorded with the manual adjustment payee, in Ready to
   Assign (L-142); a card's entry is the same.
2. **Given** a tracking account, **When** its balance is set, **Then** the entry has no category.
3. **Given** a loan, **When** its balance is set, **Then** the entry has no category and is marked as a
   balance adjustment.
4. **Given** an account whose only entry is a zero starting balance dated today, **When** its balance is
   set, **Then** the starting balance takes the amount and no entry is added.
5. **Given** any account, **When** its balance is set to what it already is, **Then** nothing is recorded.

---

### User Story 4 - Delete a plan or hand it over (Priority: P2)

The owner deletes a plan the household no longer uses, brings one back, or makes another member the
owner.

**Why this priority**: the app needs both in its plan settings, and who may do them is a rule.

**Independent Test**: with an owner and a member, try each step as each person.

**Acceptance Scenarios**:

1. **Given** a plan, **When** a member who is not its owner deletes it or transfers it, **Then** it is
   refused.
2. **Given** a plan, **When** its owner deletes it, **Then** no one can read or change it, and nothing it
   held is lost.
3. **Given** a deleted plan, **When** its owner restores it, **Then** every fact is as it was before.
4. **Given** an owner and a member, **When** the owner transfers the plan to the member, **Then** the
   member owns it, the former owner is a member, and only the new owner can delete, share or Fresh Start.
5. **Given** a person who is not a member, **When** the owner transfers the plan to them, **Then** it is
   refused.

---

### User Story 5 - Arrange and star accounts (Priority: P2)

A person puts accounts in the order they think of them and stars the few they use every day.

**Why this priority**: the app's account list depends on it, and adding it later would change stored data.

**Independent Test**: reorder and star accounts in a synthetic plan and read the lists.

**Acceptance Scenarios**:

1. **Given** three cash accounts, **When** the third is moved first, **Then** the cash section lists it
   first and every other section is unchanged.
2. **Given** a cash account, **When** it is moved among the cards, **Then** it is refused ([ACCOUNT]).
3. **Given** a cash or card account, **When** it is starred, **Then** it is also listed in the starred
   section, whose own order can be changed; a loan or tracking account cannot be starred ([ACCOUNT]).
4. **Given** a starred account, **When** it is closed, **Then** it loses its star, and reopening it does
   not bring the star back.
5. **Given** a new account, or one reopened, **Then** it is listed last in its section. Closed accounts are
   listed apart, by name.

---

### User Story 6 - See a chosen part of the plan (Priority: P2)

A person looks at only the categories that need attention, or at a set they chose and named.

**Why this priority**: the views are shared by the plan's members, so they are plan data.

**Independent Test**: build a plan with one category in each state and read each view.

**Acceptance Scenarios**:

1. **Given** a month, **When** a preset view is read, **Then** it lists the categories: Overspent, those
   with a negative available; Underfunded, those needing money for a target, an upcoming transaction, a
   card or overspending; Overfunded, those assigned more than they need; Money Available, those with a
   positive available; Snoozed, those snoozed that month ([VIEWS]).
2. **Given** any view, **When** one of its categories, or that category's group, is hidden, **Then** the
   view does not show it; when it is shown again, the view does too.
3. **Given** a plan, **When** a member saves a view with a name and categories, **Then** every member has
   it, and it can be renamed, given other categories, reordered and deleted.
4. **Given** 12 saved views, **When** another is saved, **Then** it is refused.
5. **Given** a saved view "Bills", **When** another is named "bills", or as a preset or "All" is, or has no name, or
   a name over 50 characters, **Then** it is refused.
6. **Given** the views, **When** they are reordered, **Then** saved and preset views may mix, but All and
   Overspent stay first.
7. **Given** a saved view, **When** one of its categories is deleted, **Then** the view no longer holds it.

---

### User Story 7 - Share out a split, and see a card's interest (Priority: P3)

A person spreads the tax on a receipt over the parts of a split, and sees how much interest a card
charged this month.

**Why this priority**: both are figures YNAB computes that no screen should compute for itself.

**Independent Test**: distribute differences over known splits; read the figure on a card with charges.

**Acceptance Scenarios**:

1. **Given** −110.00 with parts −60.00 and −40.00, **When** the rest is distributed, **Then** the parts
   are −66.00 and −44.00 ([SPLIT]).
2. **Given** −100.00 with three parts of 0, **When** it is distributed, **Then** the parts are −33.34,
   −33.33 and −33.33, and add up exactly.
3. **Given** parts of −50.00 and 0, **When** the rest is distributed, **Then** the part at 0 stays at 0.
4. **Given** a card with two interest charges of 10.00 and 5.00 this month, one of them a split part, and
   a 3.00 inflow a migration carried into the same category, **When** its interest charges are read, **Then** the figure is 15.00 ([CARD]).

### Edge Cases

- Parts that add up to zero without all being zero (−10 and +10): there is no proportion to follow, so the
  whole difference goes to the first part.
- A split whose first part is 0 while others are not, with a remainder after rounding: the first part gets the
  remainder (L-144).
- A payment already stored in another category before the loan was paired: it stays as it was; the rule
  applies when a payment is recorded or edited. If that category is later deleted, the payment follows the
  replacement the member chooses, as every entry of it does.
- A scheduled payment to a loan paired later: each payment it creates takes the loan's category at that time,
  hidden or not. YNAB deletes the schedule and records no payment (L-149); losing it silently is against
  constitution V, so this is kept ours.
- A transfer from the loan to a budget account follows the same rule as a payment to it, whichever account it
  is recorded from.
- Undoing the deletion of an old payment, or of a view, brings it back as it was, even where recording it
  anew would be refused by a pairing made since or by the limit of 12. A loan never ends up with two
  categories: that undo is refused.
- A mortgage changed to another loan type: its escrow becomes 0 from that month on, and changing it back does
  not restore it (L-145). Earlier months keep theirs.
- A migrated plan: its loans arrive unpaired and with payments in any category. The owner pairs them and
  enters expected income, stars, order and views by hand after the migration.
- Two members edit, offline, the order of accounts or views, or the same view: the later write to reach the
  server wins, and both stay in the operation log.
- A change made offline to a plan deleted meanwhile is refused with a reason, never dropped silently.
- A category in two views, or a view whose categories are all hidden or deleted, is allowed.
- A deleted plan's name can be used again.

## Requirements _(mandatory)_

### Functional Requirements

**Loans**

- **FR-001**: A loan's pairing MUST be removable. The category MUST keep its target, assignments and
  history, and both MUST be free to be paired again.
- **FR-002**: Pairing from the loan MUST remove the category's target and its snoozes; pairing from the category MUST keep the target, and MUST be refused unless the target is a debt payment.
- **FR-003**: A transfer between a budget account and a paired loan, whole or as a split part, MUST carry
  the loan's paired category. Any other category, or none, MUST be refused, however it is entered, edited,
  imported, moved, duplicated or scheduled. Undo restores what was.
- **FR-004**: A migration MUST be able to carry YNAB's stored payments whatever their category, and an
  existing payment that breaks FR-003 MUST stay editable while neither of its accounts nor its category
  changes. A migration run again after pairing MUST succeed.
- **FR-005**: Closing or deleting a loan MUST unpair its category. Reopening MUST NOT pair it. Loans closed
  before this feature keep their pairing, which can be removed.
- **FR-006**: A loan's type MUST be changeable to any other loan type, keeping history, terms and pairing.
  A mortgage that changes type MUST have no escrow from that month on. Every other change of type MUST stay refused.

**Expected income**

- **FR-007**: A plan MUST hold at most one expected income, zero or more, that applies to every month
  until it is changed or cleared, and MUST never enter Ready to Assign.
- **FR-008**: Existing plans MUST keep the figure of their latest month, and a Fresh Start MUST carry it.

**Balance adjustment**

- **FR-009**: Setting an open account's balance MUST record the difference from its working balance (all its
  entries, cleared or not) as User Story 3 describes, and nothing when there is none.

**Plan**

- **FR-010**: Only the owner MUST be able to delete, restore or transfer a plan.
- **FR-011**: A deleted plan MUST refuse every reading and change, by anyone, except its owner's restoring
  it, and MUST lose no fact. Listing the plans an owner may restore belongs to the app, with its plan list.
- **FR-012**: Ownership MUST pass only to a current member, and the former owner MUST remain a member.
- **FR-013**: Deleting, restoring and transferring MUST be recorded and MUST NOT be reversible by undo; each
  has its own opposite step.

**Accounts**

- **FR-014**: Accounts MUST have an order within their section (cash, credit, loans, tracking), and starred
  accounts an order of their own.
- **FR-015**: Only open cash and credit accounts MUST be starrable. Closing MUST remove the star.
- **FR-016**: Existing accounts MUST get a stable first order, and a Fresh Start MUST carry order and stars.

**Views**

- **FR-017**: The five preset views MUST be computed from the engine's figures for a month and never stored.
- **FR-018**: Saved views MUST be the plan's, at most 12, with the name rules of User Story 6, their
  categories, and one order shared with the presets.
- **FR-019**: Which view is selected MUST NOT be stored in the plan: it is the device's.
- **FR-020**: A Fresh Start MUST carry saved views, naming the new plan's categories.

**Figures**

- **FR-021**: Distributing a split MUST add to each part the difference times its share of the parts' sum,
  or equal shares when all are zero, each rounded to the currency's step (a tie towards the greater amount),
  and give what remains to the first part, so that the parts add up exactly to the total.
- **FR-022**: A card's interest charges for a month MUST be the sum of its outflows, split parts included,
  in the Credit Card Interest category, inflows ignored.

**All of the above**

- **FR-023**: Every change MUST be made by an Action with a client-made id, replayed safely, refused as a
  whole when a condition fails, and, except FR-013's, undone and redone like any other step.
- **FR-024**: Every rule MUST have a row in `docs/ynab-reference.md` with its evidence and standing.

### Key Entities

- **Expected income**: one amount per plan.
- **Loan pairing**: the link between one loan and one category.
- **Account order and star**: a place within its section; a star with its own place.
- **Saved view**: a plan's named, ordered set of categories. **Preset view** (derived): a rule over a
  month's figures, with a place in the same order.
- **Plan**: gains a deleted state, and an owner that can change.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Each Lab reading L-136 to L-153 of a rule built here, replayed on a synthetic plan, gives YNAB's result
  with 0 differences, but for those the register marks kept ours.
- **SC-002**: Both real plans still migrate with 0 differences in assigned, activity, available and account
  balances, and running the migration again changes nothing.
- **SC-003**: For any split of up to 100 parts and any amount, the distributed parts add up exactly to the
  total, in currencies of 0, 2 and 3 decimals.
- **SC-004**: Every new undoable step, undone, leaves the facts equal to those before it, and redone, equal
  to those after it. Deleting and restoring a plan leaves every fact equal.
- **SC-005**: Every refusal in the acceptance scenarios gives a reason and stores nothing.
- **SC-006**: A plan stored before this feature opens after the upgrade with no fact lost other than the
  expected income of months before its latest.
- **SC-007**: On the performance test's large plan, all five preset views for a month are ready in under
  1.1 seconds.
- **SC-008**: The new decision record lists every YNAB rule the 2026-12-22 review found missing, each with
  the feature that owns it or the reason it is left out.

## Assumptions

- No screen is built. Wording, drag and drop, and the selected view belong to the app.
- Exporting a plan stays with reports and settings (feature 008 after renumbering); photos on transactions
  wait until after cutover; both are recorded in the new decision.
- A new decision record supersedes decision 0009's feature table: the app becomes 005 and later features move
  up one.
- "Household group" does not exist here: members of a plan are the people it is shared with.
- The Lab plan is the only plan written to. Plan deletion and ownership transfer are not tried in YNAB:
  deleting needs its support staff to reverse, and the Lab has no second member.
