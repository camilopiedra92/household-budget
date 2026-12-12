# 0002. Only facts are stored; every balance is derived by the engine

- Status: accepted, 2026-12-12 (feature 001, [research R1](../../specs/001-budget-foundation/research.md#r1-architecture-local-first-typed-ontology-one-pure-engine) and [R8](../../specs/001-budget-foundation/research.md#r8-engine-algorithm-hypotheses-verified-by-the-oracles))

## Context

The predecessor app stored a month's available per category; when an earlier fact changed,
the stored figure went stale (10 of 610 tests failed on carry-forward, observed 2026-12-12).
Every later feature reads balances, and each would be tempted to store one for speed.

## Options

1. Persist facts only (definitions, transactions, splits, assignments, money moves) and derive
   every figure with the one pure engine, on device and server alike.
2. Persist derived figures and update them on each write.
3. Event sourcing with a materialised read model (LiveStore, pre-1.0 on 2026-12-12).

## Outcome

Option 1. Available, activity, Ready to Assign, overspending and account balances come from
`monthFigures` and its siblings in `packages/domain/src/engine`, which do no I/O (a lint
rule forbids it) and receive "today" as an input. Enforcement:

- `packages/store/src/schema.test.ts` requires the database to hold exactly the ontology's
  fields, so a derived column cannot be added beside them;
- a cache of a derived figure may exist only with a test proving it equals the engine's
  result (constitution II).

## Consequences

- A changed past fact corrects every later month with no repair step.
- Reading figures costs a pass over the plan's facts: 11 ms for the archived real plan
  (5,495 transactions, 56 months), measured 2026-12-12 on this machine. A cache, if ever needed, follows the rule above.
- The migration proves the engine by reconciling against YNAB's own exports (0 differences
  for both reference plans, 2026-12-12).
