import type { Money } from "./money.ts";

export class InvalidDecimals extends Error {
  override readonly name = "InvalidDecimals";
}

/** The plan's smallest amount in milliunits: 10^(3 − decimals) (FR-002). */
export function stepOf(decimals: number): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 3) {
    throw new InvalidDecimals(`decimal places must be 0–3, got ${String(decimals)}`);
  }
  return 10 ** (3 - decimals);
}

/** Whether an amount is a whole multiple of the plan's step (Action code `amount.precision`). */
export function fitsStep(amount: Money, decimals: number): boolean {
  return amount % stepOf(decimals) === 0;
}
