import { describe, expect, it } from "vitest";
import { runAction } from "./define.ts";
import { createPerson } from "./persons.ts";

const id = "0195c5a0-0000-7000-8000-000000000001";

describe("createPerson (data-model Person)", () => {
  it("creates a person with an id and a display name", () => {
    expect(runAction(createPerson, null, { personId: id, displayName: "Ana" })).toEqual({
      ok: true,
      changes: [{ op: "insert", type: "Person", row: { id, displayName: "Ana" } }],
    });
  });

  it("refuses an empty display name", () => {
    expect(runAction(createPerson, null, { personId: id, displayName: "" })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});
