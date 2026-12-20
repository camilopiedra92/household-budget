import type { Money } from "../money/money.ts";
import type { RowOf } from "../ontology/objects.ts";
import { dayIn, type IsoDate, type YearMonth } from "../time/time.ts";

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
