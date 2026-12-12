# Research: Engine Complete

Sources consulted before this plan (constitution VI), each cited where it decides:

- **support.ynab.com**: 38 articles on targets, scheduled transactions, auto-assign, Age of
  Money, loans and reconciliation; and api.ynab.com's OpenAPI v1.95.0.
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
  frequencies, and loan fields (probe of 2026-12-12).

Rows `YR-39` onward in `docs/ynab-reference.md` record each rule as it is built.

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
  - A category has at most one Target, its current definition: kind, cadence, frequency, day,
    amount, date, the whole-amount flag, and its creation month (YNAB's
    `goal_creation_month`; the API gives a month, not a date).
  - Editing a target replaces it. Its creation month changes only when YNAB's own
    would (Lab L-85).
  - A snooze is a fact per category and month, and only the current month accepts one
    (FR-010).
- **Rationale**:
  - YNAB holds one goal per category (`goal_*` fields on the category; the analysis's schema).
  - The analysis's engine reproduced 165 of 165 month cells from the current definition and
    its creation month.
  - That makes past months' figures a function of the current target and the creation-month
    gate, not of a stored history.
- **Mapping of YNAB's choices** (client code; API contract):
  - "Set aside another": the needed-for-spending kind with the whole-amount flag true.
  - "Refill up to" and "Fill up to": the same kind with the flag false.
  - "Have a balance of": the target-balance kind, dated or not.
  - Monthly savings and debt payment are their own kinds.
  - A credit card payment category's target is the needed-for-spending kind, flagged as a
    card target.
- **Alternatives considered**: a target history per month. Rejected: no source shows YNAB
  keeping one, and the oracle (R11) would expose it if it did.

## R3. Target figures: the level-A rules, ported

- **Decision**: `targetFigures(facts, category, month)` ports the level-A rules (analysis doc 03
  §6; `goals.py`; client code at `wrapper.pretty.js:140110-140200`):
  - **Period**:
    - monthly savings, debt payment and undated targets use the month itself;
    - a dated target uses its cadence block.
  - **Months left**: `C = monthsBetween(month, periodEnd) + 1`, **not clipped**. It may be zero
    or negative once the date has passed, and then the target asks for nothing.
  - **Funded**:
    - monthly savings and debt payment: assigned;
    - others: assigned, plus at the period's first month the previous month's positive
      available, and after that the previous month's funded;
    - with the whole-amount flag, previous money never counts.
  - **Need this month**: `ceilToStep(weighted / C)`, never below 0, where `weighted` is:
    - the target amount less what was funded before this month (needed for spending);
    - the target amount less the available, plus assigned (target balance by date).
  - **Underfunded**: the need less assigned, never below 0, with the overspent-negative-assign
    branch of the level-A rule.
  - **Percentage complete**:
    - funded over target (savings, debt and spending);
    - funded over left plus funded (a card);
    - available over target (balance);
    - each floored and clamped to 0..100.
  - **Expected completion**: for an undated balance target, the months at this month's assigned
    (ceiling); otherwise `C`.
  - **Creation-month gate**: before the target's creation month every figure is zero.
  - **Weekly targets**: amount × the number of the target's weekdays in the month (client code;
    support article). Four Mondays need 4 × 25; five need 5 × 25.
- **Named rounding**: `ceilToStep(numerator, denominator, step)` is integer ceiling division to
  the plan's step (1,000 milliunits in a whole-unit currency, 10 in a two-decimal one). It is
  the level-A rule's `round_money(…, CEIL, digits)`, done without a float, with property tests
  that the result is the least step multiple ≥ the exact quotient.
- **Rationale**: matches YNAB's published `goal_*` fields 165 of 165 in the analysis's dataset;
  the reconciliation repeats that check on both real plans (R11).
- **Alternatives considered**:
  - The analysis's §6.2 clipped `C`. Rejected: §14 and the 165/165 run use it unclipped, and
    the negative `goal_expected_completion` values YNAB publishes need it.

## R4. Snooze, the month's total of targets and expected income

- **Snooze**:
  - only the target's part of underfunded is zero;
  - overspending and upcoming outflows still count toward underfunded;
  - the month's total of targets still counts it;
  - not allowed on a card payment target (client code; support article).
- **Month's total of targets ("Cost to Be Me")**:
  - always the current calendar month, ignoring snooze, skipping hidden categories;
  - a monthly "refill up to" counts its full amount;
  - a weekly target counts amount × that month's target weeks;
  - any other target counts its need this month;
  - next month's total is given only when it is higher (client code).
- **Expected income**: a fact per plan, never negative. It never enters Ready to Assign
  (support article; client code).

## R5. Scheduled transactions: dates

- **Decision**: `nextDate(schedule, after)` per frequency, from YNAB's client
  (`wrapper.pretty.js:144512-144560`):
  - **Day steps**: daily 1, weekly 7, every other week 14, every 4 weeks 28.
  - **Month steps**: monthly 1, every other month 2, every 3 months 3, every 4 months 4, twice a
    year 6, yearly 12, every other year 24.
    - Each lands on the anchor day clamped to its month's end. A monthly schedule on the 31st
      returns to the 31st after a short month.
    - Analysis engine: 1,119 of 1,119 upcoming figures.
  - **Twice a month**:
    - on the anchor day and 15 days later;
    - an anchor after the 15th runs on day − 15 and on the day;
    - the later date is clamped to the month's end.
  - **Never**: a single occurrence.
  - **29 February on a yearly schedule**: Lab L-80 decides. The clamp rule above predicts the
    28th in common years.
- **Upcoming**: per month and category, the amount, count and first date of occurrences after
  today and inside the month. These are YNAB's `upcoming_transactions*` fields. Splits are
  spread by part (analysis test `test_each_split_lands_in_its_subcategory`).
- **Alternatives considered**:
  - **The analysis's day-learning for twice a month** (days read from YNAB's known instances).
    Rejected for new schedules: our schedules have no YNAB instances, and the client rule
    gives the same days. The migration keeps YNAB's next date as the schedule's anchor, so no
    day is lost.

## R6. Scheduled transactions: entering occurrences

- **Decision**:
  - `dueOccurrences(facts, today)` lists every occurrence on or before today that is not yet
    entered:
    - none in a closed account;
    - none more than 12 months overdue.
  - The caller enters each one through the Action `enterScheduledOccurrence`. The caller is
    feature 003's server job, or a device once online.
  - That one Action creates the transaction and advances the schedule (or ends a one-off).
  - The input names the occurrence date. If the schedule's next date is no longer that date,
    the Action refuses with `schedule.stale`.
  - An entered occurrence (client code; support article):
    - is uncleared, but cleared in a cash account;
    - awaits approval, but is approved in a loan account;
    - has no category if its category is hidden.
  - "Enter now" is `enterScheduledOccurrence` with today's date: approved, and the schedule
    advances.
- **Rationale**:
  - The engine stays pure: it reports what is due; an Action writes it.
  - A replay returns its first result by operation id (feature 001's R9).
  - Two devices entering the same occurrence cannot both succeed.
- **Pending (Lab L-81)**: whether an entered occurrence awaiting approval counts in the month's
  figures before approval. Feature 001 counts unapproved transactions, which is the hypothesis.
- **Alternatives considered**:
  - **A link from each transaction to its schedule and date.** Rejected:
    - YNAB's transaction carries none (API contract);
    - the schedule's next date already makes entry idempotent.
  - **Entering occurrences inside the engine.** Rejected: the engine writes nothing
    (constitution IV).

## R7. Auto-assign

- **Decision**: `autoAssignProposal(facts, month, option, scope, today)` returns the changed
  assignments.
  - `applyAutoAssign` records them as one MoneyMovementGroup whose movements carry the
    option's source.
  - **Per option** (client code at `wrapper.pretty.js:188854-188929`):
    - assigned last month, spent last month, average assigned and average spent set assigned
      to that figure (spending sign-flipped);
    - reduce overfunding removes surplus down to what keeps available plus upcoming outflows at
      zero;
    - reset available subtracts the available;
    - reset assigned sets zero;
    - underfunded adds the category's total underfunded.
  - **Total underfunded** (`:140364-140383`): the target's underfunded (zero when snoozed) plus
    what brings available after upcoming outflows back to zero.
  - **Order of underfunded**: as in the spec's Clarifications.
    - The whole month covers visible, unhidden categories and stops at Ready to Assign.
    - A selection funds in full, even past Ready to Assign.
  - **Source**: each option writes the source named for it in our enum.
    - YNAB's client stores two of them swapped: underfunded writes `auto_assign_due_date`, and
      upcoming writes `auto_assign_underfunded`.
    - We keep the honest names and record this as "kept ours" in the register; the public API
      exposes no source.
- **Alternatives considered**: one Action per option. Rejected: the options differ only in the
  proposal, and one Action with the option as input keeps one write path.

## R8. Averages

- **Decision** (analysis doc 03, averages; level A; matches the support article):
  - assigned last month and spent last month;
  - their averages over the category's months in use:
    - the window starts at the first month with any activity or assignment;
    - up to 12 months, the current one excluded;
    - empty months count in the divisor.
  - Rounded half away from zero to the plan's step.
- **Named rounding**: `roundHalfAwayToStep`, property-tested.

## R9. Loans: interest, escrow and payoff

- **Loan terms**: already facts since feature 001 (`Account.loanDetails`):
  - each a dated series keyed by ISO date;
  - observed shapes, real plan probe 2026-12-12: rates are integers, the percentage × 1000
    (a 5-digit value); minimum payments and escrow are milliunits.
  - Feature 002 adds the Action `setLoanTerms` for a change from a date on.
- **Interest and escrow**:
  - When a loan's first payment of a month is recorded, the same Action adds an interest
    transaction and, when escrow is set, an escrow transaction.
  - Interest is `balance × rate / 1,200,000`, rounded half up as YNAB's client does (`gy`:
    `Math.round`), computed exactly in `BigInt` with the rounding named.
  - None in the loan's first month or in a month without a payment (support article).
  - **Pending (Lab L-84)**: the balance it applies to (before or after the payment), its date,
    and the rounding observed.
- **Payoff**:
  - months to payoff and total interest come from a month-by-month integer simulation, as the
    client's `fy`;
  - the payment for a payoff date is the client's closed form `P·r / (1 − (1+r)^−n)`,
    evaluated as an exact rational in `BigInt` and then rounded up to the step;
  - a payment that never pays off returns "never" (the client's Infinite and Constant states).
- **Rationale**: constitution I forbids a float on money. Exact rationals give the closed form's
  true value, so our ceiling equals the client's wherever its float is not off by a rounding
  error.
- **Alternatives considered**:
  - Floats inside the exponential, then rounding. Rejected: a float touches money.
  - Searching for the least payment that pays off in time. Rejected: it can differ from the
    closed form YNAB shows by the per-period rounding.

## R10. Reconciliation

- **Decision**: `reconcileAccount(account, bankBalance, today)` is one Action.
  - When the cleared balance differs, it first records an adjustment for the difference:
    - payee "Reconciliation Balance Adjustment";
    - dated today;
    - categorised to Ready to Assign on a budget account; no category on a tracking account;
    - reconciled itself.
  - Then every cleared transaction becomes reconciled.
  - On a loan, `updateLoanBalance` measures the working balance and reconciles uncleared
    transactions too (client code; support article).
  - A reconciled transaction cannot be set back to cleared or uncleared through these Actions;
    feature 001's edit rules decide the rest.
- **Pending (Lab L-82)**: a credit card's adjustment.
  - The support article says the plan is unaffected; the client categorises it to Ready to
    Assign.
- **Pending (Lab L-83)**: reconciling twice in a day, and with uncleared transactions present.
- **Payee**: "Reconciliation Balance Adjustment" is a functional label, not branding. It is
  stored as a payee name in the plan's language, from the message catalogues in feature 003.

## R11. Migration and reconciliation against YNAB

- **Decision**: the migration carries:
  - targets, from the categories' `goal_*` fields, with `goal_creation_month` and
    `goal_snoozed_at`;
  - schedules and their parts, from `/scheduled_transactions`;
  - loan terms (already carried).
    The reconciliation adds:
  - per month and category, from `/months/{month}`: `goal_months_to_budget`,
    `goal_under_funded`, `goal_overall_funded`, `goal_overall_left` and
    `goal_percentage_complete`;
  - the public API publishes neither the need this month nor expected completion. Those are
    checked against the level-A rules' acceptance examples and the Lab, not the oracle;
  - the API notes that `goal_under_funded` differs from the apps' Underfunded for a
    needed-for-spending target in a future month (the apps ignore earlier funding). The
    engine gives the API's figure and the apps' figure separately, and both are tested;
  - each schedule's `date_next`;
  - each month's `age_of_money`.
- **Rate limit**:
  - one `/months/{month}` call per month of a plan;
  - the responses are cached in `local-data/` by server knowledge, so a rerun with no change
    costs one request;
  - each plan runs in its own hour.
  - The archived plan's and the active plan's month counts both fit under 200 with the
    existing reads; the count is printed before any call.
- **Idempotency**: re-running changes nothing. Targets, snoozes and schedules use YNAB's ids,
  as categories and accounts do in feature 001.

## R12. What the Lab plan settles before the rule's code

Each is a recipe in `packages/ynab-lab`, run in the Lab plan only. Its verdict goes into the
register before the rule is built. Until then each is pending, with the hypothesis stated
here, not a finding.

| Lab  | Question                                                                       | Hypothesis (source)                                  |
| ---- | ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| L-80 | A yearly schedule on 29 February: which day in a common year?                  | the 28th (client clamp rule)                         |
| L-81 | Does an entered occurrence awaiting approval count in the month's figures?     | yes, as any unapproved transaction (feature 001)     |
| L-82 | A credit card reconciled with a difference: which category, and RTA effect?    | Ready to Assign (client code) vs none (support)      |
| L-83 | Reconciling twice in a day; reconciling with uncleared transactions            | second run adds nothing; uncleared stay uncleared    |
| L-84 | Loan interest: balance used, date, rounding; escrow beside it                  | before-payment balance, payment date, half up        |
| L-85 | Editing a target mid-period: does its creation month change?                   | it changes when the kind or amount changes (open)    |
| L-86 | Which schedule dates does the web app accept (past, ten years ahead)?          | 2000-01-01 to ten years ahead (client code)          |
| L-87 | A snoozed target: YNAB's `goal_under_funded` and the month's underfunded total | zero target part; overspending still counts (client) |

- **Rate**: the recipes use the public API and the web app within the 200 requests per hour.

## R13. Scope of the breakdowns

- **Ready to Assign breakdown** (client code; Lab observation 2026-12-12):
  - what adds: left over from last month, this month's Ready to Assign inflows, inflow from
    debt accounts;
  - what subtracts: last month's cash overspending, assigned this month, assigned in future
    months (only while both are positive);
  - the lines add up to Ready to Assign, and a zero line is hidden.
- **Available breakdown**:
  - cash left over (the previous month's positive available), assigned this month, cash
    spending and credit spending; they add up to available;
  - a card payment category shows activity in place of the two spending lines;
  - no line is hidden.
- Both are views over `monthFigures`: they add no rule of their own, and a property test
  asserts each adds up to its total.
