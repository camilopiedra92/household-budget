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
  - *Event sourcing with LiveStore*: it fits a ledger, but it is at 0.5 (`docs.livestore.dev`
    changelog, pre-1.0). The API would need its own server-side materialisation, and changing
    an event's format later is costly. Rejected.
  - *Online-only (Zero 1.0, or a server plus a query cache)*: Zero "does not support offline
    writes" (zero.rocicorp.dev/docs/connection, Zero 1.0 June 2026). That breaks the offline
    requirement. Rejected.
  - *A generic rules engine (Drools or json-rules-engine style)*: those exist for rules users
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
  - *`bigint`*: exact without limit, but it is not valid JSON, it is slower, and every driver
    and serialiser boundary would need custom handling. Not needed below 9×10¹⁵. Rejected.
    Trigger to revisit: any plan approaching 10¹⁵ milliunits.
  - *DECIMAL/NUMERIC*: exact in Postgres, but it becomes a float or a string in SQLite and
    JavaScript. Rejected.
  - *Integer cents*: cannot hold 3-decimal currencies, and differs from YNAB's API. Rejected.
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
- **Alternatives considered**: *Temporal types inside the engine*: that ties the engine to
  runtimes with Temporal and to a polyfill on devices that lack it. Rejected. *`Date`*:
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
- **Alternatives considered**: *TS 7.0.2 with type-aware linting off*: that loses the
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
  - *Drizzle schema as the source of truth, with Zod via drizzle-zod*: it would make the
    storage layer the ontology, and the device schema (SQLite) would then derive from
    Postgres types. Rejected.
  - *A code generator emitting files*: a step that can be forgotten, and generated code to
    review. Rejected until a target needs it.
  - *Kysely*: no schema-to-migration diffing, so the schema would be written twice. Rejected.
  - *Drizzle 1.0 beta*: not stable on 2026-12-12 (only `beta` tags). Rejected for now.

## R6. Test database

- **Decision**: PGlite 0.6.3 (Postgres compiled to WASM, running in-process) for store
  tests and local runs. The managed production Postgres is chosen in feature 002, the first
  feature that deploys.
- **Rationale**: real Postgres semantics (transactions, constraints, `BIGINT`) with no
  daemon. Docker is not installed on this machine (`command -v docker` is empty).
- **Alternatives considered**: *Testcontainers*: needs Docker. *SQLite for tests*: different
  semantics from production. Both rejected.

## R7. Migration source and oracles

- **Decision**:
  - The migration reads the **YNAB API** through the official `ynab` SDK (5.1.0), using
    `GET /plans/{plan_id}` (the whole plan in one request) and delta requests with
    `last_knowledge_of_server` on later runs.
  - Months come from `GET /plans/{plan_id}/months` (budgeted, activity, balance and
    `to_be_budgeted`). Money moves come from `GET /plans/{plan_id}/money_movements` (added in
    v1.78).
  - Migrated entities **keep YNAB's UUIDs** as their ids, so re-runs match by identity.
    Entities created in this app get UUIDv7 ids.
  - The token is read from `YNAB_ACCESS_TOKEN` in `local-data/.env` (gitignored).
- **Oracles**:
  - (a) `Plan.csv` and `Register.csv` from both exports, kept in `local-data/exports/`.
  - (b) The API's per-month `to_be_budgeted` for Ready to Assign, which the CSV does not
    carry.
- **Rationale**: the CSV lacks account types, transfer pairing, approval, loan details and
  money moves (inspected 2026-12-12). The API carries all of them. The API limit is 200
  requests per hour (api.ynab.com, "Rate Limiting"), and a full migration needs fewer than 10.
- **Alternatives considered**: *CSV only*: it cannot tell a credit card from checking, or
  pair transfers. Rejected, and kept as the oracle instead.
- **API facts checked 2026-12-12** (api.ynab.com, whose changelog runs to v1.93 of
  2026-12-02):
  - delta requests return only the entities changed since `last_knowledge_of_server`;
  - money movements have their own endpoints since v1.78.

  **Pending check**: that deleted entities arrive in deltas flagged `deleted: true` and that
  `to_be_budgeted` equals the Ready to Assign the app shows. Both are observed on the first
  real run and recorded here with their date.
- **Token handling**: the migration only issues GET requests. The token is a personal access
  token, which has full access, since YNAB offers no read-only scope (not verified; treated
  as full access either way). It is read from `local-data/.env` and never printed, logged or
  passed as an argument.
- **Snapshot for judging**: right after exporting from YNAB, `pnpm ynab-snapshot` saves the
  months response (`months.json`) and the `server_knowledge` next to the export. A
  reconciliation is judged only if a delta from that knowledge is empty, which means YNAB
  recorded no change since the export (SC-001 to SC-003). It also saves the plan's
  `currency_format` as `currency-format.json` for parsing the CSV amounts.
- **Reference plans** (`list_plans`, 2026-12-12):
  - the shared plan (0195c5b2…). The 2026-12-12 export came from it, but the plan keeps
    changing, so judging it needs a fresh export and snapshot.
  - the archived shared plan (0195c5b3…). The 2026-02-09 export came from
    this plan, but the plan was modified afterwards (last modified 2026-11-11), so judging it
    needs a fresh export and snapshot.

## R8. Engine algorithm (hypotheses verified by the oracles)

Each rule below is written as a test from its YNAB article first, then checked against both
oracles. Where a hypothesis fails the oracle, the oracle wins: the hypothesis is corrected
here before the code changes, and the correction records the export, month and category
that decided it (SC-005).

**Range.** The figures start at the earliest of three months: the plan's first month
(YNAB's `first_month` for migrated plans, the creation month otherwise), the month of the
first transaction, and the month of the first assignment. They end at the later of today's
month and the last month with a non-zero assignment. A plan with no transactions or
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
- **H2. Cash first**:
  - `cashOverspending(c,m) = min(max(0, -(carry + assigned + cashActivity)), max(0, -available(c,m)))`,
    so that a card refund in the same month can never make cash overspending exceed the
    total (spec scenario 15);
  - `creditOverspending(c,m) = max(0, -available(c,m)) - cashOverspending(c,m)`.

  If cashOverspending > 0, the category is shown as cash-overspent. Only cashOverspending
  reduces the next month's Ready to Assign (Handling Overspending: "a blend of overspending
  types will show as red"). That article does not split the amounts, so the oracle decides
  the split.
- **H3. Credit card funding**: `fundable(c,m) = max(0, carry + assigned + cashActivity)`.
  For a card k with netCredit < 0 (net spending), the funded part is
  `min(-netCredit, the part of fundable still unallocated)`, and it is added to k's payment
  category. For a card with netCredit > 0 (a net refund), k's payment category goes down by
  netCredit.
  - **H3b, several cards in one category-month**: the article is silent. The first
    candidate funds cards in the date order of their first transaction that month, then
    by account id. The per-card payment-category figures in both exports decide it.
- **H4. Payment category activity**: the funded amounts (H3), plus every amount categorised
  directly to the payment category, plus payments. A payment is a transfer from a budget
  account into the card, which is negative for the category. A negative available is cash
  overspending
  ([When Your Credit Card Payment Category is Red](https://support.ynab.com/en_us/when-your-credit-card-payment-category-is-red-a-guide-SJDSr3Q1i)).
- **H5. Ready to Assign**: `cum(m)` is built from three parts:
  - plus the signed sum of every amount (whole transaction or split part) categorised to
    the Ready to Assign inflow category, dated on or before the last day of m;
  - minus the total assigned in all months ≤ m;
  - minus cashOverspending summed over all months < m.

  The value shown for m is `cum(m)` if that is negative. Otherwise it is
  `max(0, min of cum(m') for every m' ≥ m in the range)`. This rule applies to every month,
  past ones included, and SC-003 checks it against `to_be_budgeted` for every month
  ([When Ready to Assign is Negative](https://support.ynab.com/en_us/when-ready-to-assign-is-negative-an-overview-HylZA0zCc)).
- **H6. Uncategorised**: amounts with no category (and not a transfer between two budget
  accounts) are activity of the Uncategorized category. Its available follows H1 with no
  assignments (carry + activity), and a negative available there is cash overspending.
  The first candidate if the oracle disagrees: available equals that month's activity alone. A transfer to a tracking or loan account counts under the category it
  carries, like any outflow. No article details this. The oracle decides it, and it is
  recorded as untested if neither reference plan holds such amounts.
- **Invariant (property test)**: for every month m, with no future-month assignments,
  `Σ_c available(c,m) + RTA(m) = Σ_{budget accounts a} balance(a, end of m) + Σ_{months ≤ m}
  creditOverspending(·)`. Here credit-card balances are negative (debt), and the last term
  adds back the credit overspending that became card debt without passing through a payment
  category. A failure points at a rule that creates or destroys money. With future
  assignments, `RTA(m)` is replaced by `cum(m)` (H5) in the equation. This is a hypothesis,
  corrected by the oracle like H1 to H6.

## R9. Persisting Actions and idempotency

- **Decision**: applying an Action runs in one database transaction:
  1. Load the facts the preconditions need.
  2. Run the pure preconditions.
  3. Write the fact changes.
  4. Insert an `operation` row whose primary key is the issuer's operation id.

  A repeated id finds its row and returns the earlier result without applying anything. A
  migration run is one transaction holding all its Actions, so it is all-or-nothing (FR-024).
- **Rationale**: FR-019 to FR-021 and FR-024, and constitution V.
- **Alternatives considered**: *a unique key on content instead of an operation id*: two
  identical real transactions on the same day would collapse into one. Rejected.

## R10. Deleting facts

- **Decision**: a deleted fact is removed from its table. The `operation` log keeps what was
  deleted, by whom, and when.
- **Rationale**: derived figures need no tombstones. The log is the audit trail (FR-021).
  PowerSync propagates row deletes natively (feature 002).
- **Alternatives considered**: *soft-delete flags*: every query has to filter them, and one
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
