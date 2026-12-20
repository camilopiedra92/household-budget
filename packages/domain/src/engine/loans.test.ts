import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { planFacts } from "./facts-builder.ts";
import { loanInterest, loanTermsOn } from "./loans.ts";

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
    b.transaction("loan", opened, -owed, null);
    for (const [date, amount, debtTransactionType] of entries) {
      b.transaction("loan", date, amount, null, { debtTransactionType });
    }
    const facts = b.build();
    const withTerms = {
      ...facts,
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

  it("counts a charge entered before the month's first payment in its basis", () => {
    expect(
      estimate(10_000_000, "2026-11-05", 12_000, [
        ["2026-12-03", -1_000_000, "charge"],
        ["2026-12-10", 300_000, "payment"],
      ]),
    ).toEqual({ interest: -110_000, escrow: 0 });
  });

  it("adds a mortgage's escrow beside its interest (L-84: 1,000 at 6% with escrow 20)", () => {
    expect(
      estimate(1_000_000, "2026-11-05", 6_000, [["2026-12-12", 100_000, "payment"]], {
        type: "mortgage",
        escrow: 20_000,
      }),
    ).toEqual({ interest: -5_000, escrow: -20_000 });
  });

  it("rounds to the milliunit, a tie toward +∞, as YNAB's real entries and client do (C-11)", () => {
    // 250 milliunits owed at 12%: −2.5 milliunits, rounded to −2.
    expect(estimate(250, "2026-11-05", 12_000, [["2026-12-10", 100, "payment"]])).toEqual({
      interest: -2,
      escrow: 0,
    });
  });
});
