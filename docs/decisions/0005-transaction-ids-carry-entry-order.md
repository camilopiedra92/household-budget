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

1. Order equal outflows by transaction id, then by split part id. If the client generates
   monotonic UUIDv7 ids (RFC 9562 §6.2), id order is entry order on one device. Between devices
   it is their clocks' order to the millisecond, the same weakness option 2 has, but costing no
   field. Migrated ids are random, so for them the order is only a stable one.
2. Store an entry time or sequence on each transaction. It states entry order outright, but a
   device's clock can be wrong offline, a sequence needs coordination between devices, and the
   migration has no truthful value to put in it.
3. Keep the order rows arrive in. Storage gives no order without an ORDER BY, so device and
   server could disagree. Rejected by the review of PR #3.

## Outcome

Option 1. `packages/domain/src/engine/creditCards.ts` sorts each date's outflows by amount,
then by transaction id, then by part id, compared as lowercase hex (an id may arrive in
uppercase; Postgres returns lowercase). Tests in `creditCards.test.ts` give rows in the order
opposite to their ids, and removing the transaction-id key, the part-id key or the lowercasing
each turned a test red (2026-12-12).

## Consequences

- Nothing generates transaction ids yet. The client that will (feature 002 onwards) must use
  monotonic UUIDv7 ids, in the order the person enters transactions. A random id would still
  give a stable order, but not YNAB's.
- Two devices entering equal outflows offline on one card and date are ordered by their
  clocks. YNAB's own behaviour for that case was not observed.
- 2026-12-22 (feature 004): the same order by id now also breaks ties between equal purchases a category
  cannot fund in full, and there YNAB follows its own ids, not entry (register YR-4, L-160). That tie moves
  money between two cards' payment categories, so keeping YNAB's ids in a migration matters.
- For migrated history, ties follow YNAB's ids rather than YNAB's entry order. Among one card's outflows,
  tie order moves
  only the per-category cash/credit split, which YNAB's export does not hold: the
  reconciliation (0 differences on both real plans after this change) cannot confirm it.
