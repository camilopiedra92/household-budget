# 0008. Exact rational loan maths, no float

- Status: accepted, 2026-12-20. Feature 002,
  [research R9](../../specs/002-engine-complete/research.md#r9-loans-terms-interest-escrow-and-payoff),
  [register](../ynab-reference.md) YR-47.

## Context

YNAB's payoff projection uses closed forms built on floats:

- the payoff count c = ln(P / (P − B·r)) / ln(1 + r);
- the interest c·P − B;
- the payment for a payoff month B·r·(1+r)^n / ((1+r)^n − 1).

Its monthly loan estimate is interest on a balance at a rate in thousandths of a percent.

Constitution I forbids a float on money. Constitution IV needs every device and the server to
give the same figure, and a float logarithm can differ between JavaScript engines.

## Options

1. **Exact fractions in `BigInt`.**
   - The logarithms come from atanh's series in 60-digit fixed point, and a whole count is
     checked exactly.
   - Each result is rounded once, by a named rule: half up to the currency's step for the
     estimate, up to the milliunit and then the step for a payment.
2. **The same closed forms in floats, then a named rounding.** This copies YNAB's arithmetic,
   but breaks constitution I and gives no guarantee that every device agrees.
3. **Search for the least sufficient payment month by month.** It needs no logarithm, but it
   can differ from the closed form YNAB shows.

## Outcome

Option 1, in `packages/domain/src/engine/loans.ts`. Every division names its rounding rule and
is covered by tests.

## Consequences

- Every device and the server give the same months, interest and payment.
- Kept ours: where YNAB's float error crosses a rounding boundary, ours can differ from YNAB's
  by one month or one milliunit. The register records it.
- A later feature that needs a power, logarithm or root of money uses the same fixed-point
  approach, not a float.
