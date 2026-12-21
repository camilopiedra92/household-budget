# Feature Specification: Engine Complete — Every Remaining YNAB Calculation

**Feature Branch**: `002-engine-complete`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Engine complete: every remaining YNAB calculation, no screens. The household is replacing YNAB. Feature 001 delivered the plan model, the budgeting rules behind assigned, activity, available and Ready to Assign, and a migration that reproduces YNAB's figures for both real plans with 0 differences. Before any screen is built (decision 0006), the engine must hold every other calculation YNAB shows, each proven against YNAB itself, so the app never waits on a rule and never shows a number YNAB would not. Days of Buffering is out: YNAB no longer computes it. [...] Out of scope: screens (features 003 to 006), sign-in and sync, the public API, Days of Buffering, imports from banks, and multi-currency plans."

## Clarifications

### Session 2026-12-12

Each point below is a YNAB behaviour, decided by constitution VI's order of evidence rather than
asked of the owner. YNAB's web-client code (in the independent analysis's evidence) ranks with
the analysis's level-A rules: a primary hypothesis where support.ynab.com is silent, below the
article where they disagree, until YNAB's own figures or the Lab plan settle it. Each answer
names its standing: **settled** (YNAB's figures or the Lab agree), **hypothesis** (with the
oracle or Lab question that settles it, research R12), or **conflict**.

- Q: On which days does a twice-a-month schedule fall? → A: On its day and 15 days later; a
  schedule anchored after the 15th runs on its day minus 15 and on its day (the 20th gives the
  5th and the 20th), the later date clamped to the month's end. Hypothesis: client code and the
  support article agree; the real plans' next dates are the oracle.
- Q: Does a monthly schedule on the 31st come back to the 31st after a short month? → A: Yes:
  each occurrence is the anchor day clamped to its month's end (independent analysis' engine,
  1,119 of 1,119 upcoming figures matched; client code clamps to month end). Settled for the
  analysis's plan; the real plans' next dates re-check it. The yearly family (yearly, every
  other year) instead adds years to the previous date: a schedule from 29 February falls on the
  28th from its first common year on and stays there (Lab L-80, 2026-12-12).
- Q: How does an occurrence enter the register? → A: On its date it is entered automatically,
  uncleared (cleared in a cash account), awaiting approval (approved in a loan account); not in
  a closed account, and not when it is more than 12 months overdue; with no category when its
  category is hidden. An occurrence more than 12 months overdue is skipped and the schedule still
  advances. "Enter now" enters the next occurrence dated today and approved. Settled: an entry
  awaiting approval counts in every figure (Lab L-81) and "Enter now" dates it today, approved
  (Lab L-80); the rest is a hypothesis where client code and the support article agree.
- Q: Which dates may a schedule take? → A: A next date from 2000-01-01 to ten years after
  today, as YNAB's web app takes (Lab L-86, 2026-12-12; client code agrees); the public API
  takes one week back to five years ahead. YNAB's web app records a later date silently as a
  transaction dated today; ours refuses it with its reason (kept ours, register YR-41).
- Q: What does Age of Money count? → A: The level-A rule, which matched YNAB's own figures 11 of
  11 months: income categorised to Ready to Assign in budget cash accounts feeds a first-in,
  first-out pool; every cash outflow from those accounts, transfers and card payments included,
  draws from it; each outflow's age is the amount-weighted days it drew; the month's figure is
  the rounded simple mean of the last ten ages, and there is none until more than ten outflows
  have drawn from income (an outflow that draws nothing has no age).
  Conflict: the support article says transfers are excluded; the level-A rule wins until the
  real plans' `age_of_money` settles it. Revised 2026-12-20 (T043): the real plans' figures,
  first in constitution VI's order, settled it as income every inflow to a budget cash account
  but a transfer from another, transfers between cash accounts left out, a day's entries
  largest amount first (48 of 56 and 13 of 13 months; the analysis's 10 still agree; the
  other 8 were stale figures YNAB recalculated after an edit, C-21: 56 of 56 since). The owner's standing direction is that the app matches real YNAB.
  Confirmed by the owner 2026-12-20, after the feature's close (owner's list item 2).
- Q: What does a target count once its due date has passed? → A: The months left are not
  clipped and may be zero or negative; it then asks for nothing more. Settled for the
  analysis's plan (level A, 165 of 165); the real plans re-check it.
- Q: What does "set aside another" versus "refill up to" change? → A: "Set aside another" (the
  whole-amount flag) does not count money left over from before the period; "refill up to" does
  Hypothesis: the API contract, client code and level A agree; the real plans' oracle settles
  it (research R11).
- Q: What does a snooze change? → A: Only the target's part of underfunded is zero that month;
  overspending and upcoming outflows still count, and the month's total of targets still
  includes it. Settled for the apps' figures (Lab L-87, L-90); YNAB's API keeps publishing the
  target's part in `goal_under_funded` while snoozed (Lab L-87).
- Q: What does auto-assign "underfunded" fund, and in what order? → A: Each category's target
  underfunded (zero when snoozed) plus what brings available after upcoming outflows back to
  zero. Entries are ordered by, in turn: (1) overspent before not overspent; (2) other
  categories before credit card payment categories; (3) due in the month before not; (4) the
  earlier of the target's due date and the first upcoming outflow, an undated "have a balance
  of" counting as the month's first day; (5) category order. A weekly target is one entry per
  remaining week. With no selection it covers the visible, unhidden categories and stops when
  Ready to Assign is spent, funding the last entry partly; with a selection it funds in full.
  Settled by Lab L-90 (2026-12-12) for tiers 2 and 4 and the partial last entry; tiers 1, 3
  and 5 are consistent with it and rest on client code and the support article's five tiers.
- Q: How is the month's total of targets ("Cost to Be Me") computed? → A: Always for the
  current calendar month, ignoring snooze, skipping hidden categories: a monthly "refill up to"
  counts its full amount, a weekly target its amount times the number of its weekday in that month, any other
  target its amount needed this month. Next month's total is computed the same way for next
  month with no further assignment, and shows only when higher. Hypothesis: client code; the
  support article is silent on the formula.
- Q: What does reconciling with a difference record? → A: An adjustment dated today with the
  payee "Reconciliation Balance Adjustment" and no memo (YNAB writes "Entered automatically by
  YNAB", which names YNAB; kept ours by constitution VI, register YR-46), for
  the difference from the cleared balance, itself reconciled; then every cleared transaction
  becomes reconciled and uncleared ones stay as they are. On a budget account, credit cards
  included, it is categorised to Ready to Assign and moves it as feature 001's rules move any
  such amount (register YR-8): on a card in debt it moves nothing, which is what the support
  article describes. On a tracking or loan account it has no category. An account whose only
  transaction is a zero "Starting Balance" dated today takes the difference in that entry
  instead. A second reconcile the same day adds nothing. A loan's balance update measures the
  working balance and reconciles uncleared transactions too. Settled by Lab L-82 and L-83
  (2026-12-12) with YNAB's client code; on a card in credit the adjustment is income
  (Lab L-97, 2026-12-14).
- Q: Which breakdown lines are hidden? → A: A Ready to Assign line is hidden when zero; the
  available breakdown hides none, and a credit card payment category shows its activity in
  place of the two spending lines. Settled for the Ready to Assign breakdown (Lab plan,
  2026-12-12); hypothesis for the available breakdown (client code). (Corrected 2026-12-14 by
  Lab L-101: a card payment category shows funded spending and payments made, FR-002.)

## User Scenarios & Testing _(mandatory)_

The people in these stories are the household members who own and share plans. This feature
has no screens: each story is exercised through the plan's operations and its derived figures,
and verified against YNAB's documented behaviour, behaviour observed in the Lab plan, and
YNAB's own figures for the household's two real plans.

Evidence consulted before this spec (constitution VI): support.ynab.com (38 articles, cited
inline), api.ynab.com (OpenAPI v1.95.0), the owner's independent analysis
(`~/Development/ynab_info`: docs 01 to 10; its engine's `goals`, `schedule`, `aom`, `debt` and
`periods` modules and their tests; its sync schema; and YNAB's own web-client code in
`evidence/bundles`; never `evidence/data` or `evidence/har`), the Lab plan's web app (2026-12-12:
Ready to Assign breakdown, category inspector, target editor, auto-assign panel), and the
real plans' use of each calculation (counts only). Each rule's standing goes to
`docs/ynab-reference.md`.

### User Story 1 - Targets say what each category needs (Priority: P1)

A household member gives a category a target, and the plan tells them, for any month, what
that category needs this month, how much of it is still underfunded, how far the target is
complete, and what the month's targets cost in total, exactly as YNAB would show it.

**Why this priority**: 78 of the household's categories carry a target. Targets drive what
gets assigned each month; a wrong "needed" figure misdirects real money.

**Independent Test**: give categories each target type and cadence, run months forward, and
compare every target figure with YNAB's documented examples, the Lab plan, and YNAB's own
figures for every category with a target in both real plans.

**Acceptance Scenarios**:

1. **Given** a monthly "set aside another" target of 600 on a category that starts the month
   with 200 left over, **When** nothing is assigned yet this month, **Then** it needs 600 and
   600 is underfunded; with "refill up to" 600 it needs 400
   ([Understanding Target Types](https://support.ynab.com/en_us/getting-started-with-targets-ryAEP08xC)).
2. **Given** a yearly target of 600 due in December, created in January, **When** each month
   begins, **Then** it needs 50 that month while on track
   ([How to Use Targets](https://support.ynab.com/en_us/how-to-use-targets-rk5kkI9ks)).
3. **Given** a weekly target of 25 that starts over on Mondays, **When** the month has four
   Mondays, **Then** the month needs 100; in a month with five Mondays it needs 125
   ([Understanding Target Types](https://support.ynab.com/en_us/getting-started-with-targets-ryAEP08xC);
   client code counts the target's weekdays in the month).
4. **Given** a custom target of 300 due every six months, **When** the period starts, **Then**
   it needs 50 a month.
5. **Given** a "have a balance of" 1,000 target with no date, **When** the category holds 400,
   **Then** it is 40% complete and asks for nothing this month; with a date six months ahead it
   asks for the rest spread over the months left.
6. **Given** a target snoozed this month, **When** the month's figures are computed, **Then**
   it adds nothing to underfunded, still counts in the month's total of targets, and asks again
   next month ([Snooze a Target](https://support.ynab.com/en_us/snooze-a-target-HyS4E5rZT)).
7. **Given** a credit card payment target to pay a specific amount each month, **When** that
   amount is assigned, **Then** the target is met whatever the card's balance; with "pay off
   the balance by a date", the target is the card's debt at the month's end and the monthly
   need is that debt less what is funded, spread over the months left
   ([Paired Targets](https://support.ynab.com/en_us/paired-targets-BJJI8rdC5)).
8. **Given** a refill target viewed in a future month, **When** the money left over this month
   would cover it, **Then** that month still asks for the full amount, because left-over money
   does not count until the month begins.
9. **Given** a category whose target was created this month, **When** an earlier month is
   viewed, **Then** that month shows no target figures.
10. **Given** a target that YNAB refuses (a weekly target with a date, a yearly target without
    one, a spending target on a credit card payment category, a target on Ready to Assign),
    **When** it is set, **Then** it is refused with a reason and nothing is stored.

---

### User Story 2 - Scheduled transactions arrive on their date (Priority: P1)

A household member schedules a repeating or one-off entry. The plan knows each schedule's next
dates, shows what is upcoming for each category this month, changes no figure before the date,
and on the date turns the occurrence into a transaction awaiting approval, as YNAB does.

**Why this priority**: the active plan holds 40 schedules; upcoming amounts feed underfunded
and auto-assign, and every date rule that differs from YNAB moves money to the wrong month.

**Independent Test**: create a schedule of every frequency, advance the date, and compare each
next date, each month's upcoming amounts and each entered occurrence with YNAB's documented
behaviour, the Lab plan, and YNAB's next dates and upcoming figures for both real plans.

**Acceptance Scenarios**:

1. **Given** a schedule twice a month starting on the 5th, **When** its dates are listed,
   **Then** they are the 5th and the 20th of each month
   ([Scheduled Transactions](https://support.ynab.com/en_us/scheduled-transactions-a-guide-BygrAIFA9)).
2. **Given** a monthly schedule on the 31st created in a 31-day month, **When** it reaches a
   30-day month, **Then** it falls on the 30th, and on the 31st again in the next 31-day month.
3. **Given** a scheduled outflow of 80 from Groceries dated next week, **When** this week's
   figures are computed, **Then** activity, available, account balances and Ready to Assign
   are unchanged, and Groceries shows 80 upcoming this month.
4. **Given** that scheduled outflow, **When** its date arrives, **Then** it becomes a
   transaction awaiting approval, uncleared (cleared in a cash account), and the schedule's
   next date moves one period on; a one-off schedule ends.
5. **Given** a repeating schedule, **When** it is entered now, **Then** its next occurrence is
   recorded with today's date, approved, and the schedule advances; **When** the schedule is edited,
   **Then** only future occurrences change.
6. **Given** a schedule dated outside the dates YNAB's web app accepts, or any schedule YNAB's
   web app cannot create, **When** it is saved, **Then** it
   is refused with a reason and nothing is stored.

---

### User Story 3 - Auto-assign proposes what YNAB would (Priority: P2)

A household member asks the plan to auto-assign the whole month, a group, or one category, by
any option YNAB offers. The plan proposes the assignments YNAB would make, in YNAB's order,
and applying them is one undoable step.

**Why this priority**: it is how the household funds a month in seconds; it depends on targets
and schedules (stories 1 and 2) and on averages, which it carries.

**Independent Test**: set up categories with targets, schedules, overspending and history,
run each option at each scope, and compare the proposed assignments with YNAB's documentation
and the same options run in the Lab plan.

**Acceptance Scenarios**:

1. **Given** 100 Ready to Assign and 150 underfunded across categories, **When** the whole
   month is auto-assigned by "underfunded", **Then** no more than 100 is assigned, in the order
   the Clarifications state
   ([Underfunded](https://support.ynab.com/en_us/underfunded-a-guide-BJwPhQO09)).
2. **Given** a selected category whose underfunded amount is larger than Ready to Assign,
   **When** it is auto-assigned by "underfunded", **Then** it is funded in full and Ready to
   Assign may go negative.
3. **Given** a category first assigned in month 2, **When** "average assigned" runs in month
   4, **Then** it proposes the average of months 2 and 3, excluding the current month
   ([Auto-Assign](https://support.ynab.com/en_us/auto-assign-a-guide-r1gBNbBJo)).
4. **Given** assigned and spent last month, **When** "assigned last month", "spent last month",
   "reset available" or "reset assigned" runs, **Then** each proposes exactly what YNAB's
   documentation defines; "reduce overfunding" returns only money above what the target needs
   this month and the upcoming outflows need, never below zero available after them.
5. **Given** an applied auto-assign, **When** it is undone, **Then** every assignment it made
   is reversed together, and the undo is recorded as its own step.
6. **Given** a credit card payment category, **When** auto-assign runs on it, **Then** it also
   offers "paid last month" and "average paid", as YNAB does for card categories.

---

### User Story 4 - Ready to Assign and available explained line by line (Priority: P2)

A household member asks where Ready to Assign and a category's available come from. The plan
answers with YNAB's breakdown lines, which add up exactly to the figures feature 001 computes.

**Why this priority**: the plan screen shows these breakdowns; they cost little and must never
disagree with the totals.

**Independent Test**: for every month of both real plans and of the Lab plan, the breakdown
lines add up to Ready to Assign and to each category's available, and each line matches the
Lab plan's web app where observed.

**Acceptance Scenarios**:

1. **Given** a month with income, left over from last month, last month's cash overspending,
   assignments this month and assignments in a later month, **When** Ready to Assign is broken
   down, **Then** it shows left over from last month and Ready to Assign inflows this month,
   income through a card included, as additions, and last month's cash overspending, assigned
   this month and assigned in future as subtractions, and the lines add up to Ready to Assign
   ([The Plan Header](https://support.ynab.com/en_us/the-plan-header-BkmiuJ_C9)). (Corrected
   2026-12-14 by Lab L-101: YNAB shows no separate line for income through a card.)
2. **Given** a month where a line is zero, **When** the breakdown is given, **Then** that line
   is marked as not applying, as the web app hides it (Lab plan, 2026-12-12).
3. **Given** a category with money left over, an assignment, cash spending and credit
   spending, **When** its available is broken down, **Then** it shows cash left over from last
   month, assigned this month, cash spending and credit spending, adding up to available; a
   card payment category shows funded spending and payments made in place of the two spending
   lines (Lab L-101, 2026-12-14).

---

### User Story 5 - Reconcile an account with the bank (Priority: P2)

A household member checks an account against the bank's cleared balance. When they agree, the
cleared transactions are locked as reconciled; when they differ, an adjustment for the
difference is recorded first, as YNAB does.

**Why this priority**: reconciliation is how the household trusts the accounts; it is the
last thing YNAB does that the household relies on before cutover (decision 0004).

**Independent Test**: reconcile cash, credit and loan accounts in matching and differing
cases and compare balances, states and Ready to Assign with YNAB's documentation and the Lab.

**Acceptance Scenarios**:

1. **Given** a checking account whose cleared balance matches the bank, **When** it is
   reconciled, **Then** every cleared transaction becomes reconciled and uncleared ones stay
   as they are ([Reconciling Accounts](https://support.ynab.com/en_us/reconciling-accounts-a-guide-BJFE3fHys)).
2. **Given** a checking account whose cleared balance is 10 below the bank's, **When** it is
   reconciled to the bank's balance, **Then** a 10 inflow adjustment is recorded, Ready to
   Assign rises by 10, and the cleared transactions become reconciled.
3. **Given** a credit card in debt reconciled with a difference, **When** the adjustment is
   recorded, **Then** it is categorised to Ready to Assign, the card balance changes, and
   neither Ready to Assign nor any category does (Lab L-82;
   [Balance Adjustments](https://support.ynab.com/en_us/balance-adjustments-a-guide-rko4OwILs)).
4. **Given** a reconciled transaction, **When** anyone tries to unreconcile it, **Then** it is
   refused, as YNAB allows no unreconcile.

---

### User Story 6 - Loans accrue interest and project their payoff (Priority: P3)

A household member records a loan's rate, minimum payment and escrow. The plan estimates each
month's interest and escrow as YNAB does, writes them into the loan when its balance is
updated, and projects the payoff date and the interest saved by paying more.

**Why this priority**: the active plan holds two loans; their balances must keep matching the
lender's, and the payoff projection replaces YNAB's loan planner.

**Independent Test**: record payments and balance updates on loans of each type, compare the
estimates, the written interest and escrow entries and the balance with YNAB's documentation
and the Lab plan, and compare the real plans' loan
balances, interest entries and minimum payments with YNAB's.

**Acceptance Scenarios**:

1. **Given** a loan of 10,000 at 12% a year opened last month, **When** this month's first
   payment is recorded, **Then** the month's estimated interest is 100 and no transaction is written beside the payment
   ([Handling Interest in Loan Accounts](https://support.ynab.com/en_us/handling-interest-in-loan-accounts-a-guide-r1Y17LAkj);
   research R9: YNAB's figures for the real plans show interest only as entries written by a
   balance update).
2. **Given** a loan in a month with no payment yet, **When** the month's figures are computed,
   **Then** its estimated interest and escrow are 0; **Given** a loan opened this month with
   10,000 at 12%, **When** its first payment is recorded, **Then** the estimate is 100, on the
   balance before that payment (Lab L-84).
3. **Given** a loan with a balance, rate and payment, **When** its payoff is projected,
   **Then** it gives the months to payoff and the date; with a larger payment or a one-time
   extra payment it gives the earlier date and the interest saved; a payment that does not
   cover the interest projects no payoff.
4. **Given** a monthly debt payment target on the loan's category, **When** the month begins,
   **Then** it needs the payment amount.
5. **Given** a loan with estimated interest in months not yet written, **When** its balance is
   updated, **Then** each such month gets one interest entry (and one escrow entry when escrow
   is set) of that month's estimate, dated the later of the month's first day and the starting
   balance's date, reconciled, before the adjustment is measured (research R9).

---

### User Story 7 - Averages and Age of Money (Priority: P3)

A household member sees each category's average assigned and spent, and the plan's Age of
Money for each month, exactly as YNAB reports them.

**Why this priority**: averages feed auto-assign (story 3); Age of Money is the plan's
headline measure of buffer, shown for both real plans.

**Independent Test**: compare every month's Age of Money and every category's averages with
YNAB's own figures for both real plans and the Lab plan.

**Acceptance Scenarios**:

1. **Given** a plan with ten or fewer qualifying outflows, **When** Age of Money is computed,
   **Then** there is none ([Age of Money](https://support.ynab.com/en_us/age-of-money-H1ZS84W1s)).
2. **Given** more outflows, **When** Age of Money is computed, **Then** it is the average age,
   in days, of the money spent by the last ten outflows, oldest income spent first.
3. **Given** a category first used in month 2, **When** its averages are computed in month 5,
   **Then** they cover months 2 to 4, empty months included, rounded half away from zero to the
   plan's step.

---

### User Story 8 - The migration brings targets, schedules and loans across (Priority: P1)

The migration that feature 001 built also carries every target, schedule and loan detail from
YNAB, and its reconciliation compares the figures YNAB publishes (target figures, next dates
and Age of Money) with ours.

**Why this priority**: it is the proof that stories 1, 2, 6 and 7 are right, and cutover
(decision 0004) needs every target and schedule carried before YNAB is cancelled.

**Independent Test**: migrate both real plans and run the reconciliation; rerun it and see
nothing change.

**Acceptance Scenarios**:

1. **Given** both real plans, **When** they are migrated and reconciled, **Then** every target
   figure YNAB's API publishes, every scheduled next date and every month's Age of Money
   matches YNAB's, with 0 differences, alongside feature 001's figures.
2. **Given** a plan already migrated, **When** the migration runs again with no change in YNAB,
   **Then** nothing changes; **When** a target or schedule changed in YNAB, **Then** only that
   change is applied.

### Edge Cases

- A target with a due date already passed asks for nothing more (Clarifications).
- A refill target on an overspent category: its need ignores the overspending (Lab L-88;
  level A).
- A target created mid-month, or edited mid-period: the creation month is kept or reset as
  YNAB's client does (research R2; Lab L-85 agrees).
- A yearly schedule on 29 February: the 28th from its first common year on, where it stays
  (Lab L-80).
- A scheduled occurrence awaiting approval counts in figures as any unapproved transaction
  (Lab L-81).
- A credit card reconciled with a difference: categorised to Ready to Assign, with feature
  001's effect (Clarifications; Lab L-82).
- A scheduled transfer, and a scheduled split as YNAB's web app allows it: the transfer side and
  the parts follow feature 001's rules once entered.
- Age of Money when an outflow exceeds the income pool: hypothesis, the level-A rule (the
  outflow's age covers only the money it drew; an outflow that drew nothing adds no age); a
  month with no outflow keeps the previous month's figure. The real plans' `age_of_money`
  settles it.
- The estimate's formula: the month's opening balance × rate / 12, rounded half up to the
  currency's step (Lab L-84, L-103; settled 2026-12-20 by YNAB's estimate on the active real
  plan, register C-11). The interest entries the household wrote by hand on that loan are the
  bank's figures, carried as facts. Terms changed during a month apply
  to the whole month (Lab L-89).
- Reconciling an account twice in one day adds nothing the second time, uncleared transactions
  stay uncleared (Lab L-83), and a loan account's balance update locks cleared and uncleared
  alike.
- Auto-assign with categories hidden, with no target and no schedule, or with a snoozed target:
  skipped as YNAB documents.

## Requirements _(mandatory)_

### Functional Requirements

**Ready to Assign and available breakdowns**

- **FR-001**: The plan MUST break each month's Ready to Assign into YNAB's lines: left over from
  last month and Ready to Assign inflows this month, income through a card included (added);
  last month's cash overspending, assigned this month and assigned in future months
  (subtracted). YNAB's line for inflow from debt accounts waits until a fact is seen to fill it
  (corrected 2026-12-14 by Lab L-101; register C-16).
  The lines MUST add up exactly to Ready to Assign, and a zero line MUST be marked as not
  applying (the web app hides it).
- **FR-002**: The plan MUST break each category's available into cash left over from last month,
  assigned this month, cash spending and credit spending, adding up exactly to available; a
  card payment category's into cash left over, assigned this month, funded spending and
  payments made (Lab L-101, 2026-12-14).

**Scheduled transactions**

- **FR-003**: A household member MUST be able to create, edit and delete a scheduled
  transaction with every field a transaction has (account, payee, category, transfer, memo,
  flag, amount) and every frequency YNAB offers: never, daily, weekly, every other week, twice
  a month, every 4 weeks, monthly, every other month, every 3 months, every 4 months, twice a
  year, yearly, every other year.
- **FR-004**: The plan MUST compute each schedule's next dates as YNAB does, including twice a
  month (Clarifications) and month ends (each occurrence on the anchor day clamped to its
  month's last day; the yearly family steps from the previous date, Lab L-80).
- **FR-005**: A schedule MUST change no figure before its date. Each month and category MUST
  show its upcoming scheduled amount, count and first date, as YNAB's apps compute them (its
  sync data's `upcoming_transactions*`; not published by the public API).
- **FR-006**: On its date, an occurrence MUST become a transaction, uncleared except in cash
  accounts, awaiting approval except in loan accounts, with no category when its category is
  hidden, and the schedule MUST advance one period; a one-off schedule MUST end. None MUST be
  entered in a closed account. An occurrence more than 12 months overdue MUST be skipped while
  the schedule still advances. "Enter now" MUST record the next occurrence dated today,
  approved, and advance the schedule. Entering the same occurrence twice MUST record it once.
  Editing a schedule MUST change only future occurrences.
- **FR-007**: The plan MUST refuse, with a reason, a schedule whose next date falls outside the
  range YNAB's web app accepts, 2000-01-01 to ten years after today (Clarifications; Lab L-86),
  and one on a closed account, storing
  nothing. A migrated schedule keeps YNAB's dates whatever they are.

**Targets**

- **FR-008**: A household member MUST be able to set, edit, snooze and remove a target of every
  kind YNAB offers: needed for spending (weekly on a weekday, monthly by a day or month end,
  yearly by a date, custom by a date with or without repeating every 1 to 11 months, yearly or
  every 2 years) with "set aside another" or "refill up to"; custom "fill up to"; "have a
  balance of" with or without a date; monthly savings; credit card payment targets (a specific
  amount each month, or pay off the balance by a date); and the monthly debt payment target on a
  loan's category. "Fill up to" is "refill up to" on a custom target.
- **FR-009**: For each category and month, the plan MUST compute what the target needs this
  month, what is underfunded, overall funded, overall left, percentage complete, months left in
  the period and expected completion, exactly as YNAB does, and zero for each before the
  target's creation month. Underfunded MUST be given both as YNAB's API publishes it and as its
  apps show it (they differ for a needed-for-spending target in a future month, research R11);
  auto-assign and the month's figures use the apps' figure, the reconciliation the API's.
- **FR-010**: A target MUST be snoozable only in the current month, and only when valid that
  month (it exists and its creation month is not after the current month). While snoozed its part of underfunded MUST be zero, overspending and upcoming outflows
  MUST still count, it MUST still count in the month's total of targets, and it MUST ask again
  the next month. Credit card payment targets MUST NOT be snoozable. The API's figure keeps
  the target's part while snoozed, as YNAB publishes it (Lab L-87).
- **FR-011**: The plan MUST give each month's total of targets and, where YNAB shows it, next
  month's, as YNAB's "Cost to Be Me" computes them, and MUST record a month's expected income
  without it ever adding to Ready to Assign.
- **FR-012**: The plan MUST refuse, with a reason, every target YNAB's editor cannot create, as
  research R2 lists them (an amount of zero or less except a card's pay-off target, a weekly
  target with a date, a balance target with a cadence, a debt target with a date, a spending
  target on a credit card payment or loan category, a target on Ready to Assign or
  Uncategorized), storing nothing. A yearly target without a date is refused for a person and
  kept when migrated, as YNAB's own data can hold one.

**Auto-assign and averages**

- **FR-013**: The plan MUST propose auto-assignments for the whole month, a group or selected
  categories by every option YNAB offers: underfunded, assigned last month, spent last month,
  average assigned, average spent, reduce overfunding, reset available and reset assigned, and
  for a credit card payment category also paid last month and average paid. Each proposal MUST
  equal YNAB's for the same plan and month.
- **FR-014**: "Underfunded" MUST fund each category's target underfunded plus what brings its
  available after upcoming outflows back to zero. For the whole month it MUST cover the
  visible, unhidden categories in YNAB's priority order (Clarifications) and stop when Ready to
  Assign is spent, funding the last entry partly; for selected categories it MUST fund them in
  full.
- **FR-015**: Applying an auto-assign MUST record its assignments as one step that names the
  option used, and undoing it MUST reverse every assignment of that step as one new step.
- **FR-016**: For each category and month the plan MUST compute assigned and spent last month
  and their averages over the category's months in use: from the first month with an
  assignment or activity, at most the last 12 before this month, empty months included,
  rounded half away from zero to the plan's step (research R8). "Spent" is the month's
  outflows; a card payment category averages its payments instead.

**Age of Money**

- **FR-017**: For each month the plan shows, the plan MUST compute Age of Money as YNAB does
  (Clarifications, as revised 2026-12-20 by YNAB's own figures): income is every inflow to a
  budget cash account but a transfer from another; every outflow from those accounts but a transfer to another,
  card payments included, spends it oldest first, a day's entries largest amount first; none
  until more than ten outflows have drawn from income, otherwise the mean age in days of the
  money spent by the last ten, rounded half up to a whole day (research R8, register YR-22).

**Loans**

- **FR-018**: A loan account MUST hold its interest rate, minimum payment and escrow, each able
  to change from a month on: a change made in a month replaces that month's terms and applies
  to the whole month (Lab L-84, L-89).
- **FR-019**: The plan MUST estimate each month's interest and escrow on a loan as YNAB does:
  a month with a payment has the whole month's estimate, interest on the month's opening balance
  (the loan's opening entry included in its first month) × rate / 12, rounded half up to the
  currency's step, and the month's escrow; a month without a payment has none (Lab L-84, L-103;
  YNAB's estimate on the active real plan, C-11 settled 2026-12-20; research R9). Recording a payment MUST write no transaction. Updating the loan's balance MUST
  write each month's estimate not yet written as an interest entry and, with escrow, an escrow
  entry, dated the later of the month's first day and the loan's opening entry's date and
  reconciled, before the adjustment (client code, matching YNAB's entries in the real plans).
  The migration carries YNAB's entries as they are.
- **FR-020**: The plan MUST project a loan's payoff: months to payoff and date for a payment,
  the payment for a payoff date, the effect of a one-time extra payment, and the interest saved,
  each with the terms in effect today and the payment net of escrow (Lab L-84), and MUST report
  when a payment never pays the loan off (it does not exceed the first month's interest).

**Reconciliation**

- **FR-021**: A household member MUST be able to reconcile an account to a bank balance: when
  the cleared balance matches, every cleared transaction becomes reconciled; when it differs, a
  reconciliation adjustment for the difference (dated today, reconciled itself) is recorded on
  the cleared balance first. On a loan account, a balance update MUST measure the working
  balance and lock cleared and uncleared transactions alike, and its adjustment MUST leave the
  balance at the lender's figure, a rate changed in the same update included (kept ours, Lab
  L-89, register YR-49). An account whose only transaction is a zero starting balance dated
  today MUST take the difference in that entry instead (Lab L-82).
- **FR-022**: An adjustment on a budget account, credit cards included, MUST be categorised to
  Ready to Assign and move it as feature 001's rules move such an amount (on a card in debt,
  not at all); on a loan or tracking account it MUST have no category and change only the
  account balance (Lab L-82, L-83). A reconciled transaction MUST NOT be unreconciled.

**Migration and the rules' standing**

- **FR-023**: The migration MUST carry every target (with its snoozes), schedule and loan detail
  from YNAB, idempotently, and apply only what changed on a rerun.
- **FR-024**: The reconciliation command MUST compare, for every category and month, the target
  figures YNAB's API publishes (research R11) and every month's Age of Money with ours, and
  every schedule's next date, reporting each difference. Upcoming figures and averages, which
  the API does not publish, MUST be proven by acceptance tests and, read locally only, against
  the independent analysis's YNAB-derived values (research R11).
- **FR-025**: Every rule this feature adds MUST cite its support article or its row in
  `docs/ynab-reference.md`, and every agreement, adoption or conflict with the independent
  analysis MUST be recorded there.
- **FR-026**: Every new write MUST go through an Action with its preconditions, and every new
  figure MUST be derived from stored facts, never stored as a source of truth.

### Key Entities

- **Target**: a category's goal: its kind, amount, cadence and frequency, day, date, "set aside
  another" or "refill up to", creation month; at most one per category.
- **Target snooze**: a month in which a category's target is silenced.
- **Target figures** (derived): needed this month, underfunded, overall funded, overall left,
  percentage complete, months left, expected completion; the month's total of targets.
- **Expected income**: what a household member expects to earn in a month; never money.
- **Scheduled transaction**: a transaction's fields plus a frequency, its anchor date and next
  date; its occurrences become ordinary transactions, as in YNAB, with no stored link.
- **Upcoming figures** (derived): per category and month, the amount, count and first date of
  scheduled occurrences still to come.
- **Auto-assign proposal** (derived) and **auto-assign run**: the assignments an option
  proposes, and the group of movements recorded when it is applied or undone.
- **Averages** (derived): last month's and average assigned and spent per category.
- **Age of Money** (derived): per month.
- **Loan terms**: interest rate, minimum payment and escrow of a loan account, each from a date.
- **Payoff projection** (derived): months, date, payment and interest saved.
- **Reconciliation**: the act that locks an account's cleared transactions, with its
  adjustment when the balances differ.
- **Ready to Assign breakdown** and **available breakdown** (derived): the lines of FR-001 and
  FR-002.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: For both real plans, every target figure YNAB's API publishes (research R11) for
  every category with a target (78 today) in every month, every schedule's next date (40
  today) and every month's Age of Money match ours exactly: the reconciliation reports 0
  differences, alongside feature 001's 0.
- **SC-002**: Re-running the migration on an unchanged plan changes nothing.
- **SC-003**: Every rule this feature adds has acceptance examples from YNAB's documentation
  or, where it is silent, from its register row and primary hypothesis (constitution VI),
  replaced by the Lab plan's observation once made, written as tests that failed before the
  rule existed, and every rule has its row in the reference register.
- **SC-004**: For every month of both real plans and the Lab plan, the Ready to Assign and
  available breakdowns add up exactly to the figures feature 001 computes.
- **SC-005**: Every target, schedule, auto-assign and reconciliation case YNAB refuses is
  refused with a reason and stores nothing.
- **SC-006**: Every auto-assign option, run in the Lab plan and in ours on the same facts,
  proposes the same assignments.

## Assumptions

- The two real plans and the Lab plan remain readable through YNAB's API and web app for the
  length of this feature; the Lab plan is the only one written to.
- Where YNAB's documentation, the independent analysis and observed behaviour disagree, the
  order of evidence in constitution VI decides, and the outcome is recorded in the register.
- Days of Buffering is not built: YNAB no longer computes it (independent analysis, level D;
  no support article).
- Bank imports and pending imported transactions stay out of scope; a scheduled occurrence's
  matching with an import is therefore not built.
- Overspending always lowers next month's Ready to Assign (register YR-27): YNAB offers no
  setting to change it.
- The plan's "today" is an input, as in feature 001; occurrences become transactions when the
  plan is computed on or after their date.
