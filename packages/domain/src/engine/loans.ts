import { stepOf } from "../money/precision.ts";
import { byId } from "./entryOrder.ts";
import { money, neg, sum, ZERO, type Money } from "../money/money.ts";
import { ceilRationalToStep, rational, roundHalfUpToStep } from "../money/rounding.ts";
import { notImported, type PlanFacts, type RowOf } from "../ontology/objects.ts";
import {
  addMonths,
  dayIn,
  monthOf,
  monthsBetween,
  type IsoDate,
  type YearMonth,
} from "../time/time.ts";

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
 * L-84 and L-103; C-11 settled by YNAB's estimate on the active real plan, 2026-12-20): none
 * before the month's first payment; from it on, once for the month, interest on the month's
 * opening balance (the loan's opening entry included in its first month) × the month's rate /
 * 12, rounded half up to the currency's step and made an outflow, and the month's escrow. Each
 * month's basis counts the estimates of the months before it, written or not, as YNAB's balance
 * includes them (YR-47) and as a balance update writes them.
 */
export function loanInterest(facts: PlanFacts, accountId: string, month: YearMonth): LoanEstimate {
  return walkEstimates(facts, accountId, month).last;
}

/** One month's estimate on the facts as given (each earlier month's estimate already in them). */
function monthEstimate(facts: PlanFacts, accountId: string, month: YearMonth): LoanEstimate {
  const account = facts.accounts.find((a) => a.id === accountId);
  if (account?.loanDetails == null) return { interest: ZERO, escrow: ZERO };
  const entries = facts.transactions.filter((t) => t.accountId === accountId);
  const firstPayment = entries
    .filter((t) => t.debtTransactionType === "payment" && monthOf(t.date) === month)
    .map((t) => t.date)
    .sort()[0];
  if (firstPayment === undefined) return { interest: ZERO, escrow: ZERO };
  // The month's opening balance (Lab L-103: a charge before the payment is left out; the real
  // active plan's estimate, T043), with the loan's opening entry when it falls in this month on
  // or before the payment (L-84: opened and paid the same day).
  const opening = openingEntry(facts, entries);
  const monthStart = dayIn(month, 1);
  const before = sum(
    entries
      .filter((t) => t.date < monthStart || (t === opening && t.date <= firstPayment))
      .map((t) => t.amount),
    `loan ${accountId}`,
  );
  const terms = loanTermsOn(account.loanDetails, month);
  const interest =
    terms.interestRate === null
      ? ZERO
      : // To the currency's step, as YNAB's figure for the real active plan (T043); a tie up.
        neg(
          roundHalfUpToStep(
            rational(-BigInt(before) * BigInt(terms.interestRate), MONTHLY),
            stepOf(facts.plan.currencyDecimals),
          ),
        );
  return { interest, escrow: neg(terms.escrowAmount ?? ZERO) };
}

/**
 * A loan's opening entry: YNAB's Starting Balance entry when it has one (its debt type is a
 * charge, L-103); otherwise its first entry that is no payment, by date then entry order
 * (decision 0005), as a loan opened in this app (US8 review F1). A payment never opens a loan,
 * and migrated ids carry no order, so a same-day payment is never taken for it (re-check).
 */
function openingEntry<
  T extends {
    readonly date: IsoDate;
    readonly id: string;
    readonly payeeId: string | null;
    readonly debtTransactionType: string | null;
  },
>(facts: PlanFacts, entries: readonly T[]): T | undefined {
  const starting = new Set(
    facts.payees.filter((p) => p.kind === "startingBalance").map((p) => p.id),
  );
  return (
    entries.find((t) => t.payeeId !== null && starting.has(t.payeeId)) ??
    entries
      .filter((t) => t.debtTransactionType !== "payment")
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byId(a.id, b.id)))[0]
  );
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
 * loan's opening entry's date. A month that already has an interest (or escrow) entry gets none of
 * that kind. Months are taken in order and each counts the entries written before it, as the
 * balance will once they are written.
 */
export function unwrittenLoanEstimates(
  facts: PlanFacts,
  accountId: string,
  today: IsoDate,
): UnwrittenEstimate[] {
  return walkEstimates(facts, accountId, monthOf(today)).unwritten;
}

/**
 * The loan's months in order up to `last`, each estimated on the facts with every earlier
 * month's unwritten estimate added: the last month's estimate and the estimates not yet written.
 */
function walkEstimates(
  facts: PlanFacts,
  accountId: string,
  last: YearMonth,
): { last: LoanEstimate; unwritten: UnwrittenEstimate[] } {
  const none = { interest: ZERO, escrow: ZERO };
  const entries = facts.transactions.filter((t) => t.accountId === accountId);
  const first = entries.map((t) => t.date).sort()[0];
  if (first === undefined) return { last: none, unwritten: [] };
  const startedOn = openingEntry(facts, entries)?.date;
  const unwritten: UnwrittenEstimate[] = [];
  let current = facts;
  let estimate: LoanEstimate = none;
  for (let month = monthOf(first); month <= last; month = addMonths(month, 1)) {
    const has = (type: "interest" | "escrow") =>
      current.transactions.some(
        (t) =>
          t.accountId === accountId && t.debtTransactionType === type && monthOf(t.date) === month,
      );
    estimate = monthEstimate(current, accountId, month);
    const firstDay = dayIn(month, 1);
    const date = startedOn !== undefined && startedOn > firstDay ? startedOn : firstDay;
    const fresh: UnwrittenEstimate[] = [];
    if (estimate.interest !== 0 && !has("interest")) {
      fresh.push({ date, debtTransactionType: "interest", amount: estimate.interest });
    }
    if (estimate.escrow !== 0 && !has("escrow")) {
      fresh.push({ date, debtTransactionType: "escrow", amount: estimate.escrow });
    }
    unwritten.push(...fresh);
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
  return { last: monthOf(first) <= last ? estimate : none, unwritten };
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
    ...notImported,
  };
}

// Payoff (FR-020; research R9; register YR-50, Lab L-84 and L-89) mirrors YNAB's client
// amortisation (`fy`, `gy` and the payment-for-count closed form, `wrapper.pretty.js:142489-142610`)
// without its floats: r = rate / 1,200,000 a month, exact as a fraction; the payment count is
// c = ln(P / (P − B·r)) / ln(1 + r), taken to 60 digits in fixed point, so every device gives
// the same months and interest. Months are ⌈c⌉; interest is c·P − B rounded half toward +∞.

const MONTHLY = 1_200_000n;
const SCALE = 10n ** 60n;

/** ln(num / den)·SCALE for num ≥ den > 0, truncated: atanh's series after halving into [1, 2). */
function lnScaled(num: bigint, den: bigint): bigint {
  let twos = 0n;
  let d = den;
  while (num >= 2n * d) {
    d *= 2n;
    twos += 1n;
  }
  return 2n * atanhScaled(num - d, num + d) + (twos === 0n ? 0n : twos * LN2);
}

/** atanh(p / q)·SCALE for 0 ≤ p / q ≤ 1/3: Σ y^(2k+1) / (2k+1), each term a digit smaller. */
function atanhScaled(p: bigint, q: bigint): bigint {
  const y = (p * SCALE) / q;
  const y2 = (y * y) / SCALE;
  let total = 0n;
  let power = y;
  for (let k = 1n; power !== 0n; k += 2n) {
    total += power / k;
    power = (power * y2) / SCALE;
  }
  return total;
}

const LN2 = 2n * atanhScaled(1n, 3n);

/** The month's interest on a balance, as the client's `gy`: rounded half toward +∞. */
function monthInterest(balance: bigint, rate: number): bigint {
  return BigInt(roundHalfUpToStep(rational(balance * BigInt(rate), MONTHLY), 1));
}

type Amortisation =
  | {
      readonly kind: "paidOff";
      readonly payments: number;
      /** Whether the client's fractional count c is a whole number (then payments = c). */
      readonly whole: boolean;
      readonly interest: bigint;
    }
  | { readonly kind: "never"; readonly reason: "constant" | "infinite" };

/** Payments of `payment` a month until `balance` is paid off: the client's `fy` (F = 0). */
function amortise(balance: bigint, rate: number, payment: bigint): Amortisation {
  if (balance <= 0n) return { kind: "paidOff", payments: 0, whole: true, interest: 0n };
  const first = monthInterest(balance, rate);
  if (payment >= balance + first) {
    return { kind: "paidOff", payments: 1, whole: true, interest: first };
  }
  if (rate === 0) {
    if (payment <= 0n) return { kind: "never", reason: "infinite" };
    return {
      kind: "paidOff",
      payments: Number((balance + payment - 1n) / payment),
      whole: balance % payment === 0n,
      interest: 0n,
    };
  }
  // P − B·r, scaled by 1,200,000: 0 is the client's Constant, below it Infinite.
  const left = payment * MONTHLY - balance * BigInt(rate);
  if (left === 0n) return { kind: "never", reason: "constant" };
  if (left < 0n) return { kind: "never", reason: "infinite" };
  const growth = MONTHLY + BigInt(rate);
  const scaled = (lnScaled(payment * MONTHLY, left) * SCALE) / lnScaled(growth, MONTHLY);
  // c can be a whole number exactly (P / (P − B·r) a power of 1 + r): the fixed point may then
  // land a hair above it, so near a whole number it is checked exactly. Not exact, it is
  // taken as computed: wrong only when c lies within 10^-45 of a whole number without being it.
  const whole = (scaled + SCALE / 2n) / SCALE;
  const gap = scaled - whole * SCALE;
  if (
    gap < SCALE / 10n ** 30n &&
    gap > -SCALE / 10n ** 30n &&
    growth ** whole * left === MONTHLY ** whole * payment * MONTHLY
  ) {
    return {
      kind: "paidOff",
      payments: Number(whole),
      whole: true,
      interest: whole * payment - balance,
    };
  }
  const payments = scaled / SCALE + 1n;
  return {
    kind: "paidOff",
    payments: Number(payments),
    whole: false,
    interest: interestOf(scaled, payment, balance),
  };
}

/** c·P − B rounded half toward +∞, c given scaled: ⌊(2·(c·P − B)·SCALE + SCALE) / (2·SCALE)⌋. */
function interestOf(scaledCount: bigint, payment: bigint, balance: bigint): bigint {
  const twice = 2n * (scaledCount * payment - balance * SCALE) + SCALE;
  const unit = 2n * SCALE;
  return twice >= 0n ? twice / unit : -((-twice + unit - 1n) / unit);
}

/** A loan's terms and plan for a payoff projection; amounts in milliunits, owed as positive. */
export interface PayoffInput {
  readonly balance: Money;
  /** Thousandths of a percent a year, as `loanDetails.interestRates`. */
  readonly interestRate: number;
  readonly escrow: Money;
  /** The monthly payment, escrow included. */
  readonly payment: Money;
  /** A one-time extra payment made now. */
  readonly extra?: Money;
  /** The month of the first payment still to make. */
  readonly firstMonth: YearMonth;
}

export type LoanPayoff =
  | {
      readonly kind: "paidOff";
      readonly payments: number;
      readonly payoffMonth: YearMonth;
      readonly interest: Money;
    }
  | { readonly kind: "never"; readonly reason: "constant" | "infinite" };

/**
 * When a loan is paid off at a payment net of escrow, after a one-time extra lowers the balance
 * (the client's `toAmortizationParams`): the number of payments from `firstMonth`, the month of
 * the last, and the interest paid until then; or never.
 */
export function loanPayoff(input: PayoffInput): LoanPayoff {
  const result = amortise(
    BigInt(input.balance) - BigInt(input.extra ?? 0),
    input.interestRate,
    BigInt(input.payment) - BigInt(input.escrow),
  );
  if (result.kind === "never") return result;
  return {
    kind: "paidOff",
    payments: result.payments,
    payoffMonth: addMonths(input.firstMonth, Math.max(result.payments, 1) - 1),
    interest: money(Number(result.interest)),
  };
}

export interface PaymentForPayoffInput {
  readonly balance: Money;
  readonly interestRate: number;
  readonly escrow: Money;
  readonly firstMonth: YearMonth;
  readonly payoffMonth: YearMonth;
  /** The plan's currency step in milliunits. */
  readonly step: number;
}

export type PaymentForPayoff =
  | { readonly kind: "payment"; readonly payment: Money; readonly interest: Money }
  | { readonly kind: "never"; readonly reason: "constant" | "infinite" };

/**
 * The payment, escrow included, that pays a loan off by `payoffMonth` with one payment a month
 * from `firstMonth`: the client's closed form B·r·(1+r)^n / ((1+r)^n − 1), exact, rounded up to
 * the milliunit and then to the step; never when that is the first month's interest (Constant)
 * or when, rounded, it pays off more than a month before the date (Infinite).
 */
export function paymentForPayoffDate(input: PaymentForPayoffInput): PaymentForPayoff {
  const count = monthsBetween(input.firstMonth, input.payoffMonth) + 1;
  if (count < 1) throw new RangeError("the payoff month must not be before the first month");
  const balance = BigInt(input.balance);
  const rate = BigInt(input.interestRate);
  let exact: bigint;
  if (rate === 0n) {
    exact = (balance + BigInt(count) - 1n) / BigInt(count);
  } else {
    const grown = (MONTHLY + rate) ** BigInt(count);
    exact = BigInt(
      ceilRationalToStep(
        rational(balance * rate * grown, MONTHLY * (grown - MONTHLY ** BigInt(count))),
        1,
      ),
    );
    if (exact === monthInterest(balance, input.interestRate)) {
      return { kind: "never", reason: "constant" };
    }
  }
  const payment = BigInt(ceilRationalToStep(rational(exact), input.step));
  const result = amortise(balance, input.interestRate, payment);
  if (result.kind === "never") return result;
  // |n − c| > 1 with c fractional: c < n − 1 or c > n + 1, read from ⌈c⌉ and whether c is whole.
  const early = result.payments < count - 1 || (result.payments === count - 1 && !result.whole);
  if (early || result.payments > count + 1) return { kind: "never", reason: "infinite" };
  return {
    kind: "payment",
    payment: ceilRationalToStep(rational(payment + BigInt(input.escrow)), input.step),
    interest: money(Number(result.interest)),
  };
}
