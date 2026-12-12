import { describe, expect, it } from "vitest";
import { runAction } from "./define.ts";
import { createPlan } from "./plan.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const input = (n: number, overrides: Record<string, unknown> = {}) => ({
  planId: uuid(n * 10 + 1),
  ownerId: uuid(1),
  name: "Home",
  currency: "COP",
  timeZone: "America/Bogota",
  firstMonth: "2026-12",
  dateFormat: "DD/MM/YYYY",
  internalGroupId: uuid(n * 10 + 2),
  readyToAssignCategoryId: uuid(n * 10 + 3),
  uncategorizedCategoryId: uuid(n * 10 + 4),
  ...overrides,
});

describe("createPlan (FR-001, FR-002, data-model Plan)", () => {
  it("creates the plan, its internal group and exactly one Ready to Assign and one Uncategorized category", () => {
    const result = runAction(createPlan, null, input(1));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const kinds = result.changes.flatMap((c) =>
      c.op === "insert" && c.type === "Category" ? [c.row["kind"]] : [],
    );
    expect(kinds.sort()).toEqual(["readyToAssignInflow", "uncategorized"]);
    expect(result.changes.filter((c) => c.type === "CategoryGroup")).toHaveLength(1);
    expect(result.changes.filter((c) => c.type === "Plan")).toHaveLength(1);
  });

  it("lets one person own any number of plans (FR-001)", () => {
    expect(runAction(createPlan, null, input(1)).ok).toBe(true);
    expect(runAction(createPlan, null, input(2, { currency: "EUR" })).ok).toBe(true);
  });

  it("defaults the decimal places to the currency's ISO 4217 minor unit", () => {
    const decimalsOf = (currency: string) => {
      const result = runAction(createPlan, null, input(1, { currency }));
      const plan = result.ok ? result.changes.find((c) => c.type === "Plan") : undefined;
      return plan?.op === "insert" ? plan.row["currencyDecimals"] : undefined;
    };
    expect(decimalsOf("USD")).toBe(2);
    expect(decimalsOf("JPY")).toBe(0);
    expect(decimalsOf("KWD")).toBe(3);
  });

  it("accepts fewer decimal places than the currency's and refuses a count outside 0–3 (FR-002)", () => {
    expect(runAction(createPlan, null, input(1, { currencyDecimals: 0 })).ok).toBe(true);
    expect(runAction(createPlan, null, input(1, { currencyDecimals: 4 }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("refuses an unknown time zone or currency", () => {
    expect(runAction(createPlan, null, input(1, { timeZone: "Mars/Olympus" }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    expect(runAction(createPlan, null, input(1, { currency: "XYZ" }))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });
});
