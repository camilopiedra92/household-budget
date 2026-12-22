import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { createAccount } from "./accounts.ts";
import { applyChanges } from "./apply-changes.ts";
import { createCategoryGroup } from "./categories.ts";
import { runAction, type Action } from "./define.ts";
import { pairLoanCategory, unpairLoanCategory } from "./loan-pairing.ts";
import { setTarget, snoozeTarget } from "./targets.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

describe("pairing a category with a loan account (YNAB's pair-a-category banner, YR-70)", () => {
  const loan = uuid(90);
  const group = uuid(91);
  const food = uuid(96);
  const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
    const result = runAction(action, state, input);
    if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
    return applyChanges(state, result.changes);
  };
  const plan = () => {
    let state = stateOf(planFacts("2026-12").categoryNamed(food).build(), "2026-12-20");
    state = step(state, createCategoryGroup, { groupId: group, name: "Debts" });
    state = step(state, createAccount, {
      accountId: loan,
      name: "Car",
      type: "autoLoan",
      transferPayeeId: uuid(92),
    });
    state = step(state, createAccount, {
      accountId: uuid(93),
      name: "Checking",
      type: "checking",
      transferPayeeId: uuid(94),
    });
    return step(state, createAccount, {
      accountId: uuid(97),
      name: "Card",
      type: "creditCard",
      transferPayeeId: uuid(98),
      paymentCategoryId: uuid(88),
      paymentGroupId: uuid(89),
    });
  };
  const pair = (state: PlanState, input: Record<string, unknown>) =>
    runAction(pairLoanCategory, state, { accountId: loan, from: "loan", ...input });

  it("pairs a new category in a group, or an existing one", () => {
    const fresh = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: uuid(95), groupId: group, name: "Car payment" },
    });
    expect(fresh.categories.find((c) => c.id === uuid(95))).toMatchObject({
      groupId: group,
      name: "Car payment",
      linkedAccountId: loan,
    });
    const existing = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
    expect(existing.categories.find((c) => c.id === food)?.linkedAccountId).toBe(loan);
  });

  it("refuses an account that is no loan, a loan already paired, and a category not free to pair", () => {
    expect(
      runAction(pairLoanCategory, plan(), {
        accountId: uuid(93),
        from: "loan",
        pairedCategory: { categoryId: food },
      }),
    ).toMatchObject({ ok: false, error: { code: "account.type" } });
    const paired = step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
    expect(
      pair(paired, { pairedCategory: { categoryId: uuid(95), groupId: group, name: "Again" } }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(pair(plan(), { pairedCategory: { categoryId: uuid(88) } })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(pair(plan(), { pairedCategory: { categoryId: uuid(99) } })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  const debtTarget = {
    categoryId: food,
    kind: "debtPayment",
    amount: 30_000,
    month: "2026-12",
  };
  const snoozeOf = (state: PlanState) =>
    step(state, snoozeTarget, {
      categoryId: food,
      month: "2026-12",
      snoozed: true,
      snoozedAt: "2026-12-20T10:00:00.000Z",
    });
  const paired = () =>
    step(plan(), pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
  /** Food paired with the loan, a 30.00 monthly debt payment target on it, snoozed this month. */
  const paying = () => snoozeOf(step(paired(), setTarget, debtTarget));
  const linkOf = (state: PlanState) =>
    state.categories.find((c) => c.id === food)?.linkedAccountId ?? null;

  it("unpairs, keeping the category's target and snooze, and both can pair again (US1-AS5, L-138)", () => {
    const before = paying();
    const after = step(before, unpairLoanCategory, { accountId: loan });
    expect(linkOf(after)).toBeNull();
    expect(after.targets).toEqual(before.targets);
    expect(after.targetSnoozes).toEqual(before.targetSnoozes);
    const again = pair(after, { pairedCategory: { categoryId: food } });
    expect(again.ok).toBe(true);
  });

  it("clears the target and its snoozes when paired from the loan, keeps them from the category (US1-AS6, L-138)", () => {
    const free = step(paying(), unpairLoanCategory, { accountId: loan });
    const fromLoan = step(free, pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: food },
    });
    expect(linkOf(fromLoan)).toBe(loan);
    expect(fromLoan.targets).toEqual([]);
    expect(fromLoan.targetSnoozes).toEqual([]);
    const fromCategory = step(free, pairLoanCategory, {
      accountId: loan,
      from: "category",
      pairedCategory: { categoryId: food },
    });
    expect(linkOf(fromCategory)).toBe(loan);
    expect(fromCategory.targets).toEqual(free.targets);
    expect(fromCategory.targetSnoozes).toEqual(free.targetSnoozes);
  });

  it("pairs from the category only when its target is a debt payment (US1-AS6, L-152)", () => {
    const from = (state: PlanState, pairedCategory: Record<string, unknown>) =>
      pair(state, { from: "category", pairedCategory });
    expect(from(plan(), { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "target.category" },
    });
    const saving = step(plan(), setTarget, { ...debtTarget, kind: "monthlySavings" });
    expect(from(saving, { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "target.category" },
    });
    expect(
      from(plan(), { categoryId: uuid(95), groupId: group, name: "Car payment" }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });

  it("refuses to unpair an account that is no loan or a loan not paired, and unpairs a closed one", () => {
    const unpair = (state: PlanState, accountId: string) =>
      runAction(unpairLoanCategory, state, { accountId });
    expect(unpair(plan(), uuid(97))).toMatchObject({ ok: false, error: { code: "account.type" } });
    expect(unpair(plan(), loan)).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(unpair(plan(), uuid(99))).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    // A loan closed and paired before this feature keeps its pairing until someone removes it.
    const open = paired();
    const closed = {
      ...open,
      accounts: open.accounts.map((a) => (a.id === loan ? { ...a, closed: true } : a)),
    };
    expect(linkOf(step(closed, unpairLoanCategory, { accountId: loan }))).toBeNull();
  });
});
