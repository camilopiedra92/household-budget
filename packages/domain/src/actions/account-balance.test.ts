import { describe, expect, it } from "vitest";
import { accountBalances } from "../engine/accountBalances.ts";
import { planFacts } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { isoDate } from "../time/time.ts";
import { closeAccount, createAccount, setAccountBalance } from "./accounts.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type Action } from "./define.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [cash, card, asset, loan] = [uuid(40), uuid(41), uuid(42), uuid(43)];
const [entry, payee] = [uuid(50), uuid(51)];
const today = "2026-12-20";

describe("setting an account's balance by hand (feature 004, US3, FR-009, YR-92)", () => {
  const plan = (extra: (b: ReturnType<typeof planFacts>) => void = () => undefined) => {
    const builder = planFacts("2026-12")
      .account(cash, "cash")
      .account(card, "creditCard")
      .account(asset, "otherAsset")
      .account(loan, "autoLoan")
      .transaction(cash, "2026-12-01", 31_000, "rta")
      .transaction(card, "2026-12-01", -40_000, "rta")
      .transaction(asset, "2026-12-01", 70_000, null)
      .transaction(loan, "2026-12-01", -500_000, null);
    extra(builder);
    return stateOf(builder.build(), today);
  };
  const set = (state: PlanState, accountId: string, balance: number) =>
    runAction(setAccountBalance, state, {
      accountId,
      balance,
      adjustmentTransactionId: entry,
      adjustmentPayeeId: payee,
    });
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const after = (state: PlanState, accountId: string, balance: number) => {
    const result = set(state, accountId, balance);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  const balanceOf = (state: PlanState, accountId: string, day = "2027-12-31") =>
    accountBalances(state, isoDate(day)).get(accountId)?.total;
  const made = (state: PlanState) => state.transactions.find((t) => t.id === entry);
  const ready = (state: PlanState) =>
    monthFigures(state, state.today).months.find((m) => m.month === "2026-12")?.readyToAssign ?? 0;

  it("records a cash account's difference in Ready to Assign, and a card's the same (US3-AS1, L-142)", () => {
    const before = plan();
    const set32 = after(before, cash, 32_000);
    expect(made(set32)).toMatchObject({
      accountId: cash,
      date: today,
      amount: 1_000,
      payeeId: payee,
      categoryId: "rta",
      memo: null,
      cleared: "cleared",
      approved: true,
      debtTransactionType: null,
    });
    expect(set32.payees.find((p) => p.id === payee)).toMatchObject({
      name: "Manual Balance Adjustment",
      kind: "manualBalanceAdjustment",
    });
    expect(balanceOf(set32, cash)).toBe(32_000);
    expect(ready(set32) - ready(before)).toBe(1_000);
    const owed = after(before, card, -45_000);
    expect(made(owed)).toMatchObject({ amount: -5_000, categoryId: "rta" });
    expect(balanceOf(owed, card)).toBe(-45_000);
  });

  it("gives a tracking account's no category, and a loan's its debt type (US3-AS2, AS3, L-146)", () => {
    expect(made(after(plan(), asset, 72_000))).toMatchObject({
      amount: 2_000,
      categoryId: null,
      debtTransactionType: null,
      cleared: "cleared",
    });
    expect(made(after(plan(), loan, -501_440))).toMatchObject({
      amount: -1_440,
      categoryId: null,
      debtTransactionType: "balanceAdjustment",
    });
  });

  it("records nothing for the balance it has, with uncleared and later-dated entries counted (US3-AS5)", () => {
    const more = plan((b) => {
      b.transaction(cash, "2026-12-02", -1_000, "rta", { cleared: "uncleared" });
      b.transaction(cash, "2026-12-25", 5_000, "rta");
    });
    expect(set(more, cash, 35_000)).toEqual({ ok: true, changes: [] });
    expect(made(after(more, cash, 36_000))).toMatchObject({ amount: 1_000 });
  });

  const opened = (type: string, amount = 0, on = today) => {
    const s = step({ ...plan(), today: isoDate(on) }, createAccount, {
      accountId: uuid(60),
      name: "New",
      type,
      transferPayeeId: uuid(61),
      startingBalance: { transactionId: uuid(62), payeeId: uuid(63), amount },
    });
    return { ...s, today: isoDate(today) };
  };

  it("amends a new account's zero starting balance of today, of any kind (US3-AS4, L-153)", () => {
    for (const type of ["cash", "otherAsset", "autoLoan"]) {
      const before = opened(type);
      const s = after(before, uuid(60), -5_000);
      expect(s.transactions).toHaveLength(before.transactions.length);
      const was = before.transactions.find((t) => t.id === uuid(62));
      expect(
        s.transactions.find((t) => t.id === uuid(62)),
        type,
      ).toEqual({
        ...was,
        amount: -5_000,
        // A loan's opening entry says which way its money went, as one created with it (YR-38).
        debtTransactionType: type === "autoLoan" ? "charge" : null,
      });
      expect(s.payees).toEqual(before.payees);
    }
  });

  it("amends no starting balance of another day, with an amount, or beside another entry", () => {
    expect(made(after(opened("cash", 0, "2026-12-19"), uuid(60), 5_000))).toMatchObject({
      amount: 5_000,
    });
    expect(made(after(opened("cash", 1_000), uuid(60), 5_000))).toMatchObject({ amount: 4_000 });
    const first = after(opened("cash", 0, "2026-12-19"), uuid(60), 5_000);
    const zeroAgain = {
      ...first,
      transactions: first.transactions.map((t) =>
        t.id === uuid(62) ? { ...t, date: isoDate(today) } : t,
      ),
    };
    const second = step(zeroAgain, setAccountBalance, {
      accountId: uuid(60),
      balance: 7_000,
      adjustmentTransactionId: uuid(52),
      adjustmentPayeeId: uuid(53),
    });
    expect(second.transactions.find((t) => t.id === uuid(52))).toMatchObject({ amount: 2_000 });
    // The plan's payee is used again.
    expect(second.payees.some((p) => p.id === uuid(53))).toBe(false);
  });

  it("adjusts, and amends no split, transfer or other payee's zero entry of today (T014)", () => {
    const only = (extra: object, parts: number[] = []) => {
      const s = opened("cash");
      const id = uuid(62);
      return {
        ...s,
        transactions: s.transactions.map((t) => (t.id === id ? { ...t, ...extra } : t)),
        subtransactions: parts.map((amount, i) => ({
          id: uuid(70 + i),
          transactionId: id,
          amount: amount as never,
          categoryId: "rta",
          transferAccountId: null,
          transferTransactionId: null,
          payeeId: null,
          memo: null,
        })),
      };
    };
    const cases: [string, PlanState][] = [
      ["a split", only({ categoryId: null }, [5_000, -5_000])],
      ["a transfer", only({ categoryId: null, transferAccountId: cash })],
      ["another payee", only({ payeeId: null })],
    ];
    for (const [name, state] of cases) {
      const s = after(state, uuid(60), 7_000);
      expect(made(s), name).toMatchObject({ amount: 7_000, categoryId: "rta" });
      expect(s.transactions.find((t) => t.id === uuid(62))?.amount, name).toBe(0);
    }
  });

  it("refuses a closed account, an unknown one, and an amount off the step or out of range", () => {
    const refused = (state: PlanState, id: string, balance: number, code: string) => {
      expect(set(state, id, balance), code).toMatchObject({ ok: false, error: { code } });
    };
    const closed = step(plan(), closeAccount, {
      accountId: asset,
      adjustmentTransactionId: uuid(54),
      adjustmentPayeeId: uuid(55),
    });
    refused(closed, asset, 1_000, "input.invalid");
    refused(plan(), uuid(99), 1_000, "ref.missing");
    refused(plan(), cash, 1_001, "amount.precision");
    refused(plan(), cash, 0.5, "amount.unsafe");
    // Each amount is safe, and the difference between them is not.
    refused(plan(), card, 9_007_199_254_740_990, "amount.unsafe");
  });
});
