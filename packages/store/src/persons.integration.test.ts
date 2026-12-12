import { createPerson, createPlan } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applyAction, applyBatch, batchItem } from "./apply.ts";
import { freshDatabase } from "./testing.ts";

/** Synthetic ids only (constitution VII). */
const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ana = uuid(1);
const none = () => Promise.resolve(null);

describe("a person, created by an Action on no plan (data-model Person, Operation)", () => {
  it("records the person and an operation that names no plan", async () => {
    const { db, client } = await freshDatabase();
    const result = await applyAction(db, createPerson, none, {
      operationId: uuid(100),
      planId: null,
      actor: ana,
      input: { personId: ana, displayName: "Ana" },
    });
    expect(result).toMatchObject({ ok: true });
    const { rows } = await client.query<{ plan_id: string | null; action: string }>(
      "select plan_id, action from operations",
    );
    expect(rows).toEqual([{ plan_id: null, action: "createPerson" }]);
  });

  it("refuses an id already taken", async () => {
    const { db } = await freshDatabase();
    const create = (op: number) =>
      applyAction(db, createPerson, none, {
        operationId: uuid(op),
        planId: null,
        actor: ana,
        input: { personId: ana, displayName: "Ana" },
      });
    await create(100);
    expect(await create(101)).toMatchObject({ ok: false, error: { code: "id.taken" } });
  });

  it("creates a person and a plan they own in one batch", async () => {
    const { db, client } = await freshDatabase();
    const planId = uuid(2);
    const result = await applyBatch(db, [
      batchItem(createPerson, none, {
        operationId: uuid(100),
        planId: null,
        actor: ana,
        input: { personId: ana, displayName: "Ana" },
      }),
      batchItem(createPlan, none, {
        operationId: uuid(101),
        planId,
        actor: ana,
        input: {
          planId,
          ownerId: ana,
          name: "Home",
          currency: "COP",
          timeZone: "America/Bogota",
          firstMonth: "2026-12",
          dateFormat: "DD/MM/YYYY",
          internalGroupId: uuid(3),
          readyToAssignCategoryId: uuid(4),
          uncategorizedCategoryId: uuid(5),
        },
      }),
    ]);
    expect(result).toMatchObject({ ok: true });
    const { rows } = await client.query<{ owner_id: string }>("select owner_id from plans");
    expect(rows).toEqual([{ owner_id: ana }]);
  });
});
