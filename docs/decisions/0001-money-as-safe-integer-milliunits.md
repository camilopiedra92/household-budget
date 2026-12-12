# 0001. Money is a safe-integer count of milliunits

- Status: accepted, 2026-12-12 (feature 001, [research R2](../../specs/001-budget-foundation/research.md#r2-money-representation))

## Context

Every figure the app shows must equal YNAB's to the milliunit (constitution I and VI), on the
server and on devices, through Postgres, SQLite, JSON and JavaScript. Later features (sync,
API, screens) handle the same amounts and must not choose again.

## Options

1. `Money`: a branded JavaScript `number` holding integer milliunits (1 unit = 1000, YNAB's
   API format), checked to be a safe integer at every entry point and after every operation;
   `BIGINT` in Postgres, `INTEGER` in SQLite.
2. `bigint`: exact without limit, but not valid JSON, slower, and custom at every driver and
   serialiser boundary.
3. `DECIMAL`/`NUMERIC`: exact in Postgres, but a float or a string in SQLite and JavaScript.
4. Integer cents: cannot hold three-decimal currencies, and differs from YNAB's API.

## Outcome

Option 1. Every division goes through `allocate(total, weights)` (largest remainder), so the
parts add up to the whole. An input outside ±(2^53−1) is refused with `amount.unsafe`; a
derived sum leaving that range throws `MoneyOverflow`, never a wrapped value. The largest
real plan measured (2026-12-12) sums to 1.85×10¹² milliunits, three orders of magnitude
below the limit.

## Consequences

- Arithmetic stays native and amounts serialise as plain JSON.
- Code outside `packages/domain/src/money` does no arithmetic on amounts; the type checker
  rejects a plain `number` where `Money` is expected.
- Open for feature 002: confirm the device SQLite driver returns `INTEGER` as a number; the
  guard throws if it does not.
- Revisit if any plan approaches 10¹⁵ milliunits.
