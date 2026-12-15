import { describe, expect, it } from "vitest";
import { scenarios, webRecipes } from "./scenarios.ts";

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

describe("web-app recipes of feature 002 (research R12)", () => {
  const all = [...scenarios.map((s) => s.id), ...webRecipes.map((r) => r.id)];
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  it("hold L-80 to L-101, each once, with ids unique across every lab scenario", () => {
    expect(new Set(all).size).toBe(all.length);
    const expected = Array.from({ length: 22 }, (_, i) => `L-${String(80 + i)}`);
    expect(webRecipes.map((r) => r.id)).toEqual(expected);
  });

  it("name their research row, run in the Lab plan only, and read something", () => {
    for (const recipe of webRecipes) {
      expect(recipe.question, recipe.id).toMatch(/\bR\d+\b/);
      expect(recipe.steps[0], recipe.id).toMatch(/^In the Lab plan/);
      expect(recipe.readings.length, recipe.id).toBeGreaterThan(0);
      expect(recipe.hypothesis.length, recipe.id).toBeGreaterThan(0);
      if (recipe.expected !== "pending") {
        // Once run, every reading is recorded and nothing else is.
        expect(Object.keys(recipe.expected).sort(), recipe.id).toEqual([...recipe.readings].sort());
      }
    }
  });

  it("carry no ids: the Lab plan's id comes from local-data/.env (constitution VII)", () => {
    for (const recipe of webRecipes) {
      const observed = recipe.expected === "pending" ? [] : Object.values(recipe.expected);
      const text = [
        recipe.question,
        recipe.hypothesis,
        ...recipe.steps,
        ...recipe.readings,
        ...observed,
      ].join(" ");
      expect(UUID.test(text), recipe.id).toBe(false);
    }
  });
});
