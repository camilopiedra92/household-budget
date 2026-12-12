import { money, type Money } from "./money.ts";

export class InvalidAllocation extends Error {
  override readonly name = "InvalidAllocation";
}

/**
 * Splits `total` into parts proportional to `weights` by the largest-remainder method, so the
 * parts always sum exactly to the total (constitution I, research R2). Products of two
 * household-scale amounts reach about 10^26, so the arithmetic is done in bigint. Ties in the
 * remainder go to the earlier index. The unit is one milliunit.
 */
export function allocate(total: Money, weights: readonly Money[]): Money[] {
  if (weights.some((w) => w < 0)) {
    throw new InvalidAllocation("weights must not be negative");
  }
  const weightSum = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  if (weightSum === 0n) {
    if (total !== 0)
      throw new InvalidAllocation("cannot allocate a non-zero total over zero weights");
    return weights.map(() => money(0));
  }
  const sign = total < 0 ? -1n : 1n;
  const magnitude = BigInt(total) * sign;
  const floors = weights.map((w) => (magnitude * BigInt(w)) / weightSum);
  const order = weights
    .map((w, index) => ({ index, remainder: (magnitude * BigInt(w)) % weightSum }))
    .sort((a, b) =>
      a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
    );
  let left = magnitude - floors.reduce((acc, f) => acc + f, 0n);
  for (const { index } of order) {
    if (left === 0n) break;
    floors[index] = (floors[index] ?? 0n) + 1n;
    left -= 1n;
  }
  return floors.map((part) => money(Number(part * sign)));
}
