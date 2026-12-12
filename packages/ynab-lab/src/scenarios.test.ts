import { describe, expect, it } from "vitest";
import { scenarios } from "./scenarios.ts";

describe("lab scenarios are well formed", () => {
  it("have unique ids", () => {
    const ids = scenarios.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only use categories they declare, and only expect what they read", () => {
    for (const scenario of scenarios) {
      const declared = new Set(scenario.categories);
      for (const step of scenario.steps) {
        const named = [
          "category" in step ? step.category : undefined,
          ...("splits" in step ? (step.splits ?? []).map((s) => s.category) : []),
        ];
        for (const ref of named) {
          if (typeof ref === "string")
            expect(declared.has(ref), `${scenario.id} ${ref}`).toBe(true);
        }
      }
      if (scenario.expected !== "pending") {
        const labels = new Set(scenario.readings.map((r) => r.label));
        for (const label of Object.keys(scenario.expected)) {
          expect(labels.has(label), `${scenario.id} ${label}`).toBe(true);
        }
      }
    }
  });
});
