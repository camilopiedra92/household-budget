import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState, RowOf } from "../ontology/objects.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { createAccount } from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import {
  setPayeeCategorization,
  combinePayees,
  deletePayee,
  removePayeeRenameRule,
  setPayeeRenameRule,
  setRenameOnImport,
  upsertPayee,
} from "./payees.ts";
import { applyChanges } from "./apply-changes.ts";
import { deleteCategory } from "./categories.ts";
import { approveTransactions, importTransactions } from "./imports.ts";
import { recordTransaction, updateTransaction } from "./transactions.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const payee = uuid(1);
const person = (): PlanState => stateOf(planFacts().build());
const migration = (): PlanState => ({ ...person(), actor: migrationActor("person-1") });

describe("a payee's role (research R10, Payee.kind)", () => {
  it("makes a person's payee and an account's transfer payee standard", () => {
    expect(runAction(upsertPayee, person(), { payeeId: payee, name: "Netflix" })).toMatchObject({
      ok: true,
      changes: [{ op: "insert", type: "Payee", row: { kind: "standard" } }],
    });
    const created = runAction(createAccount, person(), {
      accountId: uuid(2),
      name: "Checking",
      type: "checking",
      transferPayeeId: uuid(3),
    });
    expect(created).toMatchObject({
      ok: true,
      changes: [{}, {}, { type: "Payee", row: { kind: "standard" } }],
    });
  });

  it("lets only a migration carry one of YNAB's own payees", () => {
    const starting = { payeeId: payee, name: "Starting Balance", kind: "startingBalance" };
    expect(runAction(upsertPayee, migration(), starting)).toMatchObject({
      ok: true,
      changes: [{ op: "insert", type: "Payee", row: { kind: "startingBalance" } }],
    });
    expect(runAction(upsertPayee, person(), starting)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
  });

  it("refuses a person's edit of YNAB's own payee; a migration's rename keeps its role (L-124)", () => {
    const state: PlanState = {
      ...person(),
      payees: [
        {
          id: payee,
          planId: "plan",
          name: "Starting Balance",
          transferAccountId: null,
          hidden: false,
          kind: "startingBalance",
          renameOnImport: true,
          categorization: "history" as const,
          defaultCategoryId: null,
        },
      ],
    };
    expect(runAction(upsertPayee, state, { payeeId: payee, name: "Opening" })).toMatchObject({
      ok: false,
      error: { code: "payee.system" },
    });
    expect(
      runAction(
        upsertPayee,
        { ...state, actor: migrationActor("person-1") },
        {
          payeeId: payee,
          name: "Opening",
        },
      ),
    ).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Payee", row: { name: "Opening", kind: "startingBalance" } }],
    });
  });

  it("refuses a person's change to a payee's role, and a second holder of a role (review F1, F2)", () => {
    const starting = {
      id: payee,
      planId: "plan",
      name: "Starting Balance",
      transferAccountId: null,
      hidden: false,
      kind: "startingBalance" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    };
    const held: PlanState = { ...person(), payees: [starting] };
    expect(
      runAction(upsertPayee, held, { payeeId: payee, name: "Starting Balance", kind: "standard" }),
    ).toMatchObject({ ok: false, error: { code: "actor.migrationOnly" } });
    const migrated: PlanState = { ...held, actor: migrationActor("person-1") };
    expect(
      runAction(upsertPayee, migrated, {
        payeeId: uuid(2),
        name: "Starting Balance",
        kind: "startingBalance",
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(
      runAction(upsertPayee, migrated, { payeeId: payee, name: "Opening", kind: "startingBalance" })
        .ok,
    ).toBe(true);
    // Another plan's holder is no holder in this plan.
    const elsewhere: PlanState = {
      ...migrated,
      payees: [{ ...starting, planId: "other-plan" }],
    };
    expect(
      runAction(upsertPayee, elsewhere, {
        payeeId: uuid(2),
        name: "Starting Balance",
        kind: "startingBalance",
      }).ok,
    ).toBe(true);
  });
});

/** A person's plan with a standard payee, a transfer payee and the plan's starting balance payee. */
const withPayees = (): PlanState => {
  const state = person();
  const row = (id: string, name: string) => ({
    id,
    planId: state.plan.id,
    name,
    transferAccountId: null,
    hidden: false,
    kind: "standard" as const,
    renameOnImport: true,
    categorization: "history" as const,
    defaultCategoryId: null,
  });
  return {
    ...state,
    payees: [
      row(payee, "Amazon"),
      { ...row(uuid(4), "Transfer : Savings"), transferAccountId: uuid(5) },
      { ...row(uuid(6), "Starting Balance"), kind: "startingBalance" as const },
    ],
  };
};
const ruled = (state: PlanState, raw: unknown): PlanState => {
  const result = runAction(setPayeeRenameRule, state, raw);
  if (!result.ok) throw new Error(result.error.message);
  return applyChanges(state, result.changes);
};

describe("an account's transfer payee (US3-AS8, FR-012)", () => {
  it("refuses being renamed or hidden on its own: it follows its account (review F4)", () => {
    for (const change of [{ name: "Savings" }, { name: "Transfer : Savings", hidden: true }]) {
      expect(
        runAction(upsertPayee, withPayees(), { payeeId: uuid(4), hidden: false, ...change }),
      ).toMatchObject({ ok: false, error: { code: "payee.system" } });
    }
  });
});

describe("setPayeeRenameRule and removePayeeRenameRule (FR-011, research R5)", () => {
  const rule = {
    id: uuid(20),
    payeeId: payee,
    operator: "contains" as const,
    operand: "AMZN Mktp",
  };

  it("stores the rule with its folded operand", () => {
    expect(ruled(withPayees(), rule).payeeRenameRules).toEqual([
      { ...rule, planId: withPayees().plan.id, operandKey: "amzn mktp" },
    ]);
  });

  it("replaces the rule of the same id", () => {
    const once = ruled(withPayees(), rule);
    const twice = ruled(once, { ...rule, operator: "is", operand: "AMZN" });
    expect(twice.payeeRenameRules).toMatchObject([
      { id: uuid(20), operator: "is", operandKey: "amzn" },
    ]);
  });

  it("refuses the same rule twice on one payee, compared folded", () => {
    const once = ruled(withPayees(), rule);
    expect(
      runAction(setPayeeRenameRule, once, { ...rule, id: uuid(21), operand: "amzn MKTP" }),
    ).toMatchObject({ ok: false, error: { code: "name.taken" } });
  });

  it("refuses a rule on a transfer payee or one of YNAB's own (payee.system)", () => {
    for (const payeeId of [uuid(4), uuid(6)]) {
      expect(runAction(setPayeeRenameRule, withPayees(), { ...rule, payeeId })).toMatchObject({
        ok: false,
        error: { code: "payee.system" },
      });
    }
  });

  it("answers another plan's rule id as missing (YA-15)", () => {
    const other = { ...rule, planId: uuid(99), operandKey: "amzn mktp" };
    const state = { ...withPayees(), payeeRenameRules: [other] };
    expect(runAction(setPayeeRenameRule, state, rule)).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });

  it("removes a rule", () => {
    const once = ruled(withPayees(), rule);
    const result = runAction(removePayeeRenameRule, once, { id: uuid(20) });
    expect(result.ok && applyChanges(once, result.changes).payeeRenameRules).toEqual([]);
  });
});

describe('setRenameOnImport: the "don\'t rename" switch (FR-012, research R5)', () => {
  it("turns a standard payee's renaming off and on", () => {
    const result = runAction(setRenameOnImport, withPayees(), { payeeId: payee, enabled: false });
    expect(result).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Payee", row: { id: payee, renameOnImport: false } }],
    });
  });

  it("refuses a transfer payee or one of YNAB's own (payee.system)", () => {
    expect(
      runAction(setRenameOnImport, withPayees(), { payeeId: uuid(4), enabled: false }),
    ).toMatchObject({ ok: false, error: { code: "payee.system" } });
  });
});

describe("correcting an imported payee writes its IS rule (US3-AS1, FR-011, research R5)", () => {
  const checking = uuid(30);
  const bank = uuid(31);
  const shop = uuid(32);
  const tx = uuid(40);
  /** One imported transaction under the bank's own payee, and Amazon and Corner Shop to correct to. */
  const imported = (renameOnImport = true): PlanState => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-10", -29_990, null, {
        id: tx,
        payeeId: bank,
        importId: "YNAB:-29990:2026-12-10:1",
        importPayeeName: "Amzn Mktp Us*2k4",
        importPayeeNameOriginal: "AMZN MKTP US*2K4",
      })
      .transaction(checking, "2026-12-11", -5_000, null, { id: uuid(41), payeeId: bank })
      .build();
    const state = stateOf(facts, "2026-12-21");
    const row = (id: string, name: string) => ({
      id,
      planId: state.plan.id,
      name,
      transferAccountId: null,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    return {
      ...state,
      payees: [
        { ...row(bank, "Amzn Mktp Us*2k4"), renameOnImport },
        row(payee, "Amazon"),
        row(shop, "Corner Shop"),
        { ...row(uuid(4), "Transfer : Savings"), transferAccountId: uuid(5) },
        { ...row(uuid(6), "Starting Balance"), kind: "startingBalance" as const },
      ],
    };
  };
  const corrected = (state: PlanState, raw: Record<string, unknown>): PlanState => {
    const result = runAction(updateTransaction, state, { transactionId: tx, ...raw });
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };

  it("creates an IS rule on the imported text that a later import follows", () => {
    const after = corrected(imported(), { payeeId: payee, renameRuleId: uuid(50) });
    expect(after.payeeRenameRules).toEqual([
      {
        id: uuid(50),
        planId: after.plan.id,
        payeeId: payee,
        operator: "is",
        operand: "Amzn Mktp Us*2k4",
        operandKey: "amzn mktp us*2k4",
      },
    ]);
    const later = runAction(importTransactions, after, {
      accountId: checking,
      includeBeforeReconciled: false,
      rows: [
        {
          transactionId: uuid(60),
          payeeId: uuid(61),
          date: "2026-12-20",
          amount: -1_000,
          payeeText: "AMZN MKTP US*2K4",
        },
      ],
    });
    expect(later.ok && applyChanges(after, later.changes).transactions.at(-1)?.payeeId).toBe(payee);
  });

  it("moves the rule on a later correction, so the latest one wins", () => {
    const once = corrected(imported(), { payeeId: payee, renameRuleId: uuid(50) });
    const twice = corrected(once, { payeeId: shop, renameRuleId: uuid(51) });
    expect(twice.payeeRenameRules).toMatchObject([{ id: uuid(50), payeeId: shop, operator: "is" }]);
  });

  it("gives a new rule's payee to the text's other unapproved imports still under the old payee, and a moved rule to none (Lab L-134)", () => {
    const state = imported();
    const text = {
      importPayeeName: "Amzn Mktp Us*2k4",
      importPayeeNameOriginal: "AMZN MKTP US*2K4",
    };
    const first = state.transactions.find((t) => t.id === tx);
    if (first === undefined) throw new Error("no imported transaction");
    const sibling = (id: string, extra: Partial<RowOf<"Transaction">>) => ({
      ...first,
      id,
      approved: false,
      importId: `YNAB:-1:2026-12-1${id.slice(-1)}:1`,
      ...text,
      ...extra,
    });
    const withSiblings: PlanState = {
      ...state,
      transactions: [
        ...state.transactions.map((t) => (t.id === tx ? { ...t, approved: false } : t)),
        sibling(uuid(42), {}),
        sibling(uuid(43), { approved: true }),
        sibling(uuid(44), { payeeId: shop }),
      ],
    };
    const payeeOf = (s: PlanState, id: string) => s.transactions.find((t) => t.id === id)?.payeeId;
    const once = corrected(withSiblings, { payeeId: payee, renameRuleId: uuid(50) });
    expect([uuid(42), uuid(43), uuid(44), uuid(41)].map((id) => payeeOf(once, id))).toEqual([
      payee,
      bank,
      shop,
      bank,
    ]);
    const twice = corrected(once, { payeeId: shop, renameRuleId: uuid(51) });
    expect(payeeOf(twice, uuid(42))).toBe(payee);
  });

  it("writes none for a manual transaction or no payee", () => {
    const state = imported();
    const manual = runAction(updateTransaction, state, { transactionId: uuid(41), payeeId: payee });
    expect(manual.ok && applyChanges(state, manual.changes).payeeRenameRules).toEqual([]);
    expect(corrected(state, { payeeId: null }).payeeRenameRules).toEqual([]);
  });

  it("writes none for one of YNAB's own payees, which takes no rule", () => {
    expect(corrected(imported(), { payeeId: uuid(6) }).payeeRenameRules).toEqual([]);
  });

  it("keeps the text's IS rule on the corrected payee alone", () => {
    const isRule = (id: string, payeeId: string) => ({
      id,
      planId: "plan",
      payeeId,
      operator: "is" as const,
      operand: "AMZN MKTP US*2K4",
      operandKey: "amzn mktp us*2k4",
    });
    const state = {
      ...imported(),
      payeeRenameRules: [isRule(uuid(50), payee), isRule(uuid(51), shop)],
    };
    expect(corrected(state, { payeeId: shop }).payeeRenameRules).toEqual([isRule(uuid(51), shop)]);
  });

  it('writes none while the imported text is a payee marked "don\'t rename" (US3-AS5)', () => {
    const after = corrected(imported(false), { payeeId: payee, renameRuleId: uuid(50) });
    expect(after.payeeRenameRules).toEqual([]);
  });

  it("needs the new rule's id when it writes one (constitution V)", () => {
    expect(
      runAction(updateTransaction, imported(), { transactionId: tx, payeeId: payee }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });
});

describe("combining and deleting payees (US3-AS7, US3-AS8, FR-012)", () => {
  const checking = uuid(70);
  const amazon = payee;
  const shop = uuid(71);
  const amzn = uuid(72);
  const rule = (id: number, payeeId: string, operand: string) => ({
    id: uuid(id),
    planId: "plan",
    payeeId,
    operator: "contains" as const,
    operand,
    operandKey: operand,
  });
  /** "Amzn" is used everywhere a payee can be: an entry, a part, a schedule, its part, a partner. */
  const used = (): PlanState => {
    const facts = planFacts("2026-11")
      .account(checking, "checking")
      .transaction(checking, "2026-12-01", -1_000, null, { id: uuid(80), payeeId: amzn })
      .transaction(checking, "2026-12-02", -3_000, null, { id: uuid(81), payeeId: shop })
      .split(uuid(81), [
        { id: uuid(82), amount: -1_000, category: null },
        { id: uuid(83), amount: -2_000, category: null },
      ])
      .build();
    const state = stateOf(facts, "2026-12-21");
    const row = (id: string, name: string) => ({
      id,
      planId: state.plan.id,
      name,
      transferAccountId: null,
      hidden: false,
      kind: "standard" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    });
    return {
      ...state,
      payees: [
        row(amazon, "Amazon"),
        row(shop, "Corner Shop"),
        row(amzn, "Amzn"),
        { ...row(uuid(4), "Transfer : Savings"), transferAccountId: uuid(5) },
        { ...row(uuid(6), "Starting Balance"), kind: "startingBalance" as const },
      ],
      subtransactions: state.subtransactions.map((p) =>
        p.id === uuid(82) ? { ...p, payeeId: amzn } : p,
      ),
      scheduledTransactions: [
        {
          id: uuid(84),
          planId: state.plan.id,
          accountId: checking,
          frequency: "monthly",
          dateFirst: isoDate("2027-01-05"),
          dateNext: isoDate("2027-01-05"),
          amount: money(-1_000),
          payeeId: amzn,
          categoryId: null,
          transferAccountId: null,
          memo: null,
          flagColor: null,
        },
      ],
      scheduledSubtransactions: [
        {
          id: uuid(85),
          scheduledTransactionId: uuid(84),
          amount: money(-1_000),
          categoryId: null,
          transferAccountId: null,
          payeeId: amzn,
          memo: null,
        },
      ],
      matchedPartners: [
        {
          id: uuid(86),
          planId: state.plan.id,
          transactionId: uuid(80),
          fields: {
            date: isoDate("2026-12-01"),
            amount: money(-1_000),
            payeeId: amzn,
            categoryId: null,
            memo: null,
            cleared: "cleared",
            approved: false,
            flagColor: null,
            importId: "YNAB:-1000:2026-12-01:1",
            importPayeeName: "Amzn",
            importPayeeNameOriginal: "AMZN",
          },
          enteredBefore: { amount: money(-1_000), cleared: "uncleared", approved: true },
        },
      ],
      payeeRenameRules: [
        rule(90, amazon, "amzn"),
        rule(91, amzn, "amzn"),
        rule(92, amzn, "amzn mktp"),
      ],
    };
  };
  const after = (action: typeof deletePayee | typeof combinePayees, raw: unknown): PlanState => {
    const state = used();
    const result = runAction(action as typeof deletePayee, state, raw as never);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  /** Where each use of a payee points, in the fixture's order. */
  const uses = (state: PlanState) => [
    state.transactions.find((t) => t.id === uuid(80))?.payeeId,
    state.subtransactions.find((p) => p.id === uuid(82))?.payeeId,
    state.scheduledTransactions[0]?.payeeId,
    state.scheduledSubtransactions[0]?.payeeId,
    state.matchedPartners[0]?.fields.payeeId,
  ];

  it("moves a deleted payee's every use to its replacement, and drops its rules (US3-AS8)", () => {
    const state = after(deletePayee, { payeeId: amzn, replacementPayeeId: shop });
    expect(uses(state)).toEqual([shop, shop, shop, shop, shop]);
    expect(state.payees.map((p) => p.id)).not.toContain(amzn);
    expect(state.payeeRenameRules.map((r) => r.id)).toEqual([uuid(90)]);
  });

  it("moves them to no payee when the member chooses none (US3-AS8)", () => {
    const state = after(deletePayee, { payeeId: amzn, replacementPayeeId: null });
    expect(uses(state)).toEqual([null, null, null, null, null]);
  });

  it("refuses itself, a missing payee or a transfer or YNAB's own payee as the replacement", () => {
    const refusal = (replacementPayeeId: string) =>
      runAction(deletePayee, used(), { payeeId: amzn, replacementPayeeId });
    expect(refusal(amzn)).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(refusal(uuid(99))).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    expect(refusal(uuid(4))).toMatchObject({ ok: false, error: { code: "payee.system" } });
    expect(refusal(uuid(6))).toMatchObject({ ok: false, error: { code: "payee.system" } });
  });

  it("combines payees into a kept one: every use and rule moves, the others go (US3-AS7, L-108)", () => {
    const state = after(combinePayees, { payeeIds: [amazon, shop, amzn], keptPayeeId: amazon });
    expect(uses(state)).toEqual([amazon, amazon, amazon, amazon, amazon]);
    expect(state.transactions.find((t) => t.id === uuid(81))?.payeeId).toBe(amazon);
    expect(
      state.payees.filter((p) => p.kind === "standard" && p.transferAccountId === null),
    ).toEqual([expect.objectContaining({ id: amazon })]);
    expect(state.payeeRenameRules.map((r) => [r.id, r.payeeId, r.operandKey])).toEqual([
      [uuid(90), amazon, "amzn"],
      [uuid(92), amazon, "amzn mktp"],
    ]);
  });

  it("combines payees under a new name (US3-AS7)", () => {
    const state = after(combinePayees, {
      payeeIds: [amazon, shop, amzn],
      newPayee: { id: uuid(95), name: "Amazon.com" },
    });
    expect(uses(state)).toEqual([uuid(95), uuid(95), uuid(95), uuid(95), uuid(95)]);
    expect(
      state.payees.filter((p) => p.kind === "standard" && p.transferAccountId === null),
    ).toEqual([
      expect.objectContaining({ id: uuid(95), name: "Amazon.com", renameOnImport: true }),
    ]);
    expect(new Set(state.payeeRenameRules.map((r) => r.payeeId))).toEqual(new Set([uuid(95)]));
  });

  it("refuses a transfer or YNAB's own payee among them, and a kept payee not among them", () => {
    const combine = (raw: Record<string, unknown>) =>
      runAction(combinePayees, used(), raw as never);
    expect(combine({ payeeIds: [amazon, uuid(4)], keptPayeeId: amazon })).toMatchObject({
      ok: false,
      error: { code: "payee.system" },
    });
    expect(combine({ payeeIds: [amazon, uuid(6)], keptPayeeId: amazon })).toMatchObject({
      ok: false,
      error: { code: "payee.system" },
    });
    expect(combine({ payeeIds: [amazon, shop], keptPayeeId: amzn })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(combine({ payeeIds: [amazon, shop] })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(
      combine({
        payeeIds: [amazon, shop],
        keptPayeeId: amazon,
        newPayee: { id: uuid(95), name: "A" },
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(combine({ payeeIds: [amazon, amazon], keptPayeeId: amazon })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(combine({ payeeIds: [amazon, shop], newPayee: { id: amzn, name: "A" } })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
  });
});

describe("a payee's default category (US3-AS9, FR-013, research R6, L-109)", () => {
  const checking = uuid(100);
  const food = uuid(101);
  const home = uuid(102);
  const grocer = uuid(103);
  const start = (categorization: "history" | "chosen" | "off" = "history"): PlanState => {
    const state = stateOf(
      planFacts("2026-11")
        .account(checking, "checking")
        .categoryNamed(food)
        .categoryNamed(home)
        .build(),
      "2026-12-21",
    );
    return {
      ...state,
      payees: [
        {
          id: grocer,
          planId: state.plan.id,
          name: "Grocer",
          transferAccountId: null,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization,
          defaultCategoryId: categorization === "chosen" ? home : null,
        },
      ],
    };
  };
  const step = (
    state: PlanState,
    action: typeof recordTransaction | typeof updateTransaction,
    raw: Record<string, unknown>,
  ): PlanState => {
    const result = runAction(action as typeof recordTransaction, state, raw as never);
    if (!result.ok) throw new Error(result.error.message);
    return applyChanges(state, result.changes);
  };
  let n = 110;
  const entered = (state: PlanState, fields: Record<string, unknown>): PlanState =>
    step(state, recordTransaction, {
      transactionId: uuid(n++),
      accountId: checking,
      date: "2026-12-10",
      amount: -1_000,
      payeeId: grocer,
      cleared: "uncleared",
      approved: true,
      ...fields,
    });
  const defaultOf = (state: PlanState) =>
    state.payees.find((p) => p.id === grocer)?.defaultCategoryId;

  it("is left by an unapproved entry, and set by it once approved (Lab L-133)", () => {
    const once = entered(start(), { categoryId: food });
    const pending = entered(once, { transactionId: uuid(140), categoryId: home, approved: false });
    expect(defaultOf(pending)).toBe(food);
    const approval = runAction(approveTransactions, pending, { transactionIds: [uuid(140)] });
    expect(approval.ok && defaultOf(applyChanges(pending, approval.changes))).toBe(home);
  });

  it("follows the transaction entered last with a category, whatever its date", () => {
    const later = entered(start(), { date: "2026-12-10", categoryId: food });
    expect(defaultOf(entered(later, { date: "2026-12-01", categoryId: home }))).toBe(home);
  });

  it("follows an edit", () => {
    const once = entered(start(), { transactionId: uuid(150), categoryId: food });
    const edited = step(once, updateTransaction, { transactionId: uuid(150), categoryId: home });
    expect(defaultOf(edited)).toBe(home);
  });

  it("counts Ready to Assign", () => {
    const rta = uuid(104);
    const state = start();
    const withRta = {
      ...state,
      categories: state.categories.map((c) =>
        c.kind === "readyToAssignInflow" ? { ...c, id: rta } : c,
      ),
    };
    expect(defaultOf(entered(withRta, { amount: 5_000, categoryId: rta }))).toBe(rta);
  });

  it("is left by a split and by an uncategorised entry", () => {
    const once = entered(start(), { categoryId: food });
    const split = entered(once, {
      amount: -3_000,
      categoryId: null,
      subtransactions: [
        { subtransactionId: uuid(160), amount: -1_000, categoryId: home },
        { subtransactionId: uuid(161), amount: -2_000, categoryId: home },
      ],
    });
    expect(defaultOf(split)).toBe(food);
    const none = entered(once, { transactionId: uuid(162), categoryId: null });
    expect(defaultOf(none)).toBe(food);
    expect(none.transactions.find((t) => t.id === uuid(162))?.categoryId).toBeNull();
  });

  it("fills in a new transaction without a category, entered or imported", () => {
    const once = entered(start(), { categoryId: food });
    const next = entered(once, { transactionId: uuid(170) });
    expect(next.transactions.find((t) => t.id === uuid(170))?.categoryId).toBe(food);
    const imported = runAction(importTransactions, once, {
      accountId: checking,
      includeBeforeReconciled: false,
      rows: [
        {
          transactionId: uuid(171),
          payeeId: uuid(172),
          date: "2026-12-12",
          amount: -2_500,
          payeeText: "GROCER",
        },
      ],
    });
    const after = imported.ok ? applyChanges(once, imported.changes) : once;
    expect(after.transactions.find((t) => t.id === uuid(171))?.categoryId).toBe(food);
  });

  it("is left by an import's categorised rows, whose later rows take the default from before it (Lab L-133)", () => {
    const fresh = start();
    const before = defaultOf(fresh);
    const two = runAction(importTransactions, fresh, {
      accountId: checking,
      includeBeforeReconciled: false,
      rows: [
        { categoryId: food, amount: -1_000 },
        { categoryId: home, amount: -2_000 },
      ].map((row, i) => ({
        transactionId: uuid(190 + i),
        payeeId: uuid(195),
        date: "2026-12-12",
        payeeText: "Grocer",
        importId: `api-${String(i)}`,
        ...row,
      })),
    });
    expect(two.ok && defaultOf(applyChanges(fresh, two.changes))).toBe(before);
    const once = entered(start(), { categoryId: food });
    const result = runAction(importTransactions, once, {
      accountId: checking,
      includeBeforeReconciled: false,
      // Amounts no entry matches: a matched row keeps its entry's category.
      rows: [{ categoryId: home, amount: -3_000 }, { amount: -4_000 }].map((row, i) => ({
        transactionId: uuid(196 + i),
        payeeId: uuid(198),
        date: "2026-12-12",
        payeeText: "Grocer",
        importId: `api-l133-${String(i)}`,
        ...row,
      })),
    });
    if (!result.ok) throw new Error(result.error.message);
    const after = applyChanges(once, result.changes);
    expect(after.transactions.find((t) => t.id === uuid(197))?.categoryId).toBe(food);
    expect(defaultOf(after)).toBe(food);
  });

  it("keeps a chosen category through later entries, and after returning to history until the next", () => {
    const chosen = entered(start("chosen"), { categoryId: food });
    expect(defaultOf(chosen)).toBe(home);
    const result = runAction(setPayeeCategorization, chosen, {
      payeeId: grocer,
      categorization: "history",
    });
    const back = result.ok ? applyChanges(chosen, result.changes) : chosen;
    expect(defaultOf(back)).toBe(home);
    expect(defaultOf(entered(back, { categoryId: food }))).toBe(food);
  });

  it("leaves a tracking account's new transactions uncategorised, entered or imported (review F1)", () => {
    const house = uuid(185);
    const once = entered(start(), { categoryId: food });
    const tracking = applyChanges(once, [
      {
        op: "insert",
        type: "Account",
        row: { ...once.accounts[0], id: house, name: "House", type: "otherAsset" } as never,
      },
    ]);
    const next = entered(tracking, { transactionId: uuid(186), accountId: house });
    expect(next.transactions.find((t) => t.id === uuid(186))?.categoryId).toBeNull();
    const imported = runAction(importTransactions, tracking, {
      accountId: house,
      includeBeforeReconciled: false,
      rows: [
        {
          transactionId: uuid(187),
          payeeId: uuid(188),
          date: "2026-12-12",
          amount: -2_500,
          payeeText: "GROCER",
        },
      ],
    });
    expect(imported).toMatchObject({ ok: true });
  });

  it("follows its category's deletion to the replacement, or to none (review F2)", () => {
    const deleted = (state: PlanState, categoryId: string, reassignTo?: string) => {
      const result = runAction(deleteCategory, state, {
        categoryId,
        movementIds: [],
        movedAt: "2026-12-21T10:00:00.000Z",
        ...(reassignTo === undefined ? {} : { reassignTo }),
      });
      if (!result.ok) throw new Error(result.error.message);
      return applyChanges(state, result.changes);
    };
    const moved = deleted(entered(start(), { categoryId: food }), food, home);
    expect(defaultOf(moved)).toBe(home);
    expect(entered(moved, { transactionId: uuid(189) }).transactions.at(-1)?.categoryId).toBe(home);
    // A chosen category no transaction uses can go without a replacement.
    const none = deleted(start("chosen"), home);
    expect(defaultOf(none)).toBeNull();
    expect(entered(none, { transactionId: uuid(189) }).transactions.at(-1)?.categoryId).toBeNull();
  });

  it("leaves new transactions uncategorised when off", () => {
    const off = {
      ...start("off"),
      payees: start("off").payees.map((p) => ({ ...p, defaultCategoryId: food })),
    };
    const next = entered(off, { transactionId: uuid(180) });
    expect(next.transactions.find((t) => t.id === uuid(180))?.categoryId).toBeNull();
  });

  it("sets a chosen category, which needs one, and refuses transfer and YNAB's own payees", () => {
    expect(
      runAction(setPayeeCategorization, start(), {
        payeeId: grocer,
        categorization: "chosen",
        categoryId: food,
      }),
    ).toMatchObject({
      ok: true,
      changes: [{ type: "Payee", row: { categorization: "chosen", defaultCategoryId: food } }],
    });
    expect(
      runAction(setPayeeCategorization, start(), { payeeId: grocer, categorization: "chosen" }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(
      runAction(setPayeeCategorization, withPayees(), { payeeId: uuid(4), categorization: "off" }),
    ).toMatchObject({ ok: false, error: { code: "payee.system" } });
  });

  it("refuses a chosen category no transaction could take: deleted, or a system one", () => {
    const state = start();
    const gone = {
      ...state,
      categories: state.categories.map((c) => (c.id === food ? { ...c, deleted: true } : c)),
    };
    expect(
      runAction(setPayeeCategorization, gone, {
        payeeId: grocer,
        categorization: "chosen",
        categoryId: food,
      }),
    ).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    const payment = {
      ...state,
      categories: state.categories.map((c) =>
        c.id === home ? { ...c, kind: "creditCardPayment" as const } : c,
      ),
    };
    expect(
      runAction(setPayeeCategorization, payment, {
        payeeId: grocer,
        categorization: "chosen",
        categoryId: home,
      }),
    ).toMatchObject({ ok: false, error: { code: "category.system" } });
  });
});
