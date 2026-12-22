import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import * as domain from "../index.ts";
import type { PlanState } from "../ontology/objects.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges } from "./apply-changes.ts";
import { runAction, type Action, type FactChange } from "./define.ts";
import { addMember, deletePlan, removeMember, restorePlan, transferPlanOwnership } from "./plan.ts";
import { undoOperation } from "./undo.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [ana, ben, cal] = [uuid(1), uuid(2), uuid(3)];
const at = "2026-12-20T10:00:00.000Z";

/** Ana owns the plan, Ben is a member and Cal is neither. */
const plan = (): PlanState => {
  const facts = planFacts("2026-12")
    .account("cash", "cash")
    .transaction("cash", "2026-12-01", 31_000, "rta")
    .build();
  return {
    ...stateOf({ ...facts, plan: { ...facts.plan, ownerId: ana } }, "2026-12-20", ana),
    members: [{ planId: "plan", personId: ben }],
  };
};
const as = (state: PlanState, actor: string): PlanState => ({ ...state, actor });
const code = <I>(action: Action<PlanState, I>, state: PlanState, input: unknown) => {
  const result = runAction(action, state, input);
  return result.ok ? "ok" : result.error.code;
};
const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
  const result = runAction(action, state, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
  return applyChanges(state, result.changes);
};
/** What undoing a step its actor just took answers. */
const undoOf = (state: PlanState, action: string, changes: readonly FactChange[] = []) => {
  const operation = { id: uuid(90), action, actor: ana, groupId: null, undoes: null, changes };
  const result = runAction(
    undoOperation,
    { ...as(state, ana), history: [operation] },
    { target: uuid(90), at },
  );
  return result.ok ? "ok" : result.error.code;
};

type AnyAction = Action<PlanState, unknown>;
const isAction = (value: unknown): value is AnyAction =>
  typeof value === "object" && value !== null && "preconditions" in value && "apply" in value;
/** Every Action a plan has: createPlan and createPerson run on none. */
const planActions = (Object.values(domain) as unknown[])
  .filter(isAction)
  .filter((a) => a.name !== "createPlan" && a.name !== "createPerson");

describe("deleting a plan and bringing it back (feature 004, US4, FR-010, FR-011, YR-95)", () => {
  it("is the owner's alone, a migration's neither (US4-AS1)", () => {
    for (const actor of [ben, cal, migrationActor(ana)]) {
      expect(code(deletePlan, as(plan(), actor), { at }), actor).toBe("plan.notOwner");
    }
    const deleted = step(plan(), deletePlan, { at });
    expect(code(restorePlan, as(deleted, ben), {})).toBe("plan.notOwner");
  });

  it("refuses every other Action on a deleted plan, before reading its input (US4-AS2)", () => {
    const deleted = step(plan(), deletePlan, { at });
    expect(deleted.planDeletion).toEqual({ planId: "plan", deletedAt: at });
    expect(planActions.length).toBeGreaterThan(50);
    const answers = planActions
      .filter((a) => a.name !== "restorePlan")
      .map((a) => [a.name, code(a, deleted, null)]);
    expect(answers.filter(([, answer]) => answer !== "plan.deleted")).toEqual([]);
  });

  it("restores every fact as it was, and refuses to restore a live plan (US4-AS3)", () => {
    const before = plan();
    const deleted = step(before, deletePlan, { at });
    expect({ ...deleted, planDeletion: null }).toEqual(before);
    expect(step(deleted, restorePlan, {})).toEqual(before);
    expect(code(restorePlan, before, {})).toBe("input.invalid");
  });
});

describe("handing a plan over (feature 004, US4, FR-012, research R9)", () => {
  it("makes a member the owner and the former owner a member (US4-AS4)", () => {
    const before = plan();
    const after = step(before, transferPlanOwnership, { personId: ben });
    expect(after.plan).toEqual({ ...before.plan, ownerId: ben });
    expect(after.members).toEqual([{ planId: "plan", personId: ana }]);
    const freshStart = planActions.find((a) => a.name === "freshStart");
    if (freshStart === undefined) throw new Error("freshStart is not exported");
    const fresh = { newPlanId: uuid(50), name: "New", ids: {}, startingBalanceIds: {} };
    const ownerOnly: [AnyAction, unknown, string][] = [
      [deletePlan as AnyAction, { at }, "plan.notOwner"],
      [transferPlanOwnership as AnyAction, { personId: ana }, "plan.notOwner"],
      [addMember as AnyAction, { personId: cal }, "membership.notOwner"],
      [removeMember as AnyAction, { personId: ana }, "membership.notOwner"],
      [freshStart, { ...fresh, startingBalancePayeeId: uuid(51) }, "plan.notOwner"],
    ];
    for (const [action, input, refusal] of ownerOnly) {
      expect(code(action, as(after, ana), input), action.name).toBe(refusal);
      expect(code(action, as(after, ben), input), action.name).not.toBe(refusal);
    }
  });

  it("refuses a person outside the plan, the present owner, and anyone but the owner (US4-AS5)", () => {
    expect(code(transferPlanOwnership, plan(), { personId: cal })).toBe("ref.missing");
    expect(code(transferPlanOwnership, plan(), { personId: ana })).toBe("input.invalid");
    expect(code(transferPlanOwnership, as(plan(), ben), { personId: ben })).toBe("plan.notOwner");
  });
});

it("undoes none of the three steps (feature 004, FR-013)", () => {
  for (const action of ["deletePlan", "restorePlan", "transferPlanOwnership"]) {
    expect(undoOf(plan(), action), action).toBe("undo.unsupported");
  }
});
