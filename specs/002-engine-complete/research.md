# Research: Engine Complete

Sources consulted before this plan (constitution VI), each cited where it decides:

- **support.ynab.com**: 38 articles on targets, scheduled transactions, auto-assign, Age of
  Money, loans and reconciliation; and api.ynab.com's OpenAPI v1.95.0 (the `ynab` SDK 5.1.0's
  models).
- **The independent analysis** (`~/Development/ynab_info`):
  - docs 01 to 10;
  - its engine's `goals`, `schedule`, `aom`, `debt` and `periods` modules and their tests;
  - its sync schema (`schema/entities.json`);
  - YNAB's own web-client code in `evidence/bundles`, read for auto-assign, Cost to Be Me,
    snooze, target editing, schedule dates, reconciliation and both breakdowns.
  - `evidence/data` and `evidence/har` were not opened.
- **The Lab plan's web app**, observed 2026-12-12: the Ready to Assign breakdown, the
  category inspector, auto-assign options and the target editor.
- **The real plans**, read-only, counts and shapes only: target types and cadences, schedule
  frequencies, loan fields (probe of 2026-12-12), and months per export (12 and 55, counted
  from each `Plan.csv` on 2026-12-12).

Rows `YR-39` onward in `docs/ynab-reference.md` record each rule as it is built.

## R0. Where YNAB's client code stands in the order of evidence

- **Decision**: YNAB's web-client code is read from the independent analysis's evidence. It
  ranks with that analysis's level-A rules (constitution VI, item 3):
  - a primary hypothesis where support.ynab.com is silent;
  - below the article where they disagree;
  - settled only by YNAB's own figures (the real plans' oracle) or the Lab plan (item 1).
- **Labels used below**: **settled** (an oracle or the Lab agrees), **hypothesis** (with the
  oracle or Lab question that settles it, R12) and **conflict** (with the source that wins
  meanwhile). A hypothesis is never written as a finding.
- **Rationale**: client code shows what YNAB's app does, but a server rule can override it, and
  it is not observed behaviour. Moved to [decision 0007](../../docs/decisions/0007-ynab-client-code-in-the-order-of-evidence.md).

## R1. Architecture: extend feature 001, nothing new in kind

- **Decision**: the new figures are pure Functions in `packages/domain/src/engine`, called with
  the plan's facts and today. The new facts are Object Types in the one ontology, written only
  through Actions. Each Function takes the `PlanFacts` and `monthFigures` result it needs,
  never recomputes them, and cites its article or register row.
- **Rationale**: feature 001's split already holds every rule in one place and runs on the
  device and the server alike (constitution IV); every new figure YNAB shows is derived from
  facts YNAB also stores (constitution II).
- **Alternatives considered**:
  - **Port the independent analysis's Python engine verbatim.** Rejected:
    - parts of it are level B or C;
    - it contradicts itself on the goal period's month count (§6.2 against §14);
    - it reads YNAB's server fields rather than our facts.
    - Its level-A rules are ported as rules, with their tests as acceptance examples.
  - **Compute target figures in the store and cache them.** Rejected: a derived figure stored
    goes stale when a transaction changes (constitution II).
  - **Store upcoming occurrences.** Rejected: they are a function of the schedule and today.
  - **One feature per rule family.** Rejected in decision 0006.

## R2. Targets: one definition per category, snoozes per month

- **Decision**:
  - A category has at most one Target, its current definition: kind, amount, cadence,
    frequency, day, due date, the whole-amount flag, and its creation date (YNAB's
    `goal_creation_month`, which the API gives as a date: Lab L-91, 2026-12-12, read
    `2026-12-12` for a weekly target created that day and `2026-12-01` for monthly ones).
  - A snooze is a fact per category and month; a person may write one only for the current
    month (FR-010).
- **Rationale**: YNAB holds one goal per category (`goal_*` on the category; the analysis's
  schema). The analysis's engine reproduced 165 of 165 month cells from the current definition
  and its creation month: settled for its plan; the real plans' oracle re-checks it (R11).
- **Mapping of YNAB's choices to stored fields** (hypothesis: client code at
  `wrapper.pretty.js:148468-148558`; the API contract agrees on each field's meaning):

  | Choice                                    | kind                | wholeAmount  | cadence / frequency                | day                      | due date |
  | ----------------------------------------- | ------------------- | ------------ | ---------------------------------- | ------------------------ | -------- |
  | Weekly, set aside another / refill up to  | neededForSpending   | true / false | 2 / 1                              | weekday 0–6              | none     |
  | Monthly, set aside another / refill up to | neededForSpending   | true / false | 1 / 1                              | 1–31, or none = last day | none     |
  | Yearly, set aside another / refill up to  | neededForSpending   | true / false | 13 / 1                             | none                     | required |
  | Custom, set aside / fill up to, repeating | neededForSpending   | true / false | 1 / 1–11 months, or 13 / 1–2 years | none                     | required |
  | Custom, set aside / fill up to, no repeat | neededForSpending   | true / false | 0                                  | none                     | required |
  | Custom, have a balance of, with a date    | targetBalanceByDate | none         | none                               | none                     | required |
  | Custom, have a balance of, no date        | targetBalance       | none         | none                               | none                     | none     |
  | Monthly savings (legacy and API)          | monthlySavings      | none         | 1 / 1                              | none                     | none     |
  | Card: pay a specific amount monthly       | monthlySavings      | none         | 1 / 1                              | none                     | none     |
  | Card: pay off the balance by a date       | targetBalanceByDate | none         | none                               | none                     | month    |
  | Loan: monthly debt payment                | debtPayment         | none         | 1 / 1                              | 1–31                     | none     |
  - "Fill up to" is "refill up to" labelled for a custom target; the stored fields are the same.
  - A card target is recognised by its category being a card payment category, not by a field.

- **What the editor cannot create** (FR-012; client code, validation and normalisation):
  - an amount ≤ 0, except a card's pay-off target, whose amount is the card's debt;
  - a weekly target with a date; a balance target with a cadence; a debt target with a date;
  - a spending target on a card payment or loan category, any target but its two on a card
    payment category, and a debt payment target on a category that pays no loan (the editor
    offers each category only its own kinds);
  - a cadence of 3..12 or 14, the API's older cadences the editor no longer writes; the
    migration keeps one when YNAB holds it;
  - "set aside another" on any target but a spending one (the client stores no flag there);
  - any target on Ready to Assign or Uncategorized;
  - a yearly target without a date (the editor always saves one). The migration keeps such a
    target when YNAB holds it.
- **Creation date on edit** (client code `:148648-148667`; Lab L-85 agrees, 2026-12-12: an
  amount edit reset it to the viewed month, a day-only edit kept it; Lab L-91: a weekly target
  set in the current month is dated today; register YR-44):
  - a new target takes the viewed month's first day, or today when it is weekly and the viewed
    month is the current one;
  - an edit keeps the original date only when the viewed month is not before its month and the
    target, needed for spending after the edit, was needed for spending or monthly savings and
    stays undated with the same cadence and amount, or was needed for spending and stays dated
    or stays weekly; any balance, savings or debt target after the edit takes a new date, as
    the client's `shouldUseOriginalGoalCreatedOn` requires `Needed` for the new target;
  - any other edit resets it as a new target. A migration keeps YNAB's date.
- **Alternatives considered**: a target history per month. Rejected: no source shows YNAB
  keeping one, and the oracle would expose it.

## R3. Target figures: the level-A rules, ported

`targetFigures(facts, category, month)` ports analysis doc 03 §6, `goals.py` and the client at
`wrapper.pretty.js:140110-140200`. Settled for the analysis's plan (165 of 165); the real
plans' oracle re-checks the figures the API publishes (R11).

- **Due date of a month's period**: the stored due date is the first; a repeating target's due
  date for month m is the first one plus whole cadence steps until it is not before m. The API
  does not publish it: its per-month `goal_target_date` (`goal_target_month` in the plan read)
  is the stored date in every month, past ones included (real plans' reads, 2026-12-20: 457 of
  457 month entries equal the category's; register YR-63). The oracle checks it through the
  figures it drives.
- **Period**:
  - monthly savings, debt payment and undated targets: the month itself;
  - a dated target whose due month is m or later: from m to the due month;
  - a dated target whose due month is before m: from its creation month to the due month.
- **Months left**: `C = monthsBetween(m, periodEnd) + 1`, not clipped; it may be zero or
  negative once the due month has passed.
- **Effective target**: the monthly amount for savings; the amount for debt payment; for a
  card's pay-off target, the card's debt at the month's end (`|min(balance, 0)|`); otherwise
  the amount. Lab L-92 (2026-12-12) agrees: a card's pay-off stores
  `goal_target` 0 and asks its debt over the months left; a card's monthly amount counts only
  this month's assignment, whatever the payment category holds.
- **Funded** (`goal_overall_funded`):
  - savings and debt payment: assigned this month;
  - otherwise assigned this month, plus, at the period's first month, the previous month's
    available if positive (nothing when the whole-amount flag is set), and in later months the
    previous month's funded. `goals.py` carries nothing at all for "set aside another"; Lab
    L-93 (2026-12-12) settled it for YNAB: a yearly 600 with 50 set aside in December keeps
    funded 50 in January and asks 50.00 there, not 54.55 (register YR-51). Lab L-95
    (2026-12-14) settled the rest with targets whose periods change within the two months the
    API serves: a new period starts from nothing (L-95 A asks 50.00 in January after 100 set
    aside in December), and a first period runs from creation to the first due date, however
    many steps that is (L-95 B, every 2 months, asks 25.00 over 4 months). Past the due date
    of a target that does not repeat it asks nothing (L-93 N in the web app's February);
    whether funding set aside before the due date keeps counting there is not observed, and
    cannot be from here: the web app showed February 2027 once on 2026-12-14, then sent every later request for it to January, and the API serves no month past the next (404). In a future month the apps keep this funding too (the web app's January asks
    50.00), unlike a refill (US1-AS8).
- **Left** (`goal_overall_left`): savings and debt: max(0, target − assigned);
  needed for spending: max(0, target − funded); balance kinds: max(0, target − available).
- **Need this month** (not published by the API):
  - savings and debt: the effective target;
  - needed for spending and balance by date: if `C ≤ 0`, zero; otherwise
    `max(0, ceilToStep(weighted, C))`, where `weighted` is target − (funded − assigned) for
    needed for spending, and target − available + assigned for balance by date;
  - an undated balance target: zero.
- **Underfunded** (API's `goal_under_funded`):
  - savings and debt: left;
  - needed for spending and balance by date: zero if `C ≤ 0`; if assigned is negative and
    target − available + assigned is negative, max(0, target − available) for balance by date
    and max(0, target − funded) for needed for spending; otherwise max(0, need − assigned);
  - an undated balance target: zero.
- **Underfunded as the apps show it**: as above, except that a needed-for-spending target
  viewed in a future month ignores funding from before that month (API contract's note on
  `goal_under_funded`; US1-8). Auto-assign and the month's totals use this figure.
- **Percentage complete**: savings, debt and needed for spending: funded / effective target; a
  card's pay-off target: funded / (left + funded); balance kinds: available / target. Each is
  floored to a whole percent and clamped to 0..100; a zero denominator gives 0.
- **Expected completion**: an undated balance target with left > 0 and assigned > 0:
  `ceil(left / assigned)` months; otherwise 0 (the analysis's level-A rule). The API publishes
  it as `goal_months_to_budget`, which equals C for every other kind: both real plans' undated
  balance targets give 0 in 38 of 38 cells without a pace and the pace in the one with it
  (T043, 2026-12-20), where this research first said C.
- **Creation-month gate**: before the creation date's month the target has no figures, and it
  does not count in that month's total of targets. YNAB's API gives every figure null there
  (Lab, 2026-12-12: L-88 R, created 2027-01-01, read in December: percentage, months to
  budget, underfunded, overall funded and left all null; January's present), where `goals.py`
  writes 0: YNAB's figures rank first (constitution VI), so the engine omits the target.
- **Weekly targets**: amount × the number of the target's weekday in the month (client code
  counts them; support article's example); in the creation month only those from the creation
  date on (client `calculateGoalWeeksInMonth`; Lab L-91: 10 on Mondays created Saturday
  12 December asked 30.00 in December, three Mondays left of four, and 40.00 in January).
- **Named roundings**: `ceilToStep(numerator, denominator)`, the least multiple of the plan's
  step ≥ the exact quotient (the level-A `round_money(…, CEIL, digits)` without a float); the
  percentage floors; expected completion is an integer ceiling. Each is property-tested.
- **Alternatives considered**: the analysis's §6.2 clipped `C`. Rejected: §14 and the 165/165
  run use it unclipped, and YNAB publishes negative expected completions.

## R4. Snooze, the month's total of targets and expected income

- **Snooze** (client code and support article agree; Lab L-87 and L-90 agree for the apps'
  figures, 2026-12-12; register YR-43): the target's part of underfunded is zero; overspending and upcoming outflows still count toward the category's
  total underfunded (R7); it still counts in the month's total of targets; not on a card
  payment target. YNAB's API gives one `goal_snoozed_at` timestamp; its month is the month the
  snooze applies to. YNAB's API keeps the target's part in `goal_under_funded` while snoozed
  (L-87: 100 published, 20 in the apps), so the API's figure (R3) ignores the snooze.
- **Month's total of targets ("Cost to Be Me")** (client code; the support article gives no
  formula; Lab L-87 and L-90 agree on what counts: a snoozed target in, a target not yet valid
  out):
  - always the current calendar month, ignoring snooze, skipping hidden categories and
    categories whose creation month is later;
  - a visible category in a hidden group counts here, while auto-assign skips it (YR-59;
    Lab L-105, 2026-12-20: hiding the group left Cost to Be Me unchanged);
  - a monthly "refill up to" counts its full amount;
  - a weekly target counts amount × the number of its weekday in the whole month, its
    creation day ignored, unlike its need (Lab L-96, 2026-12-14: YNAB's 745.00);
  - any other target counts its need this month (R3);
  - next month's total uses the same rules for next month with no further assignment, and is
    given only when higher than this month's.
- **Expected income**: a fact per plan and month, never negative, never entering Ready to
  Assign (support article; client code).

## R5. Scheduled transactions: dates and upcoming figures

- **Decision**: `nextDate(schedule, after)` per frequency (hypothesis, client code at
  `wrapper.pretty.js:144512-144560`; the support article agrees where it speaks; the real
  plans' `date_next` is the oracle):
  - **Day steps**: daily 1, weekly 7, every other week 14, every 4 weeks 28.
  - **Month steps**: monthly 1, every other month 2, every 3 months 3, every 4 months 4, twice a
    year 6. Each lands on the anchor (`dateFirst`'s day) clamped to its month's end, so a
    monthly schedule on the 31st returns to the 31st after a short month (analysis engine:
    1,119 of 1,119 upcoming figures, settled for its plan; Lab L-80 agrees).
  - **Year steps**: yearly 1, every other year 2, added to the previous date with no return to
    the anchor (client `:144512-144588`; Lab L-80, 2026-12-12; register YR-39).
  - **Twice a month**: the anchor day and 15 days later; an anchor after the 15th runs on day −
    15 and on the day; the later date is clamped to the month's end. Settled by Lab L-99
    (2026-12-14; register YR-54): anchors on the 20th and 31st moved to the 5th and the 16th;
    the analysis's anchor + 15 is wrong there.
  - **Never**: one occurrence.
  - **29 February on a yearly schedule**: the 28th from its first common year on, and it stays
    there in later leap years (L-80: 2029, 2030, 2031, then 2032-02-28).
- **Upcoming**: per month and category, the amount, count and first date of occurrences after
  today and in the month; a split spreads by part (analysis test
  `test_each_split_lands_in_its_subcategory`). These are YNAB's sync fields
  `upcoming_transactions`, `upcoming_transactions_count` and
  `upcoming_transactions_first_date` (analysis schema); the public API does not publish them.
  A one-off schedule and one on a hidden category count; one in a closed account counts nowhere
  (Lab L-100, register YR-23, settling C-13 and C-14).
- **Alternatives considered**: the analysis's day-learning for twice a month. Rejected for new
  schedules: ours have no YNAB instances, and the client rule gives the same days. The
  migration keeps YNAB's `date_first` and `date_next`.
- **The anchor on edits** (Lab L-98, 2026-12-14; register YR-53): a new schedule's date is its
  anchor and its next date; editing the date or the frequency makes the next date the anchor
  again; any other edit (memo and amount observed) keeps it. This matches the analysis's
  model, where YNAB stores a single `date` per schedule.

## R6. Scheduled transactions: entering occurrences

- **Decision**:
  - `dueOccurrences(facts, today)` lists occurrences on or before today not yet entered,
    oldest first, in open accounts only. One more than 12 months before today is listed as a
    skip.
  - The caller (feature 003's server job, or a device once online) enters each through the
    Action `enterScheduledOccurrence`, whose input names `occurrenceDate`, which must equal the
    schedule's `dateNext`; otherwise it refuses with `schedule.stale`.
  - That Action creates the transaction dated `occurrenceDate` (or skips it), then advances
    `dateNext` one period, or deletes a one-off schedule.
  - With `now: true` it is "Enter now": the same occurrence, dated today and approved (L-80).
  - **Dates** (Lab L-86, 2026-12-12; register YR-41): a person's schedule takes a next date from
    2000-01-01 to ten years after today, as YNAB's web app does; outside it is refused with
    `schedule.date`. Kept ours: YNAB's web app saves a later date silently as a transaction
    dated today. YNAB's public API takes a narrower range (one week back, five years ahead);
    the migration keeps YNAB's dates whatever they are.
  - An entered occurrence (hypothesis, client code `:144603-144710` and support article):
    cleared in a cash account, else uncleared; approved in a loan account or when entered now,
    else awaiting approval; no category where its category is hidden.
- **Rationale**: the engine stays pure; the schedule's `dateNext` makes entry idempotent (a
  replay returns its first result by operation id; a second device's entry of the same date
  finds `dateNext` moved and is refused).
- **Awaiting approval** (Lab L-81, 2026-12-12; register YR-40): an entered occurrence awaiting
  approval counts in every figure, as any unapproved transaction (feature 001).
- **Alternatives considered**:
  - YNAB's client id `"{scheduleId}_{date}"` stored on the transaction: rejected; our ids carry
    entry order (decision 0005), and `dateNext` already prevents a duplicate.
  - A stored link from a transaction to its schedule: rejected; YNAB's transaction carries
    none (API contract).
  - Entering occurrences inside the engine: rejected (constitution IV).

## R7. Auto-assign

- **Decision**: `autoAssignProposal(facts, today, month, option, scope)` returns the changed
  assignments; `applyAutoAssign` records them as one MoneyMovementGroup with the option's
  source; `undoAutoAssign` records the opposite movements as a new group.
- **Per option** (hypothesis, client code `wrapper.pretty.js:188854-188929`; the support
  article names each; SC-006's Lab scenarios settle them):
  - assigned last month, average assigned: set assigned to that figure;
  - spent last month, average spent: set assigned to that outflow figure, sign-flipped;
  - paid last month, average paid (card payment categories): the same with card payments;
  - month-wide or group-wide spent last month and average spent also set a card payment
    category's assigned to its spent figure, which is zero, as the client's `HK` computes it
    for every category in scope (analysis doc 03 §8; Lab L-104, 2026-12-20: Card B's 10.00 went
    to 0 and Card A, which paid 5.00 last month, stayed at 0);
  - reduce overfunding (client `calculateTotalOverFundedAmount`, `:140384`): lower assigned
    by what exceeds the target's need this month; where the target needs nothing this month, by
    what is funded above its amount (a balance target counts last month's available and this
    month's spending; a card payment category without a target its available above the card's
    debt); never leaving available after upcoming outflows below zero;
  - reset available: lower assigned by the available; reset assigned: set assigned to zero;
  - underfunded: raise assigned by the category's total underfunded: the target's underfunded
    as the apps show it (zero when snoozed) plus what brings available after upcoming outflows
    back to zero (client `:140364-140383`).
- **Settled** (Lab L-102, 2026-12-15, register YR-59): the web app offers these options and no
  Upcoming or Goal Target option for a category with a target, though the client code holds
  both; it shows reduce overfunding only above zero. Every option L-102 read equals
  `autoAssignProposal` on the Lab plan.
- **Order and caps** (client code; Lab L-90, 2026-12-12, settles card last, date before
  category order and the partial last entry; register YR-45): as the spec's Clarifications state. The whole month covers visible,
  unhidden categories and stops when Ready to Assign is spent, funding the last entry partly;
  a selection funds in full, even past Ready to Assign. A group is a selection: the web
  app's group checkbox selects its categories (client `qK` funds in full whenever categories are
  selected). Each entry's date is the client's `goalFinishDate` (`engine/neededBy.ts`), moved on
  by the whole weeks a weekly target holds, or the first upcoming outflow if earlier; a weekly
  target adds an entry for each later weekday of the month, capped at a week's amount. A card
  payment category whose target does not apply asks the debt its available does not cover,
  less the month's uncategorized and unfunded card spending (client
  `remainingUnderfundedAmount`). Lab L-102 (2026-12-15) settles the totals (YR-45); C-18 stays
  open for weekly targets every 2 or more weeks.
- **Apply and undo** (kept ours, register YR-60): `applyAutoAssign` always records one
  MoneyMovementGroup, where YNAB's client groups only two or more changes; YNAB undoes through
  its client's undo stack, which syncs nothing, while ours undoes a group as a new group. The
  undo is refused when a category no longer holds the assigned amount the group left, recorded
  on each of its movements (`assignedAfter`), or was deleted since. Considered and rejected
  (review of US3, 2026-12-15): ordering movements by id, which migrated random ids and a device
  clock behind defeat (an undo left −70 assigned); by `movedAt`, the same clocks; refusing on
  any later movement, which needs an order the facts do not hold. A category that changed and
  came back is undone as if it had not; a migrated auto-assign, which records no amounts, is
  not undoable.
- **Source** (kept ours): each option writes the source named for it in our enum. YNAB's
  client stores two swapped (underfunded writes `auto_assign_due_date`, upcoming writes
  `auto_assign_underfunded`); the public API exposes no source, so honest names cost nothing.
- **Alternatives considered**: one Action per option. Rejected: the options differ only in the
  proposal.

## R8. Averages and Age of Money

- **Averages** (analysis doc 03 §8, level A, 351 of 351, settled for its plan; the support
  article sets the 12-month cap, which that plan's history could not distinguish):
  - window: from the category's first month with an assignment or activity, the last 12 months
    before this one at most, empty months included;
  - spent = the month's outflows; card payment categories average payments instead and have
    zero spent figures; their assigned figures are what was assigned, not the analysis's zero
    (Lab L-102, 2026-12-15; register YR-58);
  - each mean rounded half away from zero to the plan's step (`roundHalfAwayToStep`,
    property-tested).
  - The public API does not publish averages; they are proven by acceptance tests and, read
    locally only, against the analysis's YNAB-derived values (R11).
- **Age of Money** (the analysis's level-A rule, then the real plans' `age_of_money`, T043,
  2026-12-20):
  - pool: every inflow to a budget cash account but a transfer from another, refunds and a
    tracking account's transfers in included;
  - outflows: every negative amount in those accounts but a transfer to another, card payments
    included, in order of date, a day's entries largest amount first (its income, then its
    smallest outflow), equal amounts in entry order (decision 0005);
  - why: the analysis's plan held only Ready to Assign income and no transfer between cash
    accounts, so its 11 of 11 could not tell these apart. On the real plans its rule matched 2
    of 55 (archived) and 2 of 12 (active) months; this one matches 48 of 56 and 13 of 13, and keeps the
    analysis's compared months. A month's figure exists for every month the plan shows, to the
    month after the later of today's and its last, as every figure (YR-36). Variants measured and rejected (archived, active): Ready to
    Assign income alone (28, 3), transfers between cash accounts spent (2, 2), a day in entry
    order (28, 6), a day's outflows largest first (26, 5), every transfer left out (6, 1), a
    tracking account's transfers in not income (35, 4), starting balances not income, as the
    support article says (16, 2), split parts as outflows (23, 6), outflows grouped by day,
    ages rounded first, unapproved or uncleared entries left out (no better);
  - stale figures, settled 2026-12-20 (C-21): the archived plan's other months, June 2026 on
    (8). With no entry after 2026-03, YNAB held March's figure to May, 21 days less in June
    and July, and none from August. YNAB's server computes the figure (its client only reads
    it), and had not recalculated those months: after a 1.00 inflow was entered and deleted
    there (owner's approval), every month from 2026-03 to 2027-01 holds March's figure, the
    rule's, and a fresh export reconciles with 0 differences;
  - each outflow draws oldest first; its age is the amount-weighted mean of the days its money
    waited, kept as an exact fraction; an outflow that draws nothing adds no age;
  - a month's figure: none until more than ten outflows have drawn from income (more than ten
    ages); otherwise the mean of the last ten,
    rounded half up to a whole day (`roundHalfUpDays`); a month with no outflow keeps the
    previous figure.
  - It takes `today` only for the months it covers (YR-36). It counts every entry, and a
    person cannot enter one after today (YR-57); whether YNAB counts a migrated entry dated a
    day ahead (L-100) is unobserved.
  - A split counts whole, as one entry of its net amount: a split inflow is income like any
    other inflow, and a split outflow draws its net amount (split parts as separate outflows
    matched worse, above). The exception is a part that moves money to another cash account.
    It is left out, as a plain transfer is (FR-017, feature 002 review), so the split counts
    for its other parts. Neither real plan holds such a part, so YNAB's figures neither confirm
    nor contradict it.

## R9. Loans: terms, interest, escrow and payoff

- **Terms**: facts since feature 001 (`Account.loanDetails`), each a series keyed by the ISO
  date of the first day of the month it applies from; the terms of a month are the latest
  entry not after its first day. A change made in a month replaces that month's entry and
  applies to the whole month (Lab L-84 and L-89, 2026-12-12: a loan created mid-December was
  keyed `2026-12-01`, and a rate changed later that month replaced the same key, "for December
  and going forward"; register YR-48). Pending (owner's list): YNAB's editor can also apply a change to the
  current month only, writing the previous value back from the next month (client
  `setHistoryValueForCurrentMonth` with keep-forward off, `wrapper.pretty.js:211738-211745`);
  the spec asks only for "from a month on". Observed shapes (real plan probe and Lab, 2026-12-12):
  rates are integers equal to the percentage × 1000; minimum payments and escrow are
  milliunits. Feature 002 adds `setLoanTerms`.
- **Interest and escrow**:
  - Two figures, two sources. The support article says a month's first payment carries the
    whole month's interest. YNAB's figures (real plans, read 2026-12-12, shapes only) show the
    auto loan's interest entries dated the 1st of four consecutive months, reconciled, with no
    payee, none on a payment date, and none for a later month that had a payment; feature 001
    found every loan balance equal to the sum of its transactions. The client code explains
    both: the server estimates each month's interest and escrow (`debt_interest_due` and the
    escrow estimate, sync fields), and only "Update Balance" turns the estimates into
    transactions, each dated the later of its month and the loan's opening entry's date and
    reconciled; no client code writes interest when a payment is recorded.
  - Adopted (settled by YNAB's figures and the client code): the estimate is a derived figure;
    `recordTransaction` writes nothing extra; `updateLoanBalance` first writes, for each month
    with a non-zero estimate and no interest (or escrow) entry yet, one such entry of that
    estimate, with no payee and no category as YNAB's, then measures the adjustment. The migration carries YNAB's entries as facts.
  - The estimate (Lab L-84, 2026-12-12; register YR-47): interest is balance × rate /
    1,200,000 with the balance before the month's first payment and the month's terms; escrow
    is the month's escrow amount. Both exist from the month's first payment on, the loan's
    first month included (a loan opened mid-December at 10,000 and 12% showed 100.00 after its
    first payment, none before it; a mortgage of 1,000 at 6% with escrow 20 showed 5.00 and
    20.00), and once per month (a second payment left it unchanged). The hypothesis "none in
    the loan's first month" was wrong. YNAB's API `balance` includes the month's estimates as
    uncleared; `cleared_balance` does not, so the reconciliation compares a loan's balance with
    them added. Basis and rounding (2026-12-20): the month's opening balance, with a starting
    balance entered this month on or before the payment (L-84: opened and paid the same day).
    The loan's opening entry is its Starting Balance entry (its debt type is `charge`, L-103), or
    for a loan opened in this app, its first entry that is no payment (US8 review); the interest
    rounded half up to the currency's step, then made an outflow. Lab L-103 (10,000.50 from
    15 November at 12%, a charge on 10 December, the payment on the 15th) gave 100.01: not the
    balance before the payment (110.01), not floor (100.00), not the milliunit (100.005). The
    active real plan's November estimate agrees to the milliunit (T043); the balance before the
    payment with the day's charge counted gave 0.992 of it. YNAB's client only copies the
    server's estimate (`Math.round` at `wrapper.pretty.js:135878` serialises it), so it did not
    decide the rounding. The interest entries the household wrote by hand are the bank's
    figures and follow no rule of YNAB's (C-11).
  - "Update Balance" (Lab L-84, L-89; register YR-49): every entry of the loan becomes
    reconciled and the month's estimate shows as reconciled interest; the adjustment has debt
    type `balanceAdjustment`, no category, the payee and memo of R10. Whether that interest
    becomes a transaction YNAB's API lists is open (C-12: none listed right after; re-read on or
    after 2027-01-01); the real plans' entries dated the 1st suggest it does. Kept ours: when
    the rate changes in the same update, YNAB measured its adjustment against a re-estimate at
    the new rate it did not write (L-89: lender 9,650, adjustment +50, balance left at 9,550);
    ours writes the month's unwritten estimate at the month's terms first and then measures the
    adjustment, so the balance lands on the lender's figure.
  - Escrow on a personal loan: YNAB's form offers none; escrow is a mortgage's (L-84).
- **Payoff** (with today's terms; T035, 2026-12-20, read from the client's amortisation
  `fy`, `gy` and the payment-for-count closed form, `wrapper.pretty.js:142489-142610`):
  - The client uses closed forms, not a month-by-month simulation (this entry's first wording
    was wrong): with B the balance less a one-time extra, P the payment less escrow and
    r = rate / 1,200,000 a month, the count is c = ln(P / (P − B·r)) / ln(1 + r), the months
    are ⌈c⌉ (Lab L-84 and L-89: 40, 39, 52 and 13), the interest is c·P − B rounded half
    toward +∞; one payment, with the month's interest `gy`, when P ≥ B + round(B·r); B / P
    payments and no interest at a rate of 0.
  - Ours computes c in 60-digit fixed point from exact fractions (atanh's series in `BigInt`)
    and checks a whole c exactly, so every device gives the same months and interest; a
    float logarithm could differ between JavaScript engines (constitution IV).
  - Payment for a payoff month, n payments from the first month: B·r·(1+r)^n / ((1+r)^n − 1)
    exact, rounded up to the milliunit and then to the step, escrow added; never when that
    equals the first month's interest (Constant), or when, rounded, it pays off more than a
    month before the date (Infinite, as the client's `|n − c| > 1`).
  - "Never": P − B·r = 0 (Constant, the balance never falls) or below it (Infinite).
  - The interest saved by a larger payment or a one-time extra is the difference between two
    projections' interest, as the client's `budgetPlanSavings`.
  - Left to the loan screen (owner's list): which month is the first payment's (the client's
    planner starts next month once this month's payment is made, and skips this month for a
    loan opened this month whose category has nothing available), and how a one-time extra
    merges with this month's payment; the functions take the first month as input.
  - Kept ours: the exact result can differ from YNAB's float by one month or one milliunit
    where the float's error crosses a boundary; recorded in the register.
- **Alternatives considered**: a float in the exponential, then rounding (constitution I
  forbids a float on money); searching for the least sufficient payment (can differ from the
  closed form YNAB shows). Moved to [decision 0008](../../docs/decisions/0008-exact-rational-loan-maths.md).

## R10. Reconciliation

- **Decision**: `reconcileAccount(account, bankBalance, today)` is one Action (hypothesis,
  client code and support article agree):
  - when the cleared balance differs, it first records an adjustment for the difference:
    payee "Reconciliation Balance Adjustment", dated today, reconciled itself; categorised to Ready to Assign on a budget account, credit cards
    included, and with no category on a tracking or loan account (client
    `wrapper.pretty.js:156700-156745`; Lab L-82, L-83);
  - except that an account whose only transaction is a zero "Starting Balance" dated today
    takes the difference in that entry (client `:156687-156698`; Lab L-82, Card B);
  - kept ours: a lone zero starting balance that is a split or a transfer takes a new
    adjustment instead, since amending it would leave its parts or its pair at the old amount
    (YNAB's client amends any such entry);
  - kept ours: no memo. YNAB writes "Entered automatically by YNAB", which names YNAB, and the
    product never shows its name (constitution VI); the payee's role marks the entry, and the
    migration carries YNAB's own memos as they are. The payee is YNAB's own Reconciliation
    Balance Adjustment payee (`Payee.kind`), created on the first reconcile that needs it;
  - then every cleared transaction becomes reconciled, and the account records when; uncleared ones stay as they are, and a
    second reconcile the same day adds nothing (Lab L-83).
  - `updateLoanBalance` on a loan measures the working balance; its adjustment has no category,
    and every transaction, uncleared included, becomes reconciled.
  - A reconciled transaction cannot return to cleared or uncleared through any Action.
- **A credit card** (settled, Lab L-82, 2026-12-12; register YR-46): the client was right on
  the category, Ready to Assign; the adjustment then moves Ready to Assign by feature 001's
  rules (YR-8), so on a card in debt it moves nothing, which is what the support article
  describes ("the plan is unaffected"). Observed: −10 on a card owing 40 and +5 on one owing 5
  left Ready to Assign and the payment category unchanged. On a card in credit it is income:
  Lab L-97 (2026-12-14) reconciled a card 20 in credit against 25, and YNAB's +5.00 adjustment
  raised Ready to Assign by 5 this month and next; our engine's Ready to Assign over the migrated
  Lab plan, adjustment included, gave the same 25.00 and −584.00 (the reconcile action itself
  is T030's). No special case in the engine.
- **Finding YNAB's own payees** (2026-12-20): by a role on the payee (`Payee.kind`), as the
  client does by internal name, and as our categories carry theirs. Rejected: matching the
  name at each use, which a rename breaks and which a person's payee of the same name would
  fool. The migration assigns the role by YNAB's English names, the API marking none; the
  reconcile creates the reconciliation payee when the plan has none.
- **Payee name** (client code's payee label; Lab L-82 and L-83 observed it): YNAB stores the
  English name; ours too, so the migration and the Lab compare
  equal. Showing it in the plan's language is feature 003's display concern (kept ours if it
  ever differs from YNAB).

## R11. Migration and reconciliation against YNAB

- **Migration** carries, through the same Actions:
  - targets from the categories' `goal_type`, `goal_target`, `goal_cadence`,
    `goal_cadence_frequency`, `goal_day`, `goal_target_date`, `goal_needs_whole_amount`,
    `goal_creation_month` (a date), the amount from `goal_target` for every kind (for monthly savings the
    API gives the monthly amount there: hypothesis, the oracle's `goal_overall_left` settles
    it); a card's pay-off target keeps `goal_target` as given, but the engine uses the card's
    debt as its target (R3); a card target
    is recognised by its category (R2);
  - a TargetSnooze for each month whose category entry holds `goal_snoozed_at`: YNAB keeps a
    snooze on the month's category budget (client `monthlySubcategoryBudgets[].goalSnoozedAt`),
    not on the category, and the archived real plan's 13 snoozes are all in its months, none on
    its categories (read 2026-12-20). 8 of them fall before the target's current creation date,
    which a later edit reset; the migration carries them (contracts/actions.md). A category
    with no target has nothing to snooze;
  - the due date from the plan read's `goal_target_month`, which holds the whole date despite
    its name; the plan read sends no `goal_target_date`, the field the SDK documents and
    `/months/{month}` sends (live Lab read, 2026-12-20; register YR-61). The SDK's field is
    taken first, should YNAB start sending it in the plan read;
  - no target for YNAB's starter target (`goal_target` 0, no `goal_creation_month`): YNAB
    publishes none of its figures (Lab plan, 2026-12-20) and leaves it out of the month's
    total of targets (L-96). Alternative: a target with amount 0, rejected: setTarget refuses
    it, and no figure would differ;
  - a spending target with no `goal_needs_whole_amount` (5 in the active real plan, 6 in the
    archived) as "refill up to", the analysis's level-A reading (doc 03 §6, `bool(None)`);
    open conflict C-20 until the oracle's `goal_under_funded` settles it (T043);
  - a debt target on the category YNAB holds it on, with no loan link: YNAB links a loan's
    category in its client (`debtAccountId`) but its API does not publish it. The active real
    plan's debt target sits on a renamed category used only for transfers into one loan
    (counts, 2026-12-20). Alternative: infer the link from those transfers, rejected: an
    inference YNAB's data cannot confirm, and no engine figure reads the link;
  - schedules and parts from the plan read's `scheduled_transactions` and
    `scheduled_subtransactions`, with YNAB's ids, anchor and next date as given. The plan read
    carries every field `/scheduled_transactions` does but the names (SDK 5.1.0), and its
    delta request covers schedules, so that endpoint is not read (T040, 2026-12-20). A delta
    read's part replaces the stored one and the parts it leaves out stay: a schedule is
    written whole, its parts merged;
  - loan terms (already carried).
- **Idempotency** (SC-002): targets and snoozes are keyed by category (and month); schedules
  by YNAB's id. A rerun applies only differences: a target removed in YNAB is removed
  (`removeTarget`), a cleared snooze is removed, and a schedule deleted in YNAB is deleted.
- **Reconciliation** compares, from the plan read the command already makes (T041):
  - per month and category: `goal_target_date` (the plan read's `goal_target_month`) with the
    stored due date, as YNAB publishes the stored one in every month (R3);
    `goal_months_to_budget`, `goal_under_funded` (against the API's underfunded, R3),
    `goal_overall_funded`, `goal_overall_left` and `goal_percentage_complete` with
    `targetFigures`; a month before the creation month has null in YNAB and no figures in the
    engine, which agree (US1-AS9);
  - each month's `age_of_money` with `ageOfMoney`;
  - every account's `balance` and `cleared_balance`. A loan's balance from YNAB includes the
    interest and escrow estimates not yet written, as uncleared (Lab L-84), so the engine's are
    added to its balance and not to its cleared balance. The real plans hold no entry dated
    after their read, so whether YNAB counts one in `balance` is not observed;
  - every schedule and part field by field, as R16 does for transactions, and YNAB's
    `date_next` against the engine's dates walked from YNAB's anchor (`date_first`), which
    checks the frequency rules (FR-004) on every real schedule.
  - Not published by the public API (SDK 5.1.0 models checked 2026-12-12): need this month,
    expected completion, upcoming figures and averages. They are proven by acceptance tests and
    by a local-only comparison with the analysis's YNAB-derived values for its plan, whose
    output is never committed (as feature 001's T026b). T042 ran it on 2026-12-20 over the
    dataset's 362 category-months (15 targets, 11 schedules): need this month, expected
    completion, average assigned and spent, and upcoming amount, count and first date, 0
    differences. The payload writes a need of 0 where a category has no target or is before
    its creation month (198 cells), where the API writes null: the check reads it as no need.
    The payload carries no schedule anchor, so the next date stands for it; a month-end
    schedule cut short would walk on from the shorter day, which none of the 11 is.
- **Re-runs read the whole plan and the delta** (T043, 2026-12-20): both real plans, migrated
  before targets and schedules were carried, stored none, and a re-run that read only the
  delta brought none in (the archived plan: 35 targets in YNAB, 0 stored, "0 changes"). A
  re-run now maps the whole plan, with the delta's deletions added, since a whole read leaves
  deleted entities out (both real plans' reads: none). Alternatives: a version of what the
  migration carries, stored with the run and forcing the whole read when older, rejected: a
  forgotten bump brings this defect back silently, for no request saved on a household's
  occasional run; deleting what a whole read lacks, rejected: YNAB's tombstones are its
  documented signal for a deletion, and they come only with a delta.
- **Request budget**: two requests per re-run beyond feature 001's (the delta beside the whole
  read), and none for the figures. The plan read carries every per-month
  figure `/months/{month}` does: compared field by field on the Lab plan (2 months, 136
  categories, 0 differences) and on two months of the active real plan (43 targets, Age of
  Money, 0 differences), 2026-12-20. Alternative: one `/months/{month}` per month with a cache
  under `local-data/`, as first planned (12 requests for the active plan, 55 for the archived
  one), rejected: the same figures for no extra request, no cache to keep fresh, and no
  rate-limit planning.

## R12. What the Lab plan settles

Each is a recipe in `packages/ynab-lab`, run in the Lab plan only. Its verdict goes into the
register before the rule's code. Until then each is pending with the hypothesis stated, never
a finding.

| Lab  | Question                                                                                                                                           | Hypothesis (source)                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| L-80 | A yearly schedule on 29 February: which day in a common year?                                                                                      | the 28th (client clamp rule)                                                                                        |
| L-81 | Does an entered occurrence awaiting approval count in the month's figures?                                                                         | yes, as any unapproved transaction (feature 001)                                                                    |
| L-82 | A credit card reconciled with a difference: category and Ready to Assign effect                                                                    | none (support article) vs Ready to Assign (client)                                                                  |
| L-83 | Reconciling twice in a day; with uncleared transactions; the adjustment's payee name                                                               | the second run adds nothing; uncleared stay uncleared; "Reconciliation Balance Adjustment" in English (client code) |
| L-84 | A Lab loan with a known balance and rate: the month's estimated interest and escrow, and the entries "Update Balance" writes (amount, date, state) | balance before the month × rate / 12, half toward +∞; entries dated the month's first day, reconciled               |
| L-85 | Editing a target mid-period: is its creation month kept?                                                                                           | as R2 states (client code)                                                                                          |
| L-86 | Which schedule dates does the web app accept?                                                                                                      | 2000-01-01 to ten years ahead (client code)                                                                         |
| L-87 | A snoozed target: YNAB's `goal_under_funded` and the month's underfunded total                                                                     | zero target part; overspending still counts (client)                                                                |
| L-88 | A refill target on an overspent category: does the need include the overspend?                                                                     | no (level A: negative available is not carried)                                                                     |
| L-89 | A loan's rate changed mid-month: which rate does the month's interest use?                                                                         | the rate in effect on the month's first payment                                                                     |
| L-90 | Each auto-assign option, and underfunded's order and partial last entry (SC-006)                                                                   | as R7 and the Clarifications state (client code)                                                                    |

- **Verdicts** (T007, 2026-12-12): every recipe ran in the web app and was read back through
  the API; each verdict is a row L-80 to L-90 in `docs/ynab-reference.md`, with register rows
  YR-39 to YR-50 and open conflicts C-11 and C-12. Hypotheses corrected: the yearly family's
  dates (R5), the loan estimate's basis and first month, and terms keyed by month (R9), and the
  card adjustment's category (R10). Untested, with the reason: the interest estimate's rounding
  (whole amounts). A card in credit was tested later (L-97, 2026-12-14).
- **Privacy**: the recipes are committed code. They hold no real ids, names or amounts; the
  Lab plan's id comes from `local-data/.env`, and their amounts are synthetic.
- **Rate**: within 200 requests per hour; each recipe prints its count.

## R13. The breakdowns

- **Ready to Assign** (settled for the lines and their hiding: Lab plan, 2026-12-12; formulas
  from the client at `wrapper.pretty.js:154645-154744`):
  - additions: left over from last month (last month's Ready to Assign before future
    assignments) and this month's Ready to Assign inflows (`immediate_income`): everything the
    month brings to Ready to Assign, income through a card included, net of the debt it pays
    (YR-8). Lab L-101 (2026-12-14) settled C-15 here: the web app listed December's card income
    with the inflows and showed no line for debt accounts, where the hypothesis, after the
    analysis (docs/03 §4), had a separate inflow-from-debt-accounts line. YNAB's
    `additional_to_be_budgeted` exists (the client reads it from the server on credit card
    payment categories, `wrapper.pretty.js:140079`) but nothing seen fills it: not card income,
    not +10.00 to Ready to Assign on a card or a loan in debt (L-101), not the dataset's 11
    months. The line stays out until a fact fills it (C-16);
  - subtractions: last month's cash overspending, assigned this month, and assigned in future
    months, which counts as min(this month's total, the sum of later months' assigned) when
    both are positive, else zero;
  - the lines add up to Ready to Assign; a zero line is marked as not applying.
- **Available** (client `:150616-150693` for the display, `calculateBalance` at
  `:140090-140098` for the sum): cash left over (the previous month's available if positive),
  assigned this month, cash spending and credit spending, adding up to available; no line is
  hidden. Credit spending is the category's activity on credit accounts and cash spending the
  rest: the analysis dataset agrees in 351 of 351 category months for credit and 349 of 351 for
  cash, the other 2 holding no transaction to check, and Lab L-101 agrees line by line (YR-56).
  A card payment category shows funded spending and payments made in place of the two spending
  lines (L-101; the hypothesis had one activity line): payments made are minus the month's
  transfers into the card from a budget account (client `paymentsMadeThisMonth`), and funded
  spending the rest of the activity, where YNAB reads its server's `budgeted_spending`; the
  cases where the two could differ are open in C-16.
- Both are views over `monthFigures`; a property test asserts each adds up to its total.
