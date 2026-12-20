import { sub, sum, type Money } from "../money/money.ts";
import { isOnBudget, type PlanFacts } from "../ontology/objects.ts";
import type { IsoDate } from "../time/time.ts";

/** What a reconciliation records for the difference from the bank's balance. */
export interface ReconciliationAdjustment {
  readonly amount: Money;
  readonly categoryId: string | null;
  /** The lone zero starting balance dated today that takes the difference, if any. */
  readonly amends: string | null;
}

/**
 * The adjustment that brings an account's cleared balance to the bank's, or none when they
 * already match (support.ynab.com "Reconciling Accounts"; research R10; register YR-46, Lab
 * L-82, L-83 and L-97). It is categorised to Ready to Assign on a budget account, credit cards
 * included, whose rules then decide how it moves Ready to Assign; a tracking account's has no
 * category (YNAB's client, `wrapper.pretty.js:156728-156735`).
 */
export function reconciliationAdjustment(
  facts: PlanFacts,
  accountId: string,
  bankBalance: Money,
  today: IsoDate,
): ReconciliationAdjustment | null {
  const account = facts.accounts.find((a) => a.id === accountId);
  if (account === undefined) throw new Error(`no account ${accountId}`);
  const entries = facts.transactions.filter((t) => t.accountId === accountId);
  // Every cleared entry, whatever its date: the bank's balance holds them all.
  const cleared = sum(
    entries.filter((t) => t.cleared !== "uncleared").map((t) => t.amount),
    `account ${accountId}`,
  );
  const amount = sub(bankBalance, cleared, `account ${accountId}`);
  if (amount === 0) return null;
  const readyToAssign = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  if (readyToAssign === undefined) throw new Error("the plan has no Ready to Assign category");
  // An account whose only entry is a zero starting balance dated today takes the difference
  // in that entry (YNAB's client, `wrapper.pretty.js:156687-156698`; Lab L-82, Card B).
  const [only] = entries;
  const startingPayees = new Set(
    facts.payees.filter((p) => p.kind === "startingBalance").map((p) => p.id),
  );
  const amends =
    entries.length === 1 &&
    only?.amount === 0 &&
    only.date === today &&
    only.payeeId !== null &&
    startingPayees.has(only.payeeId)
      ? only.id
      : null;
  return {
    amount,
    categoryId: isOnBudget(account.type) ? readyToAssign : null,
    amends,
  };
}
