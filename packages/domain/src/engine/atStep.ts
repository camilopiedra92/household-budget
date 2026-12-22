import { fitsStep, stepOf } from "../money/precision.ts";
import { roundHalfAwayToStep } from "../money/rounding.ts";
import type { Money } from "../money/money.ts";
import type { PlanFacts } from "../ontology/objects.ts";

/**
 * The plan as YNAB's balances and months count it: each amount at the plan's step, a tie away
 * from zero, before any sum. Only a migration carries amounts off the step (register YR-74,
 * YR-79); without one, the facts themselves. Reports sum the exact amounts instead (YR-80).
 */
export function atStep(facts: PlanFacts): PlanFacts {
  const { currencyDecimals } = facts.plan;
  const off = (row: { readonly amount: Money }) => !fitsStep(row.amount, currencyDecimals);
  if (!facts.transactions.some(off) && !facts.subtransactions.some(off)) return facts;
  const step = stepOf(currencyDecimals);
  const round = <T extends { readonly amount: Money }>(row: T): T =>
    off(row) ? { ...row, amount: roundHalfAwayToStep(row.amount, 1, step) } : row;
  return {
    ...facts,
    transactions: facts.transactions.map(round),
    subtransactions: facts.subtransactions.map(round),
  };
}
