import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { loanTermsOn } from "./loans.ts";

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
