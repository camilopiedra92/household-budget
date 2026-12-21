import { describe, expect, it } from "vitest";
import { scenarios, selectScenarios, webRecipes } from "./scenarios.ts";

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

  it("hold L-80 to L-123 (features 002 and 003), each once, with ids unique across every lab scenario", () => {
    expect(new Set(all).size).toBe(all.length);
    const expected = Array.from({ length: 44 }, (_, i) => `L-${String(80 + i)}`);
    expect(webRecipes.map((r) => r.id)).toEqual(expected);
  });

  it("mark Fresh Start (L-116) as running only with the owner's approval at that moment, and nothing else", () => {
    const gated = webRecipes.filter((r) => r.ownerApproval !== undefined).map((r) => r.id);
    expect(gated).toEqual(["L-116"]);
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

describe("choosing what `pnpm ynab-lab` runs (owner's list 7, feature 002 close)", () => {
  it("runs every API scenario when no id is named", () => {
    expect(selectScenarios([])).toEqual({ ok: true, scenarios });
  });

  it("runs the API scenarios named, in the order they are held", () => {
    const [first, second] = scenarios;
    if (first === undefined || second === undefined) throw new Error("two scenarios");
    expect(selectScenarios([second.id, first.id])).toEqual({
      ok: true,
      scenarios: [first, second],
    });
  });

  it("refuses a web recipe, which is done by hand in the web app, and an unknown id", () => {
    expect(selectScenarios(["L-80", "L-999"])).toEqual({
      ok: false,
      refused: [
        "L-80 is a web-app recipe: it is done by hand in YNAB's web app, in the Lab plan",
        "L-999 is no lab scenario",
      ],
    });
  });
});
