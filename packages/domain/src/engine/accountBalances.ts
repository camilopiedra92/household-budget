import { add, ZERO, type Money } from "../money/money.ts";
import type { PlanFacts } from "../ontology/objects.ts";
import type { IsoDate } from "../time/time.ts";
import { atStep } from "./atStep.ts";

export interface AccountBalance {
  readonly cleared: Money;
  readonly uncleared: Money;
  readonly total: Money;
}

/**
 * Every account's balances as of a date, transactions on that date included (FR-012):
 * cleared counts cleared and reconciled transactions, uncleared the rest, total both
 * (docs/ynab-reference.md YR-12). The same for budget, tracking and loan accounts; a loan's
 * balance is the sum of its transactions (FR-005). Each amount counts at the plan's step, a tie
 * away from zero, as YNAB's balances count the amounts off the step a migration carries (YR-79,
 * YR-74); on any other amount the rounding changes nothing.
 */
export function accountBalances(facts: PlanFacts, asOf: IsoDate): Map<string, AccountBalance> {
  const balances = new Map<string, AccountBalance>(
    facts.accounts.map((a) => [a.id, { cleared: ZERO, uncleared: ZERO, total: ZERO }]),
  );
  for (const t of atStep(facts).transactions) {
    if (t.date > asOf) continue;
    const current = balances.get(t.accountId);
    if (current === undefined) throw new Error(`transaction ${t.id} is on an unknown account`);
    const context = `account ${t.accountId}`;
    const isCleared = t.cleared !== "uncleared";
    balances.set(t.accountId, {
      cleared: isCleared ? add(current.cleared, t.amount, context) : current.cleared,
      uncleared: isCleared ? current.uncleared : add(current.uncleared, t.amount, context),
      total: add(current.total, t.amount, context),
    });
  }
  return balances;
}
