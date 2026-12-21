import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { createAccount } from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import {
  removePayeeRenameRule,
  setPayeeRenameRule,
  setRenameOnImport,
  upsertPayee,
} from "./payees.ts";
import { applyChanges } from "./apply-changes.ts";
import { importTransactions } from "./imports.ts";
import { updateTransaction } from "./transactions.ts";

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
      changes: [{}, { type: "Payee", row: { kind: "standard" } }],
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

  it("keeps a payee's role when it is renamed", () => {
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
        },
      ],
    };
    expect(runAction(upsertPayee, state, { payeeId: payee, name: "Opening" })).toMatchObject({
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
