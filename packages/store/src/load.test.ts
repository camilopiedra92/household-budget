import { describe, expect, it } from "vitest";
import { freshDatabase } from "./testing.ts";
import { loadPlanFacts } from "./load.ts";
import { ids, seedPlan } from "./test-fixtures.ts";

async function seedFacts(
  client: Awaited<ReturnType<typeof freshDatabase>>["client"],
  planId: string,
  n: number,
) {
  const id = (k: number) => `0195c5a0-0000-7000-8${String(n)}00-${String(k).padStart(12, "0")}`;
  await client.query(
    `insert into category_groups (id, plan_id, name, hidden, sort_order, kind, deleted) values ($1, $2, 'Internal', false, 0, 'internal', false)`,
    [id(1), planId],
  );
  await client.query(
    `insert into categories (id, plan_id, group_id, name, hidden, sort_order, kind, deleted) values
       ($1, $3, $2, 'Inflow: Ready to Assign', false, 0, 'readyToAssignInflow', false),
       ($4, $3, $2, 'Uncategorized', false, 1, 'uncategorized', false)`,
    [id(2), id(1), planId, id(3)],
  );
  await client.query(
    `insert into accounts (id, plan_id, name, type, closed) values ($1, $2, 'Checking', 'checking', false)`,
    [id(4), planId],
  );
  await client.query(
    `insert into transactions (id, plan_id, account_id, date, amount, category_id, cleared, approved)
     values ($1, $2, $3, '2026-12-01', 1000000, $4, 'cleared', true)`,
    [id(5), planId, id(4), id(2)],
  );
  await client.query(
    `insert into assignments (plan_id, category_id, month, amount) values ($1, $2, '2026-12', 500000)`,
    [planId, id(2)],
  );
}

describe("loading a plan's facts (FR-004)", () => {
  it("returns only the plan's own facts, typed and validated", async () => {
    const { client, db } = await freshDatabase();
    await seedPlan(client, ids.plan);
    await seedPlan(client, ids.otherPlan);
    await seedFacts(client, ids.plan, 1);
    await seedFacts(client, ids.otherPlan, 2);
    const facts = await loadPlanFacts(db, ids.plan);
    expect(facts.plan.id).toBe(ids.plan);
    expect(facts.accounts.map((a) => a.planId)).toEqual([ids.plan]);
    expect(facts.categories).toHaveLength(2);
    expect(facts.transactions).toEqual([
      expect.objectContaining({ planId: ids.plan, amount: 1_000_000, date: "2026-12-01" }),
    ]);
    expect(facts.assignments).toEqual([
      expect.objectContaining({ month: "2026-12", amount: 500_000 }),
    ]);
  });

  it("loads an empty plan with its system categories", async () => {
    const { client, db } = await freshDatabase();
    await seedPlan(client, ids.plan);
    await seedFacts(client, ids.plan, 1);
    await client.exec("delete from assignments; delete from transactions; delete from accounts");
    const facts = await loadPlanFacts(db, ids.plan);
    expect(facts.transactions).toEqual([]);
    expect(facts.categories.map((c) => c.kind).sort()).toEqual([
      "readyToAssignInflow",
      "uncategorized",
    ]);
  });
});
