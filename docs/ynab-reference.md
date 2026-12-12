# YNAB reference register

This file tracks, rule by rule, what we know about how real YNAB behaves and how sure we are.
Every feature reads it before writing a rule that mirrors YNAB, and adds to it. Constitution
principle VI sets the order of evidence; this file records how each rule stands against it.

## Sources

1. **YNAB's own figures for our plans.** Exports and snapshots (`local-data/`), and the
   YNAB-computed values in the independent analysis's dataset. They outrank everything else.
2. **support.ynab.com**: what a rule is, as YNAB documents it.
3. **The independent analysis** `~/Development/ynab_info`: the owner's reverse engineering of
   app.ynab.com (client `26.185.4-hotfix`, API `2026-01-01`, December 2026). It holds:
   - a rules register graded by evidence: A measured against server values, B read in client
     code, C semantic only, D proven absent;
   - a Python engine claiming 12,152/12,152 parity on one plan.

   Its level-A rules are the primary hypothesis where support.ynab.com is silent or vaguer.
   They are never absolute truth: its engine takes YNAB's own cash/credit amounts as input
   for whole transactions, and covers only the cases its one plan contains.

Its `evidence/data/` and `evidence/har/` hold real personal data. They are read locally, and
nothing from them (names, amounts, ids) is copied into this repository. That folder's
`.gitignore` excludes them, but `~/Development/ynab_info` is not a git repository yet
(checked 2026-12-12).

## Register

Status values:

- **agree**: we and the analysis match;
- **adopted**: we took the analysis's rule;
- **open C-n**: a conflict the oracle must settle;
- **kept ours**: a deliberate difference, with its reason;
- **deferred**: belongs to a later feature.

| Id | Rule | Analysis (level, where) | Ours | Status | Feature |
|---|---|---|---|---|---|
| YR-1 | Rollover: `available = max(prev,0) + assigned + activity` | A 373/373, docs/03 §2 | research 001 H1 | agree | 001 |
| YR-2 | Cash spending covered before credit; `unbudgetedCash = min(carry+assigned+cash, 0)` | A 373/373, docs/03 §3 | H2 | agree; refund case **open C-1** | 001 |
| YR-3 | Funded credit spending moves to the card's payment category | A 373/373, docs/03 §5.2 | H3 | agree for net spending; net refund **open C-4** | 001 |
| YR-4 | Several cards in one category-month: shared in proportion to each card's credit spending | code, docs/03 §5.2 (float share in `engine.py:185-199`); its dataset holds one such case | H3b via `allocate` | adopted; rounding unverified | 001 |
| YR-5 | Payment-category activity = funded − payments | A 373/373 | H4 | agree | 001 |
| YR-6 | `overSpent` excludes payment categories | A 11/11, docs/03 §3 | H4 | **open C-2**; primary hypothesis: the analysis | 001 |
| YR-7 | Ready to Assign: `availableToBudget(m) = prev + overSpent(m−1) + income(m) − assigned(m)`, where income includes inflow from debt accounts (`additional_to_be_budgeted`); shown = `availableToBudget − fundedInFuture` | A 11/11, docs/03 §4 | H5 | adopted | 001 |
| YR-8 | Inflow to Ready to Assign on a debt account (`additional_to_be_budgeted`) | A, docs/03 §4 | H5 | adopted | 001 |
| YR-9 | Income from split parts and negative amounts categorised to Ready to Assign | not counted (`aggregate.py:101`) | counted, signed | **open C-3** | 001 |
| YR-10 | Transfers touch no category | A for budget↔budget only; its code skips **every** transfer and mishandles split parts that are transfers, and its dataset holds no categorised transfer to a tracking or loan account | FR-015 | agree for budget↔budget; categorised off-budget transfers and transfer split parts are ours, checked by Lab L-9 | 001 |
| YR-11 | Splits counted by part; uncategorised by amount | A, docs/03 §5.1 | FR-016, H6 | agree for split parts; for whole transactions the analysis uses YNAB's cash/credit amounts, so our account-type rule (FR-006) is **unverified by it** | 001 |
| YR-12 | Account balances: cleared includes reconciled; rolling balance cumulative | A 304/304, docs/03 §11bis | FR-012 | agree | 001 |
| YR-13 | Ready to Assign shown in its 5-line breakdown | A, docs/03 §4 | not modelled | deferred to the screens feature | — |
| YR-14 | Every assignment change recorded as a money movement with a `source` (16 values) | A, docs/03 §7 and §10 | data-model 001 MoneyMovement.source | adopted | 001 |
| YR-15 | Deletion by tombstone (`is_tombstone`) | docs/03 §0, docs/07 §1.4 | row removed; Operation log keeps prior state | kept ours: our sync propagates deletes, and the log is the audit trail | 001 |
| YR-16 | Derived figures persisted by the server | docs/09 | never stored (constitution II) | kept ours; the analysis itself recommends it (docs/07 §3.1) | 001 |
| YR-17 | Plan vs plan version (`budget_id` + `budget_version_id`) for fresh start and duplicates | docs/07 §1.2 | not modelled | deferred to a fresh-start feature | — |
| YR-18 | Schema versioning for old clients (`schema_version` + knowledge) | docs/04, docs/07 §2.3 | not modelled | deferred to sync (002), decided there from day one | 002 |
| YR-19 | Targets: 5 types, 11 cadences, `goal_*` formulas | A 165/165 each, docs/03 §6 | — | deferred to targets | — |
| YR-20 | Auto-assign: 13 algorithms | A by `source`, docs/03 §7 | — | deferred to targets | — |
| YR-21 | Averages (window from first use, half-away-from-zero rounding) | A 351/351, docs/03 §8 | — | deferred to reports | — |
| YR-22 | Age of Money (FIFO, > 10 outflows, transfers included) | A 11/11, docs/03 §9 | — | deferred to reports | — |
| YR-23 | Scheduled transactions, `upcoming_transactions` | A 1,119/1,119, docs/03 §11 | — | deferred to scheduled transactions | — |
| YR-24 | Debt amortisation (payoff simulator) | B, docs/03 §11ter | out of scope in 001 (FR-005) | deferred | — |
| YR-25 | Days of Buffering | D: absent from the client | — | not built | — |
| YR-26 | A money movement can cross months (from/to month) | internal sync table, docs/02 §7 and docs/05 §4.2 | public API v1.95.0 exposes one `month`; our MoneyMovement has one month | follow the public API for migration; cross-month moves revisited when moving from future months is built | 001 |
| YR-27 | Per category-month `overspending_handling` (`AffectsBuffer` or not) | docs/02 §4; only `AffectsBuffer` observed | not exposed by the public API; not modelled | assume it always affects Ready to Assign; reopen if a plan's figures contradict it | 001 |
| YR-28 | Flag names are a plan setting (`flag_settings`), one per colour | docs/02 §5 | public API puts `flag_name` on each transaction | adopted as a plan setting (Plan.flagNames), rebuilt from transactions on migration; conflicting names refuse the run | 001 |
| YR-29 | Money movement `source` (16 values) | docs/02 §7 | not in the public API v1.95.0 | ours carry their source; migrated movements take `migration` | 001 |

## Open conflicts

Each conflict lists the primary hypothesis our tests use, and what settles it. Once settled,
the row's status changes and the evidence (export, month, category, or a synthetic
reproduction; never real names or amounts) is written here.

Checked 2026-12-12 with a counts-only query over the analysis's dataset (11 months, 2 cards,
no off-budget accounts): it holds **0** cases of C-1 to C-5, 0 categorised transfers to
off-budget accounts, 0 transfer split parts, 0 amounts categorised directly to a payment
category, and 1 category-month spent on two cards. Its level-A rules therefore do not cover
these cases, and the lab settles them.

| Id | Question | Primary hypothesis | Settled by |
|---|---|---|---|
| C-1 | Same-month card refund in a cash-overspent category: is cash overspending 30 or 50? | **settled 2026-12-12: 30** (Lab L-1; ours right, the analysis's client formula wrong here) | Lab L-1 |
| C-2 | Does a negative payment-category available lower next month's Ready to Assign? | **settled 2026-12-12 for an overpayment: no** (Lab L-2; the analysis right). A negative caused by a refund plus unfunded spending on the same card did coincide with a 20 drop (C-9) | Lab L-2 |
| C-3 | Do split parts and negative amounts categorised to Ready to Assign count as income? | yes, signed | Lab L-3 |
| C-4 | Does a net refund on a card lower that card's payment category by the refund? | **partly settled 2026-12-12**: in a category with money (Groceries, 50 assigned: −30 then +40 on one card), the payment category ends 10 lower than funding minus payments, so the refund **does** move money back (ours right, the analysis's `engine.py:186` wrong). In a cash-overspent category (Lab L-1) the refund covers the overspending and the payment category is unchanged | Lab L-4, L-1 |
| C-9 | A refund in a cash-overspent category plus unfunded (uncategorised) spending on the **same card**: why does the payment category go to −20, and next month's Ready to Assign drop 20? | open; observed: refund +20 in Dining (−50 cash) and −30 uncategorised on Card A gave Card A payment −20 and Ready to Assign −20; with the −30 moved to another card, Card A returned to 0 | scripted lab (T045b) with isolated scenarios |
| C-5 | Is uncategorised spending on a card cash or credit overspending? | **settled 2026-12-12: credit**: Ready to Assign and the payment category unchanged (Lab L-5 on a card with nothing else; the analysis right) | Lab L-5 |
| C-6 | Two cards in one category-month, one spending and one refunding, with a binding cap: how is funding shared? | per-card spending shared by `allocate`, refunds separately (ours) vs signed share of the net (ynab_info) | Lab L-6 |
| C-7 | Cash advance (card → budget account) and balance transfer (card → card): effect on payment categories? | none on the sending card's payment category | Lab L-7 |
| C-8 | Which category does YNAB give a card's starting debt, and does it fund the payment category? | **settled 2026-12-12: no category ("Category not needed"), payee "Starting Balance", cleared; payment category starts at 0** (Lab L-8; ours right) | Lab L-8 |

## Architecture

How real YNAB is built (from `~/Development/ynab_info` docs/01, 04 and 09, measured December
2026) and how this app compares. Rows `YA-n`; the same order-of-evidence caution applies.

| Id | Real YNAB | This app | Status |
|---|---|---|---|
| YA-1 | Rails monolith on Heroku (multi-AZ us-east-1) behind Cloudflare; Ember front end mid-migration to Rolldown/Vite (two builds side by side, an 8.27 MB bundle) | TypeScript end to end: one language for server, device and engine | kept ours: the stack is not copied, only the behaviour |
| YA-2 | Client uploads only raw entities (19 types); the server computes and **persists** every derived figure; the client holds a local mirror of the formulas for instant UI | Clients send Actions (facts only); the server re-validates; derived figures are computed on demand on device and server and **never stored** | agree on facts-only and server authority; kept ours on persistence (constitution II; their docs/07 §3.1 recommends the same) |
| YA-3 | Two engine implementations (server and client JS) that must stay in exact parity | One pure TypeScript engine shared by device and server | kept ours: removes the parity burden by construction |
| YA-4 | One RPC endpoint (`POST /api/v1/catalog`, `operation_name` + `request_data`) | One Action envelope (`action` + `input`, contracts/actions.md) | agree (same command-bus shape) |
| YA-5 | Idempotency via `X-YNAB-Client-Request-Id` + device knowledge | `operationId` chosen by the issuer (FR-020) | agree |
| YA-6 | Sync by monotonic per-row knowledge counters, no clocks; bootstrap (3 recent months) → backfill (history) → typed delta; per-device cursor kept by the server; last write wins per entity; tombstones | PowerSync: Postgres replication to a per-device SQLite, checkpointed by a monotonic operation id, with an upload queue applied through server-side Actions; deletes propagated natively | agree on principle (monotonic counters, per-entity LWW, small independent entities); kept ours on mechanism (an established engine instead of a custom protocol); details decided in 002 |
| YA-7 | Web keeps the plan **only in memory**: every page load re-downloads it (577 KB for 148 transactions); offline only in the mobile apps | Persistent SQLite on every device (OPFS on web) with incremental sync; offline on web and phone | kept ours: better than the original (their docs/07 §3.2 recommends it) |
| YA-8 | `schema_version` + `schema_version_of_knowledge`: old clients receive a compatible projection; schema changes only add optional fields | not yet designed | deferred to 002 (YR-18), decided from day one |
| YA-9 | Session: opaque rotating `X-Session-Token` + Rails cookie; date-versioned API (`X-YNAB-Api-Version: 2026-01-01`); device id and OS headers; support impersonation module | Passkeys + Google sign-in (brainstorm, 2026-12-12) | deferred to 002; date-based API versioning to be considered for 003 |
| YA-10 | Third parties: Braze, Kustomer, Amplitude (+ Experiment), Datadog RUM, OneTrust, Castle, Plaid/MX/Finicity, Recurly | none decided; no bank aggregators (out of scope), no billing | observability (errors, real-user monitoring, logs) deferred to 002, the first deployed feature |
| YA-11 | Feature flags from the backend plus Amplitude experiments | none | not needed for a household app; revisit only if a need appears |
| YA-12 | PWA manifest, service worker, push notifications; deep links by `budgetVersionId` | installable PWA (brainstorm) | agree; push and deep links decided in 002 |
| YA-13 | Plan (`budget_id`) separate from the synced copy (`budget_version_id`) | one Plan entity | deferred (YR-17) |
| YA-14 | Family (`fe_family`, members, permissions) separate from plans | owner + members per plan (data-model 001) | kept ours for a household: per-plan sharing is what the owner asked for |

## Lab scenarios

Run in the household's YNAB plan "Lab" (research 001 R13). Accounts: `Lab Checking`
(checking, starting balance 1,000), `Lab Card A` and `Lab Card B` (credit cards, 0) and
`Lab Tracking` (tracking asset, 0). Each scenario uses its own fresh categories, so the
scenarios do not interfere, and Ready to Assign is read as a delta. The verdict records the
date and YNAB's figures for this month and the next.

| Id | Recipe (this month unless stated) | Read | Verdict |
|---|---|---|---|
| L-1 | Category X, 0 assigned: −50 from checking, +20 refund on Card A | X available, X overspending kind, next month's Ready to Assign delta | **2026-12-12**: Dining −30, next month Ready to Assign −30; Card A payment 0 |
| L-2 | Category Y 100 assigned, −100 on Card A (payment category 100); pay 150 from checking to Card A | Card A payment category available; next month's Ready to Assign delta | **2026-12-12** (on Card B): payment category −60 (100 funded − 150 paid − 10 from L-4's net refund); next month Ready to Assign unchanged by it |
| L-3 | Inflow 100 split 60 Ready to Assign / 40 category Z; then −10 categorised to Ready to Assign from checking | Ready to Assign delta | pending |
| L-4 | Category W 50 assigned, −30 on Card B; next, +40 refund on Card B in W | Card B payment category activity | **2026-12-12** (on Card B, Groceries): Groceries activity +10, available 60; refund moves 10 back from the payment category (seen in the L-2 reading) |
| L-5 | Uncategorised −30 on Card A | Uncategorized available; next month's Ready to Assign delta; Card A payment category | **2026-12-12** (alone on Card C): Uncategorized −30; payment category 0; next month Ready to Assign unchanged. On Card A with L-1's refund it produced C-9 |
| L-6 | Category V 50 assigned: −80 on Card A, +20 refund on Card B | each card's payment category activity | pending |
| L-7 | Transfer 100 from Card A to checking (cash advance); transfer 50 from Card A to Card B | both payment categories; Ready to Assign | pending |
| L-8 | Create `Lab Card C` with a 200 starting debt | its starting transaction's category; Card C payment category | **2026-12-12**: starting debt 200 on Card C: payee Starting Balance, no category, cleared; payment category 0 (underfunded by 200) |
| L-9 | Transfer 30 checking → Lab Tracking categorised to U; a split of −40 on checking with a 15 part transferred to Card A | U activity; Card A payment category; Uncategorized | pending |
| L-10 | A −25 unapproved transaction in category T | T activity | pending |
| L-11 | How the API links each payment category to its card | category list vs accounts | **2026-12-12**: payment categories sit in the "Credit Card Payments" group and carry the card's name; the connector marks them `credit_card_payment`. The public API has no explicit account link: match by group and name, and treat a rename as a migration check |

### Lab notes (2026-12-12)

- Scenarios run in one plan interact: two observations (C-9, and the 10 from L-4 surfacing
  in L-2's reading) came from transactions of earlier scenarios on the same card. Every
  scenario in the scripted lab (T045b) must run alone: clean the plan (delete the previous
  scenario's transactions and reset assignments) before each one.
- Each verdict reads YNAB twice, a few seconds apart, and keeps the reading only if both
  agree.
- Still pending: L-3, L-6, L-7, L-9, L-10 and C-9, for the scripted lab.
