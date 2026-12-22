import { describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { defineAction, plannedAction, runAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";

interface State {
  readonly names: readonly string[];
}

const rename = (
  apply = vi.fn(() => [{ op: "update" as const, type: "Payee" as const, row: {} }]),
) =>
  defineAction({
    name: "renamePayee",
    input: z.object({ name: z.string().min(1) }),
    preconditions: (state: State, input) =>
      state.names.includes(input.name)
        ? { code: "ref.missing" as const, message: `${input.name} already exists` }
        : null,
    apply,
  });

describe("an Action whose check is making its changes", () => {
  const change: FactChange = { op: "update", type: "Payee", row: {} };
  const planned = (made: readonly FactChange[] | ActionError) => {
    const plan = vi.fn(() => made);
    return { plan, action: plannedAction({ name: "importRows", input: z.object({}), plan }) };
  };

  it("makes them once", () => {
    const { plan, action } = planned([change]);
    expect(runAction(action, {}, {})).toEqual({ ok: true, changes: [change] });
    expect(plan).toHaveBeenCalledTimes(1);
  });

  it("refuses with the plan's error, and checks and applies on its own for a caller that folds it", () => {
    const error: ActionError = { code: "ref.missing", message: "no such row" };
    const { action } = planned(error);
    expect(runAction(action, {}, {})).toEqual({ ok: false, error });
    expect(action.preconditions({}, {})).toEqual(error);
    expect(() => action.apply({}, {})).toThrow("no such row");
    expect(planned([change]).action.apply({}, {})).toEqual([change]);
  });
});

describe("Action machinery (FR-019, contracts/actions.md)", () => {
  it("returns an input error and no changes when the input does not validate", () => {
    const result = runAction(rename(), { names: [] }, { name: "" });
    expect(result).toMatchObject({ ok: false, error: { code: "input.invalid" } });
    expect(result).not.toHaveProperty("changes");
  });

  it("returns the precondition's code and no changes when a precondition fails", () => {
    const result = runAction(rename(), { names: ["Netflix"] }, { name: "Netflix" });
    expect(result).toEqual({
      ok: false,
      error: { code: "ref.missing", message: "Netflix already exists" },
    });
  });

  it("runs apply only after every precondition passes", () => {
    const apply = vi.fn(() => [{ op: "update" as const, type: "Payee" as const, row: {} }]);
    runAction(rename(apply), { names: ["Netflix"] }, { name: "Netflix" });
    expect(apply).not.toHaveBeenCalled();
    const result = runAction(rename(apply), { names: [] }, { name: "Spotify" });
    expect(apply).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: true, changes: [{ op: "update", type: "Payee" }] });
  });
});
