# YNAB_V2 Constitution

YNAB_V2 is a household zero-based budgeting app that follows YNAB's method. Where this
document says "YNAB's behaviour", it is established by the order of evidence in principle
VI, not by support.ynab.com alone.

## Core Principles

### I. Exact Money

- Every monetary amount MUST be an integer number of milliunits (1 currency unit = 1000
  milliunits, the YNAB API format), stored as a 64-bit integer.
- No code MAY represent money as a binary float, and client code MAY NOT use DECIMAL or
  string arithmetic for it. Decimals exist only when formatting for display or parsing user
  input.
- Every operation that divides an amount MUST use a named rounding rule that is covered by
  tests, and MUST allocate the remainder so that the parts add up exactly to the whole.

What breaks: balances drift by fractions that never reconcile with the bank or with YNAB.
Check: the type checker rejects a plain number where `Money` is expected; review looks for
any arithmetic on amounts outside the money module; property tests assert that divided parts
sum to the whole.

### II. Facts Stored, Balances Derived

- Only facts MAY be persisted: account, category and payee definitions, transactions,
  subtransactions, assignments and money moves.
- Available, activity, Ready to Assign, overspending, account balances and every other
  derived figure MUST be computed by the budgeting engine (Principle IV) from those facts,
  and MUST NOT be stored as a source of truth.
- A cache of a derived figure MAY exist only if it is rebuilt from facts and a test proves
  it equals the engine's result.

What breaks: stored balances go stale when an earlier fact changes (the predecessor app
failed 10 of 610 tests on exactly this, observed 2026-12-12).
Check: review of every schema change; no persisted column holds a derived figure unless the
cache-equality test above exists.

### III. One Typed Ontology, One Write Path

- Object Types, Link Types, Actions and Functions MUST be declared once, in TypeScript.
- The database schema, the sync rules, API validation and the OpenAPI contract MUST be
  derived from that declaration, never written by hand alongside it.
- Actions are the only way to change data. The UI, offline sync, the public API and the
  migration MUST all go through the same Actions, with the same preconditions.

What breaks: two definitions of one thing drift apart, and a write path that skips an
Action's preconditions stores data the rules forbid.
Check: a CI step regenerates the derived artefacts and fails if they differ from what is
committed; review rejects any write that does not go through an Action.

### IV. One Pure Budgeting Engine

- Every budgeting rule MUST live in the engine, and only there.
- The engine MUST NOT perform I/O (no database, network, clock or randomness). The current
  date and all facts are passed in as inputs.
- The same engine code MUST run on the device and on the server.
- Each rule MUST cite, in a comment, the YNAB support article whose behaviour it implements.
  Where no article covers it, the comment MUST cite the rule's row in `docs/ynab-reference.md`
  and, once the rule is settled, the oracle comparison recorded there.

What breaks: the device and the server disagree on a number, or a rule copied elsewhere
stops matching the original.
Check: a lint rule forbids I/O imports inside the engine package; review checks that each
rule carries its citation (an article, or a register row).

### V. Local-First, No Data Loss

- A write MUST be durable on the device before the UI acknowledges it.
- Every Action MUST carry a client-generated id, so that replaying it during sync is
  idempotent.
- The server MUST re-validate every Action before accepting it.
- The server database is the source of truth and MUST have point-in-time recovery enabled.
- When two writes conflict, the resolution MUST follow the rule the feature's spec states,
  and MUST leave an audit record. A conflict MUST NOT be dropped silently.

What breaks: a transaction entered offline disappears, is duplicated, or is overwritten
without trace.
Check: tests replay the same Action twice and kill the network mid-sync; the deployment
configuration shows point-in-time recovery enabled.

### VI. Test-First From YNAB's Behaviour

- Every behaviour that mirrors YNAB is in scope: budgeting rules, the data model, the API, and
  the interface's behaviour (screens, flows, interactions, what is shown where, the wording of
  states, keyboard and mobile behaviour).
- Before a feature's spec is written, and again before its plan, the author MUST consult, and
  the spec or research.md MUST cite: real YNAB observed in its web app (writes only in the Lab
  plan), support.ynab.com and api.ynab.com, and the owner's independent analysis
  (`~/Development/ynab_info`).
- Any behaviour that mirrors YNAB MUST be decided by this order of evidence, highest first:
  1. YNAB itself: its computed figures for our plans (exports and snapshots, and the
     YNAB-derived values in the independent analysis's dataset), and its behaviour observed in
     its web app in the Lab plan.
  2. support.ynab.com.
  3. The level-A rules of the owner's independent analysis (`~/Development/ynab_info`), as the
     primary hypothesis where the article is silent or vaguer.
  4. That analysis's level-B and level-C rules.
- No source is absolute truth. Every rule faces the oracle, and every agreement, adoption or
  conflict with the independent analysis MUST be recorded in `docs/ynab-reference.md`. A
  deliberate difference from YNAB (such as offline use on the web, research R1 of feature 001)
  is recorded there as kept ours, with its reason.
- The app mirrors YNAB's behaviour and method, never its brand: no YNAB name, logo, artwork,
  copied text or visual identity MAY appear in the product.
- The acceptance examples for a rule MUST come from YNAB's documented behaviour or, where none
  exists, from the rule's register row and its primary hypothesis. They MUST be written as
  tests that fail before the code exists.
- Migrating a real YNAB plan MUST reproduce YNAB's own plan export (assigned, activity and
  available for every category and month) and every account balance, exactly, to the
  milliunit.

What breaks: the app looks like YNAB but computes different numbers, or behaves differently
where the household expects YNAB's behaviour.
Check: the test suite; the migration reconciliation command reports zero differences against
the local reference exports; review confirms every YNAB-mirroring rule has an article
citation or a register row, and that each feature's spec or research cites the evidence
consulted for every YNAB-mirroring behaviour, interface included; review of the interface
finds no YNAB brand element.

### VII. Private Data Never Committed

- Real budget exports, API tokens and credentials MUST live only in gitignored local storage
  or a secret manager.
- The independent analysis's `evidence/data` and `evidence/har` hold real personal data. They
  MAY be read locally; nothing from them (names, amounts, ids) MAY be copied into this
  repository.
- Committed tests and fixtures MUST be synthetic.

What breaks: a household's full financial history is published with the repository.
Check: `.gitignore` covers the local data directory; a secret scanner runs in CI; review of
every added fixture.

### VIII. English in the Code, Localised Interface

- Code, comments, documentation, API names, log strings, commit messages and test fixtures
  MUST be in English.
- The UI MUST offer English and Spanish. No user-facing string MAY be hard-coded; every one
  comes from the message catalogues, and both catalogues MUST hold the same keys.

What breaks: an untranslatable screen, or a repository a collaborator cannot read.
Check: a test asserts the catalogues have identical key sets; a lint rule flags literal
strings in UI components.

### IX. No Workarounds

- TypeScript MUST run in strict mode.
- An escape hatch (`@ts-ignore`, `@ts-expect-error`, `eslint-disable`, a skipped test, a
  file excluded from a checker) MUST NOT be added without a comment beside it that says why
  it is needed and what would let it be removed.
- A defect MUST be fixed at its root cause, not hidden where it surfaces.

What breaks: unreviewed exceptions pile up until the checks no longer prove anything.
Check: the type checker and linter run in CI; a search for escape-hatch markers finds none
without an adjacent justification.

## Governance

- This constitution overrides any conflicting practice in this repository. Every feature
  plan's Constitution Check gate applies it.
- A change made outside the Spec Kit commands is checked against these principles by its
  author before it is committed, and by a review run on that change before it is merged.
- The repository owner amends this constitution with `/speckit-constitution`, in a commit of
  its own. Versioning:
  - MAJOR: a principle is removed or redefined.
  - MINOR: a principle is added, or its guidance is materially expanded.
  - PATCH: wording and clarifications.
- Runtime guidance (how to build and test, where things live) belongs in `CLAUDE.md`, not
  here.

**Version**: 1.2.0 | **Ratified**: 2026-12-12 | **Last Amended**: 2026-12-12
