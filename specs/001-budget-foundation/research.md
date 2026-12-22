# Research: Budget Foundation

Decisions for feature 001, each with what it rests on and what lost. Versions and facts were
checked on 2026-12-12 with `pnpm view`, `node -e`, the YNAB API docs (api.ynab.com) and YNAB
support articles. The approach and its alternatives come from the brainstorm of the same day.

## R1. Architecture: local-first, typed ontology, one pure engine

- **Decision**: Postgres is the source of truth. Each device will hold an SQLite replica via
  PowerSync (feature 002). Writes are typed Actions, re-validated on the server. One
  TypeScript ontology declares every Object Type, Link, Action and Function. One pure engine
  derives every figure.
- **Rationale**: offline writes on web and phone with no data loss (constitution V). One
  write path (III). Derived figures cannot go stale (II).
- **Deliberate difference from YNAB**: real YNAB works offline only in its mobile apps, for
  plans already downloaded to the device. A device left offline too long has its local data
  cleared and replaced by the server's copy, so its unsynced changes are lost
  ([Troubleshooting Bugs or Issues](https://support.ynab.com/en_us/troubleshooting-bugs-or-issues-in-ynab-an-overview-ByiMG2fAc),
  [Navigating Multiple Plans](https://support.ynab.com/en_us/navigating-multiple-plans-r1qeOvbC5)).
  This app also works offline on the web, and it never discards a local write: the server
  re-validates it, and conflicts are resolved by rule with an audit record. The owner
  confirmed this on 2026-12-12 ("never lose information"). Budgeting rules follow YNAB
  exactly; only offline behaviour deliberately goes beyond it.
- **Alternatives considered**:
  - _Event sourcing with LiveStore_: it fits a ledger, but it is at 0.5 (`docs.livestore.dev`
    changelog, pre-1.0). The API would need its own server-side materialisation, and changing
    an event's format later is costly. Rejected.
  - _Online-only (Zero 1.0, or a server plus a query cache)_: Zero "does not support offline
    writes" (zero.rocicorp.dev/docs/connection, Zero 1.0 June 2026). That breaks the offline
    requirement. Rejected.
  - _A generic rules engine (Drools or json-rules-engine style)_: those exist for rules users
    edit at runtime. YNAB's rules are fixed, so it would trade type-checked code for
    configuration the compiler cannot verify. Rejected.

## R2. Money representation

- **Decision**: amounts are int64 milliunits (1 unit = 1000), YNAB's own API format
  (api.ynab.com, "Data Formats → Numbers"). Postgres uses `BIGINT`, and SQLite will use
  `INTEGER` (64-bit). In TypeScript the type is `Money`, a **branded `number`** that is
  checked to be a safe integer at every entry point and after every operation. Every division
  goes through `allocate(total, weights)`, which uses largest-remainder allocation so the
  parts add up to the total exactly.
- **Rationale**: `Number.MAX_SAFE_INTEGER` is about 9.007×10¹⁵ milliunits, which is about
  9 trillion COP. The reference plans stay more than three orders of magnitude below it. Measured
  on 2026-12-12 from both `Register.csv` exports:
  - largest single transaction: 1.14×10¹¹ milliunits;
  - sum of every inflow and outflow ever recorded: 1.85×10¹² milliunits. A `number` keeps
    arithmetic native, serialises as plain JSON, and matches what the SQLite and Postgres
    drivers can return in number mode. Overflow is never silent, because the guard throws.
- **Overflow**: an Action amount outside ±(2^53−1) is refused with `amount.unsafe`. A
  derived sum leaving that range throws `MoneyOverflow`, naming the account or category; no
  wrapped value is ever returned.
- **Alternatives considered**:
  - _`bigint`_: exact without limit, but it is not valid JSON, it is slower, and every driver
    and serialiser boundary would need custom handling. Not needed below 9×10¹⁵. Rejected.
    Trigger to revisit: any plan approaching 10¹⁵ milliunits.
  - _DECIMAL/NUMERIC_: exact in Postgres, but it becomes a float or a string in SQLite and
    JavaScript. Rejected.
  - _Integer cents_: cannot hold 3-decimal currencies, and differs from YNAB's API. Rejected.
- **Open for feature 002**: confirm that PowerSync's web SQLite driver returns `INTEGER`
  columns as JavaScript numbers (not strings or bigints) for values up to 2⁵³. The guard
  catches it if not.

## R3. Dates and months

- **Decision**: domain dates are branded ISO strings: `IsoDate` (`YYYY-MM-DD`) and
  `YearMonth` (`YYYY-MM`). Small pure helpers handle comparison (lexicographic), month
  arithmetic and month-of-date. "Today" is computed at the boundary, using
  `Temporal.Now.plainDateISO(plan.timeZone)` (Node 26 ships Temporal; checked with
  `node -e`), and passed into the engine as an input.
- **Rationale**: the engine stays pure (constitution IV). Strings are portable to every
  runtime and driver. YNAB's API dates are already `YYYY-MM-DD`.
- **Alternatives considered**: _Temporal types inside the engine_: that ties the engine to
  runtimes with Temporal and to a polyfill on devices that lack it. Rejected. _`Date`_:
  time-zone traps. Rejected.

## R4. Language and toolchain

- **Decision**:
  - Node 26 via the project's `mise.toml` and pnpm workspaces.
  - TypeScript **6.0.3** in strict mode, with `noUncheckedIndexedAccess` and
    `exactOptionalPropertyTypes`.
  - Vitest 5.1, fast-check 4.11, ESLint 10 with typescript-eslint 8.75 (type-aware), and
    Prettier 3.10.
- **Rationale**: typescript-eslint 8.75 declares `typescript >=4.8.4 <6.1.0`
  (`pnpm view typescript-eslint@8.75.0 peerDependencies`). TypeScript 7.0.2 (the native
  compiler) is `latest`, but type-aware linting supports 7 only through 7.1 dev builds. Type
  checking with TS 7 and linting against TS 6 would mean two compilers that can disagree, so
  one version, 6.0.3, serves both.
- **Alternatives considered**: _TS 7.0.2 with type-aware linting off_: that loses the
  `no-floating-promises` and unsafe-any rules. Rejected. Trigger to move to 7: a stable
  typescript-eslint whose peer range includes a stable 7.x.
- **Check command**: `pnpm check` runs format check, lint, type check and all tests. It is
  the one command CI runs.

## R5. Ontology and its derivations

- **Decision**:
  - Each Object Type is declared once with field builders (`f.id()`, `f.money()`,
    `f.date()`, `f.ref('Account')`, `f.enum(...)`, …). Every builder carries both its runtime
    validator (Zod 4.6) and its storage column spec.
  - `packages/store` derives its Drizzle ORM (0.45.4) tables from those declarations at
    module load, with no generated source files. drizzle-kit (0.31.11) diffs them into
    committed SQL migrations.
  - Actions are declared with a Zod input schema, pure preconditions and a pure `apply` that
    returns fact changes.
  - The derivations for sync rules (PowerSync) and OpenAPI arrive with features 002 and 003,
    which are their first callers.
- **Rationale**: one declaration (constitution III), and no generator to maintain until a
  second target exists.
- **Alternatives considered**:
  - _Drizzle schema as the source of truth, with Zod via drizzle-zod_: it would make the
    storage layer the ontology, and the device schema (SQLite) would then derive from
    Postgres types. Rejected.
  - _A code generator emitting files_: a step that can be forgotten, and generated code to
    review. Rejected until a target needs it.
  - _Kysely_: no schema-to-migration diffing, so the schema would be written twice. Rejected.
  - _Drizzle 1.0 beta_: not stable on 2026-12-12 (only `beta` tags). Rejected for now.

## R6. Test database

- **Decision**: PGlite 0.6.3 (Postgres compiled to WASM, running in-process) for store
  tests and local runs. The managed production Postgres is chosen in feature 002, the first
  feature that deploys.
- **Rationale**: real Postgres semantics (transactions, constraints, `BIGINT`) with no
  daemon. Docker is not installed on this machine (`command -v docker` is empty).
- **Alternatives considered**: _Testcontainers_: needs Docker. _SQLite for tests_: different
  semantics from production. Both rejected.

## R7. Migration source and oracles

- **Decision**:
  - The migration reads the **YNAB API** through the official `ynab` SDK (5.1.0), using
    `GET /plans/{plan_id}` (the whole plan in one request) and delta requests with
    `last_knowledge_of_server` on later runs.
  - Found in the first real run (2026-12-12): `GET /plans/{plan_id}` sends subtransactions
    without `transfer_transaction_id`, and the other side of a split's transfer part carries
    no link back (11 of 12 real ones have only the split account's transfer payee, no
    transfer fields). `GET /plans/{plan_id}/transactions` sends the part's link. Each plan
    read therefore also reads that list at the same `last_knowledge_of_server`, copies each
    part's link, and is refused when the two answers carry different server knowledge (YNAB
    changed in between) or a live transfer part stays unlinked. Alternatives: pairing by
    account, amount and date, which matched all 11 here but is a guess the next plan can
    break; reading only the list endpoint, which carries no categories, accounts or payees.
  - Months come from `GET /plans/{plan_id}/months` (budgeted, activity, balance and
    `to_be_budgeted`). Money moves come from `GET /plans/{plan_id}/money_movements` (added in
    v1.78).
  - Migrated entities **keep YNAB's UUIDs** as their ids, so re-runs match by identity.
    Entities created in this app get UUIDv7 ids.
  - Exception, found in the first real run (2026-12-12): YNAB ids a transaction entered from a
    scheduled one `<scheduled transaction id>_<date>`, which is not a UUID (196 of 1,626 in
    the real plan). Such a transaction gets a UUIDv8 derived from YNAB's id (the mapper's
    `derivedId`, already used for assignment history), applied once to the read, so re-runs,
    transfer pairs and split parts name it alike. Alternatives: widening the ontology's id
    to any string, which drops the check on every id this app issues; accepting YNAB's
    `uuid_date` form in the ontology, which leaks one source's format into every entity;
    a separate YNAB-id column, which no reader needs while the derived id is stable.
  - The token is read from `YNAB_ACCESS_TOKEN` in `local-data/.env` (gitignored).
- **Oracles**:
  - (a) `Plan.csv` and `Register.csv` from both exports, kept in `local-data/exports/`.
  - (b) The API's per-month `to_be_budgeted` for Ready to Assign, which the CSV does not
    carry.
- **Rationale**: the CSV lacks account types, transfer pairing, approval, loan details and
  money moves (inspected 2026-12-12). The API carries all of them. The API limit is 200
  requests per hour (api.ynab.com, "Rate Limiting"), and a full migration needs fewer than 10.
- **Alternatives considered**: _CSV only_: it cannot tell a credit card from checking, or
  pair transfers. Rejected, and kept as the oracle instead.
- **API facts checked 2026-12-12** (api.ynab.com, whose changelog runs to v1.93 of
  2026-12-02):
  - delta requests return only the entities changed since `last_knowledge_of_server`;
  - money movements have their own endpoints since v1.78.

  **Checked 2026-12-12** in the Lab plan: a delta read after a transfer pair was created and
  deleted returned both transactions with `deleted: true`; the month's `to_be_budgeted`
  (1,050) equalled the Ready to Assign the web app showed ($1,050.00). The real plans'
  months.json Ready to Assign also reconcile with the engine, 0 differences (T046).

- **Token handling**: the migration only issues GET requests. The token is a personal access
  token, which has full access, since YNAB offers no read-only scope (not verified; treated
  as full access either way). It is read from `local-data/.env` and never printed, logged or
  passed as an argument.
- **Snapshot for judging**: right after exporting from YNAB, `pnpm ynab-snapshot` saves the
  months response (`months.json`) and the `server_knowledge` next to the export. A
  reconciliation is judged only if a delta from that knowledge is empty, which means YNAB
  recorded no change since the export (SC-001 to SC-003). It also saves the plan's
  `currency_format` as `currency-format.json` for parsing the CSV amounts.
- **Checked 2026-12-12 against the public OpenAPI spec v1.95.0**
  (`https://api.ynab.com/papi/open_api_spec.yaml`):
  - Money movements carry `month` (one month), `note`, `money_movement_group_id` and
    `performed_by_user_id`, but **no `source`**. Migrated movements take `migration`.
  - Transactions carry `flag_color`, `flag_name` and `debt_transaction_type`.
  - Accounts carry `last_reconciled_at`.
  - Months carry `note`.
  - Payees carry `hidden`.
  - Plans carry `currency_format` and `date_format`.
  - `overspending_handling` is not exposed.
- **Flag names**: the migration rebuilds the plan's `flagNames` from the transactions'
  (colour, name) pairs. Two different names for one colour refuse the run (exit 1), because
  that would contradict the plan-setting model (YR-28).
- **Reference plans** (`list_plans`, 2026-12-12):
  - the shared plan. The 2026-12-12 export came from it, but the plan keeps
    changing, so judging it needs a fresh export and snapshot.
  - the archived shared plan. The 2026-02-09 export came from
    this plan, but the plan was modified afterwards (last modified 2026-11-11), so judging it
    needs a fresh export and snapshot.

## R8. Engine algorithm (hypotheses verified by the oracles)

**Order of evidence**: constitution VI (v1.1.0) ranks the sources: YNAB's own figures
first, then support.ynab.com, then the independent analysis `~/Development/ynab_info` as the
primary hypothesis where the article is silent or vaguer. No source is absolute truth. The
project-wide register of agreements and open conflicts with that analysis is
[docs/ynab-reference.md](../../docs/ynab-reference.md) (rows `YR-n`, conflicts `C-n`).

Each rule below is written as a test from its YNAB article first or, where none exists, from its docs/ynab-reference.md row and primary hypothesis, then checked against both
oracles. Where a hypothesis fails the oracle, the oracle wins: the hypothesis is corrected
here before the code changes, and the correction records the export, month and category
that decided it (SC-005).

**Lab verdicts, 2026-12-12** (docs/ynab-reference.md, Lab L-1 to L-13; each isolated,
read twice): C-1, C-2, C-3, C-4 (same month), C-5 and C-8 are settled. Unapproved
transactions count; a categorised transfer to a tracking account counts under its category;
money moving out of a card into a budget account arrives in Ready to Assign. The cards'
cash/credit split (**C-10**) was settled by L-14 to L-29 as register YR-35, below as H2/H3.

**Range.** The figures start at the earliest of three months: the plan's first month
(YNAB's `first_month` for migrated plans, the creation month otherwise), the month of the
first transaction, and the month of the first assignment. They end at the month after the
later of today's month and the plan's last month: the furthest month anyone has assigned in,
kept once that assignment is cleared (YNAB's `last_month`; register YR-36, Lab L-46 to L-48,
2026-12-12). Assigning in a month opens the next one, so any future month can be assigned in.
A plan with no transactions or
assignments gives that range with every figure 0.

**Terms**, for category c and month m (every sum is over amounts dated within m, split
parts included):

- `carry(c,m) = max(0, available(c,m-1))`, which is 0 in the first month;
- `cashActivity(c,m)`: the sum of c's amounts on budget accounts other than credit card and
  line of credit;
- `netCredit(c,m,k)`: the sum of c's amounts on card k (a credit card or line of credit
  account), refunds included;
- `activity(c,m)`: cashActivity plus the netCredit over every card.

The rules:

- **H1. Rollover** (standard and credit card payment categories):
  `available(c,m) = carry(c,m) + assigned(c,m) + activity(c,m)`. Both kinds of overspending
  reset to 0 at rollover
  ([Handling Overspending](https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi),
  [When the Month Rolls Over](https://support.ynab.com/en_us/when-the-month-rolls-over-a-guide-rkyyd6qC9)).
  The Ready to Assign inflow category has no available amount, because its amounts feed H5.
- **H2/H3. Cards: funding, payment category and overspending kind** (register YR-35, settled
  by the lab 2026-12-12, L-1 to L-29; it replaces the earlier H2 "cash first" and H3 "credit
  card funding" hypotheses, which held only for cards that stay in debt). The articles say
  funded card spending moves to the payment category and credit overspending does not lower
  Ready to Assign
  ([Handling Credit Cards](https://support.ynab.com/en_us/handling-credit-cards-overview-ry7cNub1s),
  [Credit Card Activity](https://support.ynab.com/en_us/credit-card-activity-an-overview-Sk2mLluA9): returns move money back out of the payment category,
  [Credit Cards with a Positive Balance](https://support.ynab.com/en_us/credit-cards-with-a-positive-balance-an-overview-By_H6uzJo): a positive balance is treated like cash,
  [Handling Overspending](https://support.ynab.com/en_us/overspending-in-ynab-a-guide-ryWoxEyi));
  they are silent on cards in credit and on same-day order, which the lab settled.
  - **Funding**, per category c and month m: `money(c,m) = carry + assigned +
budgetActivity + cardInflows`, where `budgetActivity` is c's activity on budget accounts
    other than cards and `cardInflows` the sum of c's inflows on every card.
    `funded(c,m) = min(max(0, money), cardOutflows)`, shared over c's card outflows in
    proportion to their amounts with `allocate` (YR-4; H3b below). Each outflow t gets its
    funded part `f(t)` and its unfunded part `u(t) = outflow(t) − f(t)`.
  - **Per card, per date**, in date order, with `B` the card's balance before that date
    (every transaction, transfers included), `D0 = max(0, −B)`, `O` and `U` the sums of the
    date's categorised outflows and their unfunded parts, `I` the date's categorised inflows:
    - new debt `N = max(0, O − max(0, B))`;
    - the payment category gains `max(0, N − U)`: unfunded spending takes the new debt
      first, the funded rest of it moves (L-24 to L-27: funded first, whatever the entry
      order or the amounts);
    - it then loses `min(I, D0 + N)`, the debt the date's inflows pay down (L-4, L-14, L-17;
      L-13 against L-28: an inflow pays down the debt its own date's spending creates);
    - credit overspending of the date is `min(U, max(0, Dend − D0))` with
      `Dend = max(0, −(B − O + I))`, its cash rest (the card's credit spent)
      taken by the date's largest outflows first (lab L-57 to L-59, 2026-12-12; this replaced
      an unobserved share in proportion to `u(t)`), the remainder of each being credit.
      Transfers on the card follow H4 and move its balance; they are not part of O or I.
  - **Overspending kind**: `creditOverspending(c,m)` is the sum of c's shares above;
    `cashOverspending(c,m) = max(0, −available(c,m)) − creditOverspending(c,m)`, which only
    lowers next month's Ready to Assign (L-1: a card refund cannot raise cash overspending
    above the total, C-1 settled at 30). If cashOverspending > 0 the category shows as
    cash-overspent ("a blend of overspending types will show as red").
  - ynab_info (YR-2, YR-3, level A, 373/373 cells) covers only cards in debt, where these
    rules reduce to its formulas; its dataset holds no card in credit.
  - **H3b, several cards in one category-month**: the article is silent. The primary
    hypothesis, from ynab_info (YR-4, level A), shares the funded total in proportion to each
    outflow, which is the `allocate` call above (C-6 with mixed signs is covered: inflows
    count in `money`, L-6). The shares are integer milliunits. **Refuted 2026-12-22** (feature 004):
    the money funds purchases by date, a date's largest first, whatever their card (YR-4, Lab L-154 to L-173).
- **H4. Payment category activity**: the movements of H2/H3, plus every amount categorised
  directly to the payment category, plus payments. A payment is a transfer from a budget
  account into the card, which is negative for the category. What a cash advance (card →
  budget account) and a balance transfer (card → card) do to the payment categories is
  **open C-7**. ynab_info's engine ignores amounts categorised directly to a payment category,
  and its dataset holds none, so that part of H4 is ours and is tested by the lab
  ([When Your Credit Card Payment Category is Red](https://support.ynab.com/en_us/when-your-credit-card-payment-category-is-red-a-guide-SJDSr3Q1i)).
  - **Open (C-2 in docs/ynab-reference.md)**: ynab_info (level A, 11/11 months) excludes
    payment categories from `overSpent`. So a negative payment-category available rolls over
    as `max(prev,0)`, starting next month at 0, and does **not** reduce next month's Ready to
    Assign. The support article only says "fix it by moving money". Primary hypothesis:
    ynab_info's. The oracle decides.
- **H5. Ready to Assign** (from ynab_info, YR-7, level A, 11/11 months; it replaces the
  earlier min-over-future-months candidate). It is built in three steps:
  - `income(m)` = the signed sum of every amount, whole transaction or split part,
    categorised to the Ready to Assign inflow category and dated in m. This is the primary
    hypothesis; **C-3** is open because ynab_info counts only positive whole transactions.
    The portion on credit card and line-of-credit accounts is "inflow from a debt account"
    (`additional_to_be_budgeted`). It raises Ready to Assign and leaves the card's payment
    category unchanged, and it is recorded as untested if neither reference plan holds one.
  - `availableToBudget(m) = availableToBudget(m−1) + overSpent(m−1) + income(m) −
assigned(m)`, where `overSpent(m−1)` is the (negative) sum of the previous month's cash
    overspending.
  - `fundedInFuture(m) = 0` if `availableToBudget(m) ≤ 0` or `assignedAfter(m) ≤ 0`, else
    `min(availableToBudget(m), assignedAfter(m))`. Here `assignedAfter(m)` is the sum of
    assigned(c, m′) over every category c and every month m′ > m in the range (ynab_info's
    `budgeted_in_future`). Ready to Assign shown =
    `availableToBudget(m) − fundedInFuture(m)`.

  This applies to every month, past ones included, and SC-003 checks it against
  `to_be_budgeted`
  ([When Ready to Assign is Negative](https://support.ynab.com/en_us/when-ready-to-assign-is-negative-an-overview-HylZA0zCc)).
  - **Open (C-3)**: ynab_info counts only positive amounts, and only on whole transactions
    (`aggregate.py:101`): split parts categorised to Ready to Assign, and negative amounts
    categorised to it, are not counted there. Our primary hypothesis counts both, signed. The
    oracle decides, and a plan holding neither leaves it untested.

- **H6. Uncategorised**: amounts on **budget accounts** with no category (and not a transfer
  between two budget accounts) are activity of the Uncategorized category. Amounts on tracking
  and loan accounts never reach a category. Whether uncategorised spending on a card is cash
  or credit overspending is **open C-5**: ynab_info's code and YNAB's own schema
  (`uncategorized_credit_outflows`) suggest credit, which would leave Ready to Assign
  unchanged. Its available follows H1 with no
  assignments (carry + activity), and a negative available there is cash overspending.
  The first candidate if the oracle disagrees: available equals that month's activity alone. A transfer to a tracking or loan account counts under the category it
  carries, like any outflow. No article details this. The oracle decides it, and it is
  recorded as untested if neither reference plan holds such amounts.
- **Invariant (property test)**: for every month m,
  `Σ_{c not a payment category} available(c,m) + availableToBudget(m) =
Σ_{budget accounts a} balance(a, end of m) + Σ_{months < m} creditOverspending(·) −
Σ_{months ≤ m} direct(·)`, where `direct` is the signed sum of amounts categorised directly
  to a payment category (H4), whose effect on that category is outside the left side.
  Card balances are negative (debt). Payment categories are left out because their money is
  already inside the card balances. The last term adds back past credit overspending that
  became card debt without passing through a payment category. Checked by hand on US1-AS1,
  AS2, AS3 and AS10, a payment beyond available, and an inflow on a card. Under C-1 it holds
  only for the 30 reading, so it doubles as a cheap discriminator for that conflict. A failure
  points at a rule that creates or destroys money.

**Other rules settled as hypotheses** (each checked by the lab, R13):

- Unapproved transactions count in every figure, like approved ones.
- A starting balance is a transaction like any other: its category is whatever YNAB gave it
  (for a budget account, Ready to Assign). For a card's starting debt, it is open which
  category YNAB uses (C-8).
- YNAB's month fields `deferred_income` and `previous_income` are legacy and assumed 0
  (ynab_info docs/08 §4); the archived plan's months are checked for non-zero values.

## R13. YNAB behaviour lab

- **Decision**: open conflicts are settled by observing real YNAB. That outranks every other
  source (constitution VI, item 1). The owner created a plan "Lab" (id `268b2e08…`) in the
  household's YNAB account, on 2026-12-12, for exactly this.
  - Each scenario in docs/ynab-reference.md ("Lab scenarios") is built in that plan through
    the public API, the authenticated YNAB connector, or the YNAB web app driven by a browser.
  - YNAB's computed figures (category assigned, activity, available; month to_be_budgeted;
    account balances) are read back and recorded as the verdict.
  - Writes go only to "Lab", never to real plans.
- **Now**: scenarios run by hand, each with its recipe recorded, so anyone can repeat it.
- **Later**: the `pnpm ynab-lab` command (task T045b) replays every recipe through the public
  API with the household's token and fails if YNAB's answer ever changes. It is a regression
  guard against YNAB changing its rules.
- **Limits**: the public API cannot create plans, and the connector cannot create accounts
  (accounts are created in the web app). Assignments through the connector touch only the
  current month, so rollover effects are read in the next month, which YNAB already
  materialises.
- **Alternatives considered**:
  - YNAB's internal sync API with the owner's session: undocumented, outside YNAB's terms for
    third-party use, and needs session cookies. Rejected as a dependency; the independent
    analysis already used it once, read-only.
  - Waiting for the real migration (T046): the reference plans may not hold these cases. The
    independent analysis's plan holds none of C-1 to C-5 (counted 2026-12-12). Rejected.

## R9. Persisting Actions and idempotency

- **Decision**: applying an Action runs in one database transaction:
  1. Load the facts the preconditions need.
  2. Run the pure preconditions.
  3. Write the fact changes.
  4. Insert an `operation` row whose primary key is the issuer's operation id.

  A repeated id finds its row and returns the earlier result without applying anything. A
  migration run is one transaction holding all its Actions, so it is all-or-nothing (FR-024).

- **Rationale**: FR-019 to FR-021 and FR-024, and constitution V.
- **Alternatives considered**: _a unique key on content instead of an operation id_: two
  identical real transactions on the same day would collapse into one. Rejected.

## R10. Deleting facts

- **Amended 2026-12-12 for categories**: a deleted category is kept as a tombstone
  (`Category.deleted`), because its `category_deletion` money movements, and YNAB's migrated
  movement history, must keep pointing at it; every other fact is still removed. YNAB
  behaviour: [Adding, Removing and Customizing Categories](https://support.ynab.com/en_us/adding-removing-and-customizing-categories-a-guide-HJFO5j909)
  (docs/ynab-reference.md YR-30).

- **Decision**: a deleted fact is removed from its table. The `operation` log keeps what was
  deleted, by whom, and when.
- **Rationale**: derived figures need no tombstones. The log is the audit trail (FR-021).
  PowerSync propagates row deletes natively (feature 002).
- **Alternatives considered**: _soft-delete flags_: every query has to filter them, and one
  that forgets counts deleted money. Rejected.

## R11. Repository and CI

- **Decision**:
  - A pnpm workspace with `packages/domain` (pure), `packages/store` and
    `packages/ynab-migration`.
  - GitHub Actions runs `pnpm check` and gitleaks.
  - The engine's purity is enforced by ESLint `no-restricted-imports` and
    `no-restricted-globals` in `packages/domain`: no `node:*`, `fs`, `fetch`, `Date`,
    `Math.random` or `crypto`.
- **Pending the owner's go**: the repository has no remote yet. Creating the GitHub repository
  is an outward-facing step, taken at the feature's PR.

## R12. Cross-check with the independent YNAB analysis

Moved to the project-wide register [docs/ynab-reference.md](../../docs/ynab-reference.md) on
2026-12-12, because every later feature consults it (constitution VI, v1.1.0). In this
feature it changed H3b, H5 and the MoneyMovement `source`. Its conflicts C-1 to C-4 stay open
until T026b or T046 settles them.

## R14. Who owns a migrated plan, and how a person comes to exist

Found while building T043 (2026-12-12): a plan's `ownerId` must name a Person, nothing in this
feature created one, and the `migrate` contract named no owner.

- **Decision**:
  - A person is created by the `createPerson` Action (id, display name). It runs on no plan
    state, so its `Operation` row names no plan (`Operation.planId` is optional; store
    migration `0006_operation_without_plan`).
  - `migrate` makes the YNAB user behind the token the plan's owner. Their YNAB user id
    (`GET /user`) is their person id, so the run's actor `migration:ynab:<personId>` and the
    `ynab:<userId>` of migrated movements name the same person. On the first run, when that
    person does not exist, `--owner-name` gives their display name and `createPerson` opens
    the run's batch.
- **Rationale**: constitution III makes Actions the only write path, and a Person is no plan's
  fact. Sign-in (feature 002) creates people too and will reuse `createPerson`, linking its
  identity to the same id.
- **Alternatives considered**:
  - _Insert the person directly in the store_: a write outside the Actions (constitution
    III). Rejected.
  - _A `--owner <person-id>` flag_: the owner would have to invent an id that later sign-in
    must match, and the run's actor would no longer follow from the token. Rejected.
  - _Record the person's Operation under the new plan_: the person exists before and apart
    from that plan, and the row would be wrong for a second plan. Rejected.

## R15. Memo and flag are stored per side of a pair

Found at the feature's close (T051, 2026-12-12): the migration recorded a pair's second side
through `updateTransaction`, whose edit writes memo and flag on both sides (YR-32, YR-33), so
the first side took the second's values. The active real plan held 14 transfer pairs whose
flags differ and 6 split parts whose memo differs from their pair's; all 20 were lost
silently, since reconciliation compares figures only.

- **Decision**: memo and flag are stored per row, as YNAB holds them. `updateTransaction`
  takes `sideOnly: true` to write them on that row alone; without it, the edit behaves as
  YNAB's web app (both sides). The migration sends it on every edit that writes a memo or a
  flag. Evidence: lab L-53 (an API edit keeps the other side's flag; an API-created transfer's
  other side gets no flag) and the real-plan counts above.
- **Alternatives considered**:
  - _Refuse a run whose sides differ_ (converge's first proposal): the active real plan could
    no longer be migrated. Rejected.
  - _A migration-only Action that writes one row_: a second write path for the same fields,
    with its own preconditions to keep in step. Rejected (constitution III).
  - _Record both sides' own fields in `recordTransaction`_: covers a first migration but not a
    delta that changes one side's flag (an API edit), which still needs a per-row edit.
    Rejected.

## R16. The reconciliation compares facts, not only figures

Found at the feature's close (2026-12-12): figures cannot see a lost memo, flag or debt type,
so 14 flags, 6 memos and 6 debt types a real migration lost reconciled with 0 differences.

- **Decision**: `reconcile` reads the whole plan once (it made one delta request before; the
  full read's server knowledge decides exit 3 the same way) and compares every transaction
  and split part with it, field by field (`compareFacts`). Two differences are the plan's on
  purpose and not reported: a split parent's category (YNAB keeps one on 191 parents in the
  two real plans; the plan gives it to the parts, FR-016) and the links of a split part's pair
  (YNAB links 12 of them to nothing; the plan links them, the part carries YNAB's link,
  YR-37). Checked 2026-12-12: both real plans reconcile with 0 differences; the database from
  before T051's fixes reports exactly the 26 lost facts.
- **Alternatives considered**:
  - _Compare against the export's Register.csv_: it carries no ids, no transfer links, no
    debt type, and flags by name only; matching rows would be guesswork. Rejected.
  - _Compare by reusing the migration's mapping_: a mapping bug would then agree with itself.
    The comparison reads YNAB's fields directly and shares only the id derivation. Rejected.
  - _A separate command_: the owner runs `reconcile` as the migration's acceptance check;
    a second command is a step to forget. Rejected.
