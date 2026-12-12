import { describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { defineAction, runAction } from "./define.ts";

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
