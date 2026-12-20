import { neg, sum, ZERO, type Money } from "../money/money.ts";
import { rational, roundHalfUpToStep } from "../money/rounding.ts";
import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import { addMonths, dayIn, monthOf, type IsoDate, type YearMonth } from "../time/time.ts";

export type LoanDetails = NonNullable<RowOf<"Account">["loanDetails"]>;

/** A loan's terms in effect for a month; null where none was ever set. */
export interface LoanTerms {
  readonly interestRate: number | null;
  readonly minimumPayment: Money | null;
  readonly escrowAmount: Money | null;
}

/** The value of the latest entry not after `day`, keys being ISO dates. */
function valueOn<T>(series: Readonly<Record<IsoDate, T>>, day: IsoDate): T | null {
  let latest: IsoDate | null = null;
  for (const key of Object.keys(series) as IsoDate[]) {
    if (key <= day && (latest === null || key > latest)) latest = key;
  }
  return latest === null ? null : (series[latest] ?? null);
}

/**
 * A loan's terms for a month: each the latest entry not after the month's first day, so a
 * change keyed to a month applies to the whole of it (research R9; register YR-48, Lab L-84
 * and L-89, 2026-12-12).
 */
export function loanTermsOn(details: LoanDetails, month: YearMonth): LoanTerms {
  const first = dayIn(month, 1);
  return {
    interestRate: valueOn(details.interestRates, first),
    minimumPayment: valueOn(details.minimumPayments, first),
    escrowAmount: valueOn(details.escrowAmounts, first),
  };
}

/** A loan's estimate for a month, as the amounts of the entries it would write (negative). */
export interface LoanEstimate {
  readonly interest: Money;
  readonly escrow: Money;
}

/**
 * A loan's estimated interest and escrow for a month (FR-019; research R9; register YR-47, Lab
 * L-84, 2026-12-12): none before the month's first payment; from it on, once for the month,
 * interest on the balance before that payment × the month's rate / 12 and the month's escrow,
 * the loan's first month included. Interest is rounded to the milliunit, a tie toward +∞, as
 * YNAB's client rounds with `Math.round` (`gy`) and as YNAB's real entries carry milliunits.
 * Open conflict C-11: YNAB's four real entries are 0.90 to 1.00 times this figure, and no
 * basis tested reproduces them; the Lab's rule stands until one does.
 */
export function loanInterest(facts: PlanFacts, accountId: string, month: YearMonth): LoanEstimate {
  const account = facts.accounts.find((a) => a.id === accountId);
  if (account?.loanDetails == null) return { interest: ZERO, escrow: ZERO };
  const entries = facts.transactions.filter((t) => t.accountId === accountId);
  const firstPayment = entries
    .filter((t) => t.debtTransactionType === "payment" && monthOf(t.date) === month)
    .map((t) => t.date)
    .sort()[0];
  if (firstPayment === undefined) return { interest: ZERO, escrow: ZERO };
  // The balance before the first payment: every earlier entry, and that day's other entries,
  // but not the month's own interest and escrow, which this estimate is.
  const before = sum(
    entries
      .filter(
        (t) =>
          (t.date < firstPayment ||
            (t.date === firstPayment && t.debtTransactionType !== "payment")) &&
          !(
            monthOf(t.date) === month &&
            (t.debtTransactionType === "interest" || t.debtTransactionType === "escrow")
          ),
      )
      .map((t) => t.amount),
    `loan ${accountId}`,
  );
  const terms = loanTermsOn(account.loanDetails, month);
  const interest =
    terms.interestRate === null
      ? ZERO
      : roundHalfUpToStep(rational(BigInt(before) * BigInt(terms.interestRate), 1_200_000n), 1);
  return { interest, escrow: neg(terms.escrowAmount ?? ZERO) };
}

/** An estimate a loan's balance update writes as a reconciled entry (research R9). */
export interface UnwrittenEstimate {
  readonly date: IsoDate;
  readonly debtTransactionType: "interest" | "escrow";
  readonly amount: Money;
}

/**
 * Every month's estimate not yet written, from the loan's first month to today's, interest
 * before escrow (FR-019, US6-AS5; YNAB's client `convertAllHistoricalLoanEstimatesIntoTransactions`,
 * `wrapper.pretty.js:211747-211764`). Each is dated the later of its month's first day and the
 * starting balance's date. A month that already has an interest (or escrow) entry gets none of
 * that kind. Months are taken in order and each counts the entries written before it, as the
 * balance will once they are written.
 */
export function unwrittenLoanEstimates(
  facts: PlanFacts,
  accountId: string,
  today: IsoDate,
): UnwrittenEstimate[] {
  const entries = facts.transactions.filter((t) => t.accountId === accountId);
  const first = entries.map((t) => t.date).sort()[0];
  if (first === undefined) return [];
  const startingPayees = new Set(
    facts.payees.filter((p) => p.kind === "startingBalance").map((p) => p.id),
  );
  const startedOn = entries.find((t) => t.payeeId !== null && startingPayees.has(t.payeeId))?.date;
  const written: UnwrittenEstimate[] = [];
  let current = facts;
  for (let month = monthOf(first); month <= monthOf(today); month = addMonths(month, 1)) {
    const has = (type: "interest" | "escrow") =>
      current.transactions.some(
        (t) =>
          t.accountId === accountId && t.debtTransactionType === type && monthOf(t.date) === month,
      );
    const estimate = loanInterest(current, accountId, month);
    const firstDay = dayIn(month, 1);
    const date = startedOn !== undefined && startedOn > firstDay ? startedOn : firstDay;
    const fresh: UnwrittenEstimate[] = [];
    if (estimate.interest !== 0 && !has("interest")) {
      fresh.push({ date, debtTransactionType: "interest", amount: estimate.interest });
    }
    if (estimate.escrow !== 0 && !has("escrow")) {
      fresh.push({ date, debtTransactionType: "escrow", amount: estimate.escrow });
    }
    written.push(...fresh);
    current = {
      ...current,
      transactions: [
        ...current.transactions,
        ...fresh.map((e, i) => ({
          ...entryRow(accountId, current.plan.id, e),
          id: `estimate-${month}-${String(i)}`,
        })),
      ],
    };
  }
  return written;
}

/** The row an estimate becomes, but for its id: reconciled, with no payee and no category. */
function entryRow(accountId: string, planId: string, e: UnwrittenEstimate) {
  return {
    planId,
    accountId,
    date: e.date,
    amount: e.amount,
    payeeId: null,
    categoryId: null,
    transferAccountId: null,
    transferTransactionId: null,
    memo: null,
    cleared: "reconciled" as const,
    approved: true,
    debtTransactionType: e.debtTransactionType,
    flagColor: null,
  };
}
