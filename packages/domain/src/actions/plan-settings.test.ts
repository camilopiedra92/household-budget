import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { runAction } from "./define.ts";
import { setMonthNote, updatePlanSettings } from "./plan.ts";

const base = (): PlanState => {
  const s = stateOf(planFacts().build(), "2026-12-12");
  return {
    ...s,
    plan: { ...s.plan, flagNames: { red: "Urgent" } },
    monthNotes: [{ planId: "plan", month: "2026-11" as never, note: "Bonus" }],
  };
};

describe("updatePlanSettings (FR-017a, FR-002)", () => {
  it("sets a flag name per colour, keeping the others; null clears one", () => {
    expect(runAction(updatePlanSettings, base(), { flagNames: { blue: "Shared" } })).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Plan",
          row: { id: "plan", flagNames: { red: "Urgent", blue: "Shared" } },
        },
      ],
    });
    expect(runAction(updatePlanSettings, base(), { flagNames: { red: null } })).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Plan", row: { id: "plan", flagNames: {} } }],
    });
  });

  it("changes the date format and writes only what changed", () => {
    const s = base();
    expect(
      runAction(updatePlanSettings, s, {
        dateFormat: "DD/MM/YYYY",
        currencyFormat: s.plan.currencyFormat,
      }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Plan", row: { id: "plan", dateFormat: "DD/MM/YYYY" } }],
    });
    expect(runAction(updatePlanSettings, s, { dateFormat: s.plan.dateFormat })).toEqual({
      ok: true,
      changes: [],
    });
  });

  it("never changes the currency or its decimal places (FR-002)", () => {
    expect(runAction(updatePlanSettings, base(), { currency: "USD" })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(updatePlanSettings, base(), { currencyDecimals: 0 })).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});

describe("setMonthNote (FR-017a)", () => {
  it("inserts, updates, and removes the note when it is emptied", () => {
    expect(runAction(setMonthNote, base(), { month: "2026-12", note: "Trip" })).toEqual({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "MonthNote",
          row: { planId: "plan", month: "2026-12", note: "Trip" },
        },
      ],
    });
    expect(runAction(setMonthNote, base(), { month: "2026-11", note: "Bonus paid" })).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "MonthNote",
          row: { planId: "plan", month: "2026-11", note: "Bonus paid" },
        },
      ],
    });
    expect(runAction(setMonthNote, base(), { month: "2026-11", note: "" })).toEqual({
      ok: true,
      changes: [{ op: "delete", type: "MonthNote", key: { planId: "plan", month: "2026-11" } }],
    });
    expect(runAction(setMonthNote, base(), { month: "2026-12", note: "" })).toEqual({
      ok: true,
      changes: [],
    });
  });
});
