import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { createAccount } from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import { upsertPayee } from "./payees.ts";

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
        },
      ],
    };
    expect(runAction(upsertPayee, state, { payeeId: payee, name: "Opening" })).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Payee", row: { name: "Opening", kind: "startingBalance" } }],
    });
  });
});
