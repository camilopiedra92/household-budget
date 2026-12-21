import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import { addMonths, isoDate, yearMonth } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { loanInterest, loanPayoff, loanTermsOn, paymentForPayoffDate } from "./loans.ts";

/** Loan terms (FR-018; research R9; register YR-48, Lab L-84, L-89). */
describe("the loan terms in effect for a month (FR-018, YR-48)", () => {
  const details = {
    interestRates: { [isoDate("2026-10-01")]: 12_000, [isoDate("2026-12-01")]: 24_000 },
    minimumPayments: { [isoDate("2026-10-01")]: money(300_000) },
    escrowAmounts: {},
  };

  it("takes, for each term, the latest entry not after the month's first day", () => {
    expect(loanTermsOn(details, yearMonth("2026-11"))).toEqual({
      interestRate: 12_000,
      minimumPayment: 300_000,
      escrowAmount: null,
    });
    expect(loanTermsOn(details, yearMonth("2026-12")).interestRate).toBe(24_000);
    expect(loanTermsOn(details, yearMonth("2027-03")).interestRate).toBe(24_000);
  });

  it("has no term before its first entry", () => {
    expect(loanTermsOn(details, yearMonth("2026-09"))).toEqual({
      interestRate: null,
      minimumPayment: null,
      escrowAmount: null,
    });
  });
});

/** YNAB's Starting Balance payee, which opens every loan. */
const startingPayee = {
  id: "starting",
  planId: "plan",
  name: "Starting Balance",
  transferAccountId: null,
  hidden: false,
  kind: "startingBalance" as const,
  renameOnImport: true,
  categorization: "history" as const,
  defaultCategoryId: null,
};

describe("a loan's monthly estimate of interest and escrow (FR-019, YR-47, Lab L-84)", () => {
  const terms = (rate: number, escrow?: number) => ({
    interestRates: { [isoDate("2026-11-01")]: rate },
    minimumPayments: {},
    escrowAmounts: escrow === undefined ? {} : { [isoDate("2026-11-01")]: money(escrow) },
  });
  /** A loan of `owed` from `opened`, with the given entries after it. */
  function estimate(
    owed: number,
    opened: string,
    rate: number,
    entries: readonly [string, number, "payment" | "interest" | "charge"][],
    options: { type?: "personalLoan" | "mortgage"; escrow?: number; month?: string } = {},
  ) {
    const b = planFacts("2026-11").account("loan", options.type ?? "personalLoan");
    // YNAB opens a loan with an entry from its Starting Balance payee.
    b.transaction("loan", opened, -owed, null, {
      payeeId: "starting",
      debtTransactionType: "charge",
    });
    for (const [date, amount, debtTransactionType] of entries) {
      b.transaction("loan", date, amount, null, { debtTransactionType });
    }
    const facts = b.build();
    const withTerms = {
      ...facts,
      payees: [...facts.payees, startingPayee],
      accounts: facts.accounts.map((a) => ({ ...a, loanDetails: terms(rate, options.escrow) })),
    };
    return loanInterest(withTerms, "loan", yearMonth(options.month ?? "2026-12"));
  }

  it("is the balance before the month's first payment × rate / 12 once paid, and nothing else is needed (US6-AS1)", () => {
    expect(
      estimate(10_000_000, "2026-11-05", 12_000, [["2026-12-10", 300_000, "payment"]]),
    ).toEqual({ interest: -100_000, escrow: 0 });
  });

  it("is nothing in a month with no payment yet (US6-AS2)", () => {
    expect(
      estimate(10_000_000, "2026-11-05", 12_000, [["2026-11-20", 300_000, "payment"]]),
    ).toEqual({ interest: 0, escrow: 0 });
    expect(
      estimate(1_000_000, "2026-11-05", 6_000, [], { type: "mortgage", escrow: 20_000 }),
    ).toEqual({ interest: 0, escrow: 0 });
  });

  it("counts the loan's first month, on the balance before its first payment (US6-AS2, L-84)", () => {
    expect(
      estimate(10_000_000, "2026-12-12", 12_000, [
        ["2026-12-12", 300_000, "payment"],
        ["2026-12-12", 200_000, "payment"],
      ]),
    ).toEqual({ interest: -100_000, escrow: 0 });
  });

  it("is once a month: later payments and the month's own written interest leave it as it is", () => {
    expect(
      estimate(10_000_000, "2026-11-05", 12_000, [
        ["2026-12-01", -100_000, "interest"],
        ["2026-12-10", 300_000, "payment"],
        ["2026-12-20", 200_000, "payment"],
      ]),
    ).toEqual({ interest: -100_000, escrow: 0 });
  });

  // Lab L-103 (2026-12-20): 10,000.50 owed from 15 November at 12%, a charge of 1,000 on
  // 10 December, the first payment on the 15th: YNAB's estimate was 100.01, the month's
  // opening balance × rate / 12 rounded half up to the cent; the charge counted would give 110.01.
  it("is on the balance at the month's start, a charge before the payment left out (L-103)", () => {
    expect(
      estimate(10_000_500, "2026-11-15", 12_000, [
        ["2026-12-10", -1_000_000, "charge"],
        ["2026-12-15", 500_000, "payment"],
      ]),
    ).toEqual({ interest: -100_010, escrow: 0 });
  });

  // The real active plan's November estimate (T043, 2026-12-20): YNAB's figure is the balance
  // before the payment's day × rate / 12 exactly, leaving out the charge entered that day.
  it("leaves out a charge entered on the first payment's day", () => {
    expect(
      estimate(10_000_000, "2026-11-05", 12_000, [
        ["2026-12-10", -1_000_000, "charge"],
        ["2026-12-10", 300_000, "payment"],
      ]),
    ).toEqual({ interest: -100_000, escrow: 0 });
  });

  it("adds a mortgage's escrow beside its interest (L-84: 1,000 at 6% with escrow 20)", () => {
    expect(
      estimate(1_000_000, "2026-11-05", 6_000, [["2026-12-12", 100_000, "payment"]], {
        type: "mortgage",
        escrow: 20_000,
      }),
    ).toEqual({ interest: -5_000, escrow: -20_000 });
  });

  // The real active plan's November estimate (T043, 2026-12-20) is a whole cent of its COP,
  // as the exact figure rounded to the currency's step; to the milliunit it is 3 off.
  it("rounds the interest to the currency's step", () => {
    expect(
      estimate(10_000_200, "2026-11-05", 12_000, [["2026-12-10", 300_000, "payment"]]),
    ).toEqual({ interest: -100_000, escrow: 0 });
  });

  it("rounds the interest's size to the step, a tie up, then makes it an outflow (review F2)", () => {
    // 500 milliunits owed at 12%: 5, half the cent's step, rounded up to 10 on the positive
    // estimate, written as −10 (:211757).
    expect(estimate(500, "2026-11-05", 12_000, [["2026-12-10", 100, "payment"]])).toEqual({
      interest: -10,
      escrow: 0,
    });
  });
});

describe("a loan's payoff projection (FR-020, YR-50, Lab L-84 and L-89)", () => {
  const december = yearMonth("2026-12");
  const project = (
    balance: number,
    interestRate: number,
    payment: number,
    escrow = 0,
    extra?: number,
  ) =>
    loanPayoff({
      balance: money(balance),
      interestRate,
      escrow: money(escrow),
      payment: money(payment),
      ...(extra === undefined ? {} : { extra: money(extra) }),
      firstMonth: december,
    });

  it("gives the months YNAB showed, net of escrow, and the closed form's interest (US6-AS3)", () => {
    expect(project(9_800_000, 12_000, 300_000)).toEqual({
      kind: "paidOff",
      payments: 40,
      payoffMonth: "2030-03",
      interest: 2_124_672,
    });
    expect(project(9_600_000, 12_000, 300_000)).toMatchObject({
      payments: 39,
      interest: 2_027_628,
    });
    expect(project(9_550_000, 24_000, 300_000)).toMatchObject({
      payments: 52,
      interest: 5_787_883,
    });
    expect(project(1_000_000, 6_000, 100_000, 20_000)).toMatchObject({
      payments: 13,
      payoffMonth: "2027-12",
      interest: 35_196,
    });
  });

  it("gives an earlier date and less interest for a larger payment or a one-time extra (US6-AS3)", () => {
    expect(project(9_800_000, 12_000, 400_000)).toMatchObject({
      payments: 29,
      payoffMonth: "2029-04",
      interest: 1_497_615,
    });
    expect(project(9_800_000, 12_000, 300_000, 0, 1_000_000)).toMatchObject({
      payments: 35,
      interest: 1_667_879,
    });
  });

  it("is never when the payment equals the first month's interest or falls below it (FR-020)", () => {
    expect(project(9_800_000, 12_000, 98_000)).toEqual({ kind: "never", reason: "constant" });
    expect(project(9_800_000, 12_000, 97_000)).toEqual({ kind: "never", reason: "infinite" });
    expect(project(1_000_000, 6_000, 20_000, 20_000)).toEqual({
      kind: "never",
      reason: "infinite",
    });
    expect(project(1_000_000, 0, 20_000, 20_000)).toEqual({ kind: "never", reason: "infinite" });
  });

  it("is one payment when it covers the balance and the month's interest, rounded half toward +∞", () => {
    // 250 milliunits at 12%: 2.5 of interest, rounded to 3, as the client's gy.
    expect(project(250, 12_000, 253)).toMatchObject({ payments: 1, interest: 3 });
    expect(project(250, 12_000, 300)).toEqual({
      kind: "paidOff",
      payments: 1,
      payoffMonth: "2026-12",
      interest: 3,
    });
  });

  it("is exact when the payment pays off in a whole number of months", () => {
    // (1.01)^2 = 10,201 / 10,000 exactly, so 10,201 pays 20,100 off in exactly two months.
    expect(project(20_100, 12_000, 10_201)).toMatchObject({ payments: 2, interest: 302 });
  });

  it("divides without interest at a rate of 0, and is nothing for a balance already paid", () => {
    expect(project(1_000_000, 0, 300_000)).toMatchObject({ payments: 4, interest: 0 });
    expect(project(1_000_000, 12_000, 300_000, 0, 1_000_000)).toMatchObject({
      payments: 0,
      interest: 0,
    });
  });

  const forDate = (balance: number, interestRate: number, payoffMonth: string, escrow = 0) =>
    paymentForPayoffDate({
      balance: money(balance),
      interestRate,
      escrow: money(escrow),
      firstMonth: december,
      payoffMonth: yearMonth(payoffMonth),
      step: 1000,
    });

  it("gives the closed form's payment rounded up to the step, escrow added, which pays off by the date (FR-020)", () => {
    // 9,800 at 12% in 40 payments: 298.465 exactly, rounded up to 299.
    const result = forDate(9_800_000, 12_000, "2030-03");
    expect(result).toMatchObject({ kind: "payment", payment: 299_000 });
    expect(project(9_800_000, 12_000, 299_000)).toMatchObject({ payments: 40 });
    if (result.kind === "payment") {
      expect(result.interest).toBe(
        (project(9_800_000, 12_000, 299_000) as { interest: number }).interest,
      );
    }
    expect(forDate(1_000_000, 6_000, "2027-11", 20_000)).toMatchObject({ payment: 107_000 });
  });

  it("is never when the step's rounding leaves the date more than a month away, as YNAB's client", () => {
    // 10 owed over 24 months needs 0.471 a month; rounded up to 1, it pays off in 11.
    expect(forDate(10_000, 12_000, "2028-11")).toEqual({ kind: "never", reason: "infinite" });
  });

  it("is never when the payment for the date rounds to the first month's interest (Constant)", () => {
    // 260 milliunits at 12% over 600 months: 2.6067 a month, rounded up to 3 = round(2.6).
    expect(forDate(260, 12_000, "2076-11")).toEqual({ kind: "never", reason: "constant" });
  });

  // Exact checks, independent of the logarithm's precision: with s = P / (P − B·r), the count
  // n is the least with (1 + r)^n ≥ s, i.e. growth^n · (P − B·r) ≥ 1,200,000^n · P (scaled).
  const loans = fc.record({
    balance: fc.integer({ min: 1_000, max: 50_000_000 }),
    rate: fc.integer({ min: 1, max: 30_000 }),
    months: fc.integer({ min: 2, max: 120 }),
  });
  const reaches = (balance: number, rate: number, payment: number, n: number) => {
    const m = 1_200_000n;
    const left = BigInt(payment) * m - BigInt(balance) * BigInt(rate);
    return (m + BigInt(rate)) ** BigInt(n) * left >= m ** BigInt(n) * BigInt(payment) * m;
  };

  it("counts the least number of payments that pays the loan off, exactly", () => {
    fc.assert(
      fc.property(loans, fc.integer({ min: 1, max: 4_000_000 }), ({ balance, rate }, payment) => {
        const result = project(balance, rate, payment);
        if (result.kind === "never" || result.payments <= 1) return;
        expect(reaches(balance, rate, payment, result.payments)).toBe(true);
        expect(reaches(balance, rate, payment, result.payments - 1)).toBe(false);
      }),
    );
  });

  it("gives, for a date, the least payment on the step that pays off by it", () => {
    fc.assert(
      fc.property(loans, ({ balance, rate, months }) => {
        const result = paymentForPayoffDate({
          balance: money(balance),
          interestRate: rate,
          escrow: money(0),
          firstMonth: december,
          payoffMonth: addMonths(december, months - 1),
          step: 1000,
        });
        if (result.kind === "never") return;
        expect(result.payment % 1000).toBe(0);
        expect(reaches(balance, rate, result.payment, months)).toBe(true);
        expect(reaches(balance, rate, result.payment - 1000, months)).toBe(false);
      }),
    );
  });

  it("divides the balance at a rate of 0", () => {
    expect(forDate(1_000_000, 0, "2027-02")).toMatchObject({ payment: 334_000, interest: 0 });
    // 3,000.001 in three payments: 1,000.000333 rounds up to 1,000.001, then to the step.
    expect(forDate(3_000_001, 0, "2027-02")).toMatchObject({ payment: 1_001_000 });
  });
});

describe("US8 review regressions", () => {
  it("counts a loan's opening entry in its first month without YNAB's Starting Balance payee (F1)", () => {
    const b = planFacts("2026-12").account("loan", "personalLoan");
    b.transaction("loan", "2026-12-01", -10_000_000, null, { debtTransactionType: "charge" });
    b.transaction("loan", "2026-12-10", 300_000, null, { debtTransactionType: "payment" });
    const facts = b.build();
    const withTerms = {
      ...facts,
      accounts: facts.accounts.map((a) => ({
        ...a,
        loanDetails: {
          interestRates: { [isoDate("2026-12-01")]: 12_000 },
          minimumPayments: {},
          escrowAmounts: {},
        },
      })),
    };
    expect(loanInterest(withTerms, "loan", yearMonth("2026-12"))).toEqual({
      interest: -100_000,
      escrow: 0,
    });
  });
});

describe("US8 re-check regressions", () => {
  /** A loan at 12% opened and paid on one day, its ids chosen so the payment sorts first. */
  function sameDay(openingPayee: string | null, sameDayCharge = false) {
    const b = planFacts("2026-12").account("loan", "personalLoan");
    b.transaction("loan", "2026-12-12", -10_000_000, null, {
      id: "z-opening",
      payeeId: openingPayee,
      debtTransactionType: "charge",
    });
    if (sameDayCharge) {
      b.transaction("loan", "2026-12-12", -1_000_000, null, {
        id: "b-charge",
        debtTransactionType: "charge",
      });
    }
    b.transaction("loan", "2026-12-12", 300_000, null, {
      id: "a-payment",
      debtTransactionType: "payment",
    });
    const facts = b.build();
    return {
      ...facts,
      payees: [startingPayee],
      accounts: facts.accounts.map((a) => ({
        ...a,
        loanDetails: {
          interestRates: { [isoDate("2026-12-01")]: 12_000 },
          minimumPayments: {},
          escrowAmounts: {},
        },
      })),
    };
  }

  it("takes YNAB's Starting Balance entry as the opening, whatever the ids' order (L-84)", () => {
    expect(loanInterest(sameDay("starting"), "loan", yearMonth("2026-12"))).toEqual({
      interest: -100_000,
      escrow: 0,
    });
  });

  it("takes the Starting Balance entry over a charge on its day that sorts first", () => {
    expect(loanInterest(sameDay("starting", true), "loan", yearMonth("2026-12"))).toEqual({
      interest: -100_000,
      escrow: 0,
    });
  });

  it("never takes a payment as the opening when no entry carries that payee", () => {
    expect(loanInterest(sameDay(null), "loan", yearMonth("2026-12"))).toEqual({
      interest: -100_000,
      escrow: 0,
    });
  });
});

describe("US6 review regressions", () => {
  it("counts earlier months' estimates, written or not, in a month's basis, as the balance update writes it (F3)", () => {
    const b = planFacts("2026-10").account("loan", "personalLoan");
    b.transaction("loan", "2026-10-01", -10_000_000, null, { payeeId: "starting" });
    for (const date of ["2026-10-20", "2026-11-20", "2026-12-10"]) {
      b.transaction("loan", date, 300_000, null, { debtTransactionType: "payment" });
    }
    const facts = b.build();
    const withTerms = {
      ...facts,
      payees: [{ ...startingPayee }],
      accounts: facts.accounts.map((a) => ({
        ...a,
        loanDetails: {
          interestRates: { [isoDate("2026-10-01")]: 12_000 },
          minimumPayments: {},
          escrowAmounts: {},
        },
      })),
    };
    // Bases 10,000; 9,800; 9,598: December's estimate is 95.98, as the update writes it.
    expect(loanInterest(withTerms, "loan", yearMonth("2026-12"))).toEqual({
      interest: -95_980,
      escrow: 0,
    });
  });

  it("compares the date's count with the fractional payment count, as the client's |n − c| > 1 (F1)", () => {
    const at = (balance: number, rate: number, payoffMonth: string) =>
      paymentForPayoffDate({
        balance: money(balance),
        interestRate: rate,
        escrow: money(0),
        firstMonth: yearMonth("2026-12"),
        payoffMonth: yearMonth(payoffMonth),
        step: 1000,
      });
    // 7.5 in five payments rounds to 2 a month: c = 3.75, more than a month early.
    expect(at(7_500, 0, "2027-04")).toEqual({ kind: "never", reason: "infinite" });
    expect(at(1_000, 12_000, "2027-02")).toEqual({ kind: "never", reason: "infinite" });
    // c = 4 exactly, one month early: still a payment.
    expect(at(8_000, 0, "2027-04")).toMatchObject({ kind: "payment", payment: 2_000 });
  });
});
