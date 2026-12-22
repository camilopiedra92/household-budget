import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import {
  accountTypes,
  loanAccountTypes,
  objectTypes,
  type PlanState,
} from "../ontology/objects.ts";
import { createAccount, setLoanTerms, updateAccount } from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction } from "./define.ts";

/** Setting a loan's terms (FR-018; research R9; register YR-48, Lab L-84, L-89). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const loan = uuid(1);
const mortgage = uuid(2);
const checking = uuid(3);

function state(actor?: string): PlanState {
  const facts = planFacts("2026-10")
    .account(loan, "personalLoan")
    .account(mortgage, "mortgage")
    .account(checking, "checking")
    .build();
  return stateOf(
    {
      ...facts,
      accounts: facts.accounts.map((a) =>
        a.id === loan
          ? {
              ...a,
              loanDetails: {
                interestRates: { "2026-10-01": 12_000, "2026-12-01": 12_000 },
                minimumPayments: { "2026-10-01": 300_000 },
                escrowAmounts: {},
              },
            }
          : a,
      ),
    },
    "2026-12-20",
    actor,
  );
}
const detailsOf = (s: PlanState, result: ReturnType<typeof runAction>, id: string) => {
  if (!result.ok) throw new Error(`refused: ${result.error.code}`);
  const change = result.changes.find((c) => c.type === "Account" && c.op === "update");
  return change?.op === "update" && change.row["id"] === id ? change.row["loanDetails"] : s;
};

describe("setting a loan's terms (FR-018, YR-48)", () => {
  it("replaces this month's entry, so the change applies to the whole month, and keeps the rest (L-89)", () => {
    const result = runAction(setLoanTerms, state(), {
      accountId: loan,
      month: "2026-12",
      interestRate: 24_000,
    });
    expect(detailsOf(state(), result, loan)).toStrictEqual({
      interestRates: { "2026-10-01": 12_000, "2026-12-01": 24_000 },
      minimumPayments: { "2026-10-01": 300_000 },
      escrowAmounts: {},
    });
  });

  it("starts the series of a loan with no terms, escrow on a mortgage included (L-84)", () => {
    const result = runAction(setLoanTerms, state(), {
      accountId: mortgage,
      month: "2026-12",
      interestRate: 6_000,
      minimumPayment: 100_000,
      escrowAmount: 20_000,
    });
    expect(detailsOf(state(), result, mortgage)).toEqual({
      interestRates: { "2026-12-01": 6_000 },
      minimumPayments: { "2026-12-01": 100_000 },
      escrowAmounts: { "2026-12-01": 20_000 },
    });
  });

  it("takes a person's change for this month only, as YNAB's editor does; a migration's for any", () => {
    const lastMonth = { accountId: loan, month: "2026-11", interestRate: 24_000 };
    expect(runAction(setLoanTerms, state(), lastMonth)).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(setLoanTerms, state(migrationActor("person-1")), lastMonth).ok).toBe(true);
  });

  it("refuses what YNAB's editor cannot set", () => {
    const refused = (input: Record<string, unknown>, code: string) => {
      expect(
        runAction(setLoanTerms, state(), { accountId: loan, month: "2026-12", ...input }),
      ).toMatchObject({ ok: false, error: { code } });
    };
    refused({ accountId: checking, interestRate: 1_000 }, "input.invalid");
    refused({ accountId: uuid(9), interestRate: 1_000 }, "ref.missing");
    refused({ escrowAmount: 20_000 }, "input.invalid");
    refused({}, "input.invalid");
    refused({ interestRate: -1 }, "input.invalid");
    refused({ minimumPayment: 300_001 }, "amount.precision");
    refused({ minimumPayment: -1_000 }, "input.invalid");
  });

  it("leaves a loan's whole series to the migration on updateAccount (one write path)", () => {
    const loanDetails = { interestRates: {}, minimumPayments: {}, escrowAmounts: {} };
    expect(runAction(updateAccount, state(), { accountId: loan, loanDetails })).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    expect(
      runAction(updateAccount, state(migrationActor("person-1")), { accountId: loan, loanDetails })
        .ok,
    ).toBe(true);
  });
});

describe("a new loan's terms (US6 review F7)", () => {
  const create = (loanDetails: Record<string, Record<string, number>>, actor?: string) =>
    runAction(createAccount, state(actor), {
      accountId: uuid(9),
      name: "New loan",
      type: "personalLoan",
      transferPayeeId: uuid(10),
      loanDetails: { interestRates: {}, minimumPayments: {}, escrowAmounts: {}, ...loanDetails },
    });

  it("takes a person's terms for the current month only, as YNAB keys them (L-84); the migration's any", () => {
    expect(create({ interestRates: { "2026-12-01": 12_000 } })).toMatchObject({ ok: true });
    expect(create({ interestRates: { "2026-10-01": 12_000 } })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(create({ minimumPayments: { "2026-12-15": 300_000 } })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(
      create({ interestRates: { "2026-10-01": 12_000 } }, migrationActor("person-1")),
    ).toMatchObject({ ok: true });
  });
});

describe("changing a loan's type (feature 004, US1-AS8, FR-005, YR-90)", () => {
  const setType = (s: PlanState, accountId: string, type: string) =>
    runAction(updateAccount, s, { accountId, type });
  const after = (s: PlanState, result: ReturnType<typeof runAction>) => {
    if (!result.ok) throw new Error(`refused: ${result.error.code}`);
    return applyChanges(s, result.changes);
  };
  const accountOf = (s: PlanState, id: string) => s.accounts.find((a) => a.id === id);
  /** The mortgage with escrow since October, on a plan of today's or an earlier escrow of 0. */
  const withEscrow = (escrowAmounts: Record<string, number>, actor?: string): PlanState => {
    const s = state(actor);
    return {
      ...s,
      accounts: s.accounts.map((a) =>
        a.id === mortgage
          ? {
              ...a,
              loanDetails: objectTypes.Account.fields.loanDetails.schema.parse({
                interestRates: { "2026-10-01": 6_000 },
                minimumPayments: {},
                escrowAmounts,
              }),
            }
          : a,
      ),
    };
  };

  it("changes only the type, so its terms stay (L-139)", () => {
    const s = state();
    const before = accountOf(s, loan);
    expect(accountOf(after(s, setType(s, loan, "studentLoan")), loan)).toEqual({
      ...before,
      type: "studentLoan",
    });
  });

  it("refuses a change to or from any type that is no loan", () => {
    for (const type of accountTypes.filter((t) => !loanAccountTypes.includes(t))) {
      expect(setType(state(), loan, type), type).toMatchObject({
        ok: false,
        error: { code: "account.type" },
      });
    }
    expect(setType(state(), checking, "autoLoan")).toMatchObject({
      ok: false,
      error: { code: "account.type" },
    });
  });

  it("ends a mortgage's escrow from this month, and brings none back (L-145)", () => {
    const s = withEscrow({ "2026-10-01": 20_000 });
    const personal = after(s, setType(s, mortgage, "personalLoan"));
    const escrow = { "2026-10-01": 20_000, "2026-12-01": 0 };
    expect(accountOf(personal, mortgage)?.loanDetails).toEqual({
      interestRates: { "2026-10-01": 6_000 },
      minimumPayments: {},
      escrowAmounts: escrow,
    });
    const back = after(personal, setType(personal, mortgage, "mortgage"));
    expect(accountOf(back, mortgage)).toMatchObject({
      type: "mortgage",
      loanDetails: { escrowAmounts: escrow },
    });
  });

  it("writes no escrow where the month has none, or a migration carries YNAB's own (L-145)", () => {
    for (const series of [{}, { "2026-10-01": 20_000, "2026-11-01": 0 }]) {
      const s = withEscrow(series);
      const changed = accountOf(after(s, setType(s, mortgage, "autoLoan")), mortgage);
      expect(changed?.loanDetails?.escrowAmounts).toEqual(series);
    }
    const series = { "2026-10-01": 20_000 };
    const s = withEscrow(series, migrationActor("person-1"));
    const changed = accountOf(after(s, setType(s, mortgage, "autoLoan")), mortgage);
    expect(changed?.loanDetails?.escrowAmounts).toEqual(series);
    // A loan with no terms at all has none to end.
    const bare = accountOf(after(state(), setType(state(), mortgage, "autoLoan")), mortgage);
    expect(bare?.loanDetails).toBe(accountOf(state(), mortgage)?.loanDetails);
  });
});
