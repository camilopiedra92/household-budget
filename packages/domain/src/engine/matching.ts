import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import type { StatementRow } from "../import/statement.ts";
import { daysBetween, type IsoDate } from "../time/time.ts";
import { byId } from "./entryOrder.ts";

export type MatchCandidate =
  | { readonly kind: "transaction"; readonly transaction: RowOf<"Transaction"> }
  | {
      readonly kind: "scheduled";
      readonly schedule: RowOf<"ScheduledTransaction">;
      readonly date: IsoDate;
    };

/** How far apart an import and what was entered may be dated and still match, inclusive (L-106). */
const window = 10;

/**
 * What an imported row may match in its account, in YNAB's order (research R4; "Matching
 * transactions", https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i):
 * the same amount, dated at most 10 days either side.
 */
export function matchCandidates(
  row: StatementRow,
  facts: PlanFacts,
  accountId: string,
  today: IsoDate,
): readonly MatchCandidate[] {
  const ownPayees = new Set(facts.payees.filter((p) => p.kind !== "standard").map((p) => p.id));
  const near = (date: IsoDate): boolean => Math.abs(daysBetween(row.date, date)) <= window;
  const entered: {
    readonly candidate: MatchCandidate;
    readonly date: IsoDate;
    readonly id: string;
  }[] = facts.transactions
    // A split matches by its total, which is the transaction's amount (L-106). First, as few pass
    // it: an import asks this of every transaction for each of its rows.
    .filter((t) => t.accountId === accountId && t.amount === row.amount && near(t.date))
    // An import, or what an import already matched, is never matched again (R4).
    .filter((t) => t.importId === null && t.matchedTransactionId === null)
    // Nor is a transaction of YNAB's own payees: an API import of a starting balance's or a
    // reconciliation adjustment's amount on its date stays apart (Lab L-125, L-127, 2026-12-21);
    // a manual balance adjustment, the third, was not tried (YR-78).
    .filter((t) => t.payeeId === null || !ownPayees.has(t.payeeId))
    .map((transaction) => ({
      candidate: { kind: "transaction", transaction },
      date: transaction.date,
      id: transaction.id,
    }));
  // A closed account's schedule enters nothing on its date (YR-55, Lab L-124), so it has no
  // occurrence for an import to match.
  const closed = facts.accounts.some((a) => a.id === accountId && a.closed);
  const scheduled = (closed ? [] : facts.scheduledTransactions)
    // An occurrence after today is not yet a transaction: an import of it arrives on its own
    // (Lab L-123, observed 2026-12-21 through the API and a file, 5 days early).
    .filter(
      (s) =>
        s.accountId === accountId &&
        s.amount === row.amount &&
        near(s.dateNext) &&
        s.dateNext <= today,
    )
    .map((schedule) => ({
      candidate: { kind: "scheduled", schedule, date: schedule.dateNext } as const,
      date: schedule.dateNext,
      id: schedule.id,
    }));
  // The closest date first; then the earliest entered, which ids carry (decision 0005).
  return [...entered, ...scheduled]
    .sort(
      (a, b) =>
        Math.abs(daysBetween(row.date, a.date)) - Math.abs(daysBetween(row.date, b.date)) ||
        byId(a.id, b.id),
    )
    .map((entry) => entry.candidate);
}
