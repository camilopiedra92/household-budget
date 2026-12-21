import { describe, expect, it } from "vitest";
import { runAction } from "./define.ts";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { addMember, createPlan, openMonth, removeMember } from "./plan.ts";

/** A field of any inserted row, whatever its type. */
const field = (row: Readonly<Record<string, unknown>>, name: string): unknown => row[name];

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
      c.op === "insert" && c.type === "Category" ? [c.row.kind] : [],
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
      return plan?.op === "insert" ? field(plan.row, "currencyDecimals") : undefined;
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

describe("months open (YR-36)", () => {
  it("opens a new plan through its first month", () => {
    const result = runAction(createPlan, null, input(1));
    const plan = result.ok ? result.changes.find((c) => c.type === "Plan") : undefined;
    expect(plan?.op === "insert" && field(plan.row, "lastMonth")).toBe("2026-12");
  });

  it("carries YNAB's last month for a migration: forward only, never back (L-48)", () => {
    const state = stateOf(
      planFacts("2026-01").lastMonth("2026-05").build(),
      "2026-12-12",
      "migration:ynab:person-1",
    );
    expect(runAction(openMonth, state, { month: "2026-07" })).toEqual({
      ok: true,
      changes: [{ op: "update", type: "Plan", row: { id: "plan", lastMonth: "2026-07" } }],
    });
    expect(runAction(openMonth, state, { month: "2026-03" })).toEqual({ ok: true, changes: [] });
  });

  it("is refused to anyone but the migration: in YNAB only an assignment opens a month (L-47)", () => {
    const state = stateOf(planFacts("2026-01").build(), "2026-12-12");
    const result = runAction(openMonth, state, { month: "2026-07" });
    expect(result.ok ? null : result.error.code).toBe("actor.migrationOnly");
  });
});

describe("membership (FR-003, US3, data-model PlanMember)", () => {
  const owner = uuid(1);
  const friend = uuid(900);
  const built = planFacts("2026-12").build();
  const facts = { ...built, plan: { ...built.plan, ownerId: owner } };
  const as = (actor: string, members: readonly string[] = []) => ({
    ...stateOf(facts, "2026-12-12", actor),
    members: members.map((personId) => ({ planId: facts.plan.id, personId })),
  });

  it("lets the owner add a member to this plan only (US3-AS2)", () => {
    expect(runAction(addMember, as(owner), { personId: friend })).toEqual({
      ok: true,
      changes: [
        { op: "insert", type: "PlanMember", row: { planId: facts.plan.id, personId: friend } },
      ],
    });
  });

  it("lets the owner remove a member", () => {
    expect(runAction(removeMember, as(owner, [friend]), { personId: friend })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "PlanMember", key: { planId: facts.plan.id, personId: friend } },
      ],
    });
  });

  it("refuses a member who is not the owner (US3-AS3)", () => {
    for (const [action, members] of [
      [addMember, [friend]],
      [removeMember, [friend]],
    ] as const) {
      expect(runAction(action, as(friend, members), { personId: uuid(901) })).toMatchObject({
        ok: false,
        error: { code: "membership.notOwner" },
      });
    }
  });

  it("refuses removing someone who is not a member, the owner included", () => {
    for (const personId of [friend, owner]) {
      expect(runAction(removeMember, as(owner), { personId })).toMatchObject({
        ok: false,
        error: { code: "ref.missing" },
      });
    }
  });

  it("refuses adding a member twice, or the owner, who is in the plan already", () => {
    expect(runAction(addMember, as(owner, [friend]), { personId: friend })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
    expect(runAction(addMember, as(owner), { personId: owner })).toMatchObject({
      ok: false,
      error: { code: "id.taken" },
    });
  });
});
