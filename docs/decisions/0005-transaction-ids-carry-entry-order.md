# 0005. Transaction ids carry entry order

- Status: accepted, 2026-12-12 (feature 001, [docs/ynab-reference.md](../ynab-reference.md) YR-35,
  rows L-68 and L-69)

## Context

When a card's credit covers only part of one date's unfunded outflows, YNAB gives the cash to
the largest outflows first, and of equal outflows to the one entered first (lab L-68 and L-69,
read in the web app's inspector on 2026-12-12). The engine must break such ties the same way on
every device and on the server. No fact of ours records when a transaction was entered, and
YNAB's API exposes no entry time, so migrated history carries no entry order at all.

## Options

1. Order equal outflows by transaction id, then by split part id. Transactions created here use
   time-ordered ids (UUIDv7), so id order is entry order; migrated ids are random, so for them
   the order is only a stable one.
2. Store an entry time or sequence on each transaction. It states entry order outright, but a
   device's clock can be wrong offline, a sequence needs coordination between devices, and the
   migration has no truthful value to put in it.
3. Keep the order rows arrive in. Storage gives no order without an ORDER BY, so device and
   server could disagree. Rejected by the review of PR #3.

## Outcome

Option 1. `packages/domain/src/engine/creditCards.ts` sorts each date's outflows by amount,
then by transaction id, then by part id (code-unit order, not locale order). Tests in
`creditCards.test.ts` give the rows in the order opposite to their ids, and each key turns its
test red when removed (2026-12-12).

## Consequences

- The client that creates transactions (feature 002 onwards) must generate UUIDv7 ids, created in
  the order the person enters them. A random id would still give a stable order, but not YNAB's.
- For migrated history, ties follow YNAB's ids rather than YNAB's entry order. Both real plans
  still reconcile with 0 differences, checked after this change.
