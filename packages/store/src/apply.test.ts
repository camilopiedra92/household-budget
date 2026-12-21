import { defineAction, yearMonth, type FactChange } from "@ynab-v2/domain";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { applyAction, applyBatch, batchItem, type Envelope, type Transaction } from "./apply.ts";
import { freshDatabase } from "./testing.ts";
import { ids, seedPlan } from "./test-fixtures.ts";

// A minimal Action over MonthNote, enough to exercise the machinery; refuses the note "no".
interface NoteState {
  readonly existing: string | null;
}
const setNote = defineAction({
  name: "setNote",
  input: z.object({ month: z.string(), note: z.string() }),
  preconditions: (_state: NoteState, input) =>
    input.note === "no" ? { code: "ref.missing" as const, message: "refused for the test" } : null,
  apply: (state, input): FactChange[] => {
    const row = { planId: ids.plan, month: yearMonth(input.month), note: input.note };
    return [
      state.existing === null
        ? { op: "insert", type: "MonthNote", row }
        : { op: "update", type: "MonthNote", row },
    ];
  },
});
const loadNote = async (tx: Transaction, envelope: Envelope): Promise<NoteState> => {
  const { month } = envelope.input as { month: string };
  const rows = await tx.execute<{ note: string }>(
    sql`select note from month_notes where plan_id = ${ids.plan} and month = ${month}`,
  );
  return { existing: rows.rows[0]?.note ?? null };
};

const envelope = (operationId: string, note: string, month = "2026-12"): Envelope => ({
  operationId,
  planId: ids.plan,
  actor: ids.person,
  input: { month, note },
});
const op = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

async function setup() {
  const database = await freshDatabase();
  await seedPlan(database.client);
  const count = async (table: string) =>
    Number(
      (await database.client.query<{ n: number }>(`select count(*)::int as n from ${table}`))
        .rows[0]?.n,
    );
  return { ...database, count };
}

describe("applying Actions (FR-019 to FR-024, research R9)", () => {
  it("stores nothing and writes no Operation when an Action is refused (FR-019)", async () => {
    const { db, count } = await setup();
    const result = await applyAction(db, setNote, loadNote, envelope(op(1), "no"));
    expect(result).toMatchObject({ ok: false, error: { code: "ref.missing" } });
    expect(await count("month_notes")).toBe(0);
    expect(await count("operations")).toBe(0);
  });

  it("applies the same operation id once and returns the first result (US4-AS5, FR-020)", async () => {
    const { db, client, count } = await setup();
    const first = await applyAction(db, setNote, loadNote, envelope(op(2), "Bonus"));
    const again = await applyAction(db, setNote, loadNote, envelope(op(2), "Bonus"));
    expect(again).toEqual(first);
    // The same id with another input is not a repeat: refused, as the IETF Idempotency-Key
    // draft asks (422 for a reused key), and nothing applied (review F2, 2026-12-12).
    const other = await applyAction(db, setNote, loadNote, envelope(op(2), "Different"));
    expect(other).toMatchObject({ ok: false, error: { code: "operation.reused" } });
    // Nor is it under another group: undo by group would miss it (review of US5, F4).
    const grouped = await applyAction(db, setNote, loadNote, {
      ...envelope(op(2), "Bonus"),
      groupId: op(90),
    });
    expect(grouped).toMatchObject({ ok: false, error: { code: "operation.reused" } });
    expect(await count("operations")).toBe(1);
    const note = await client.query<{ note: string }>("select note from month_notes");
    expect(note.rows).toEqual([{ note: "Bonus" }]);
  });

  it("records actor, input and the prior state of an updated row (FR-021)", async () => {
    const { db, client } = await setup();
    await applyAction(db, setNote, loadNote, envelope(op(3), "Before"));
    await applyAction(db, setNote, loadNote, envelope(op(4), "After"));
    const { rows } = await client.query<{ actor: string; input: unknown; changes: unknown }>(
      "select actor, input, changes from operations where id = $1",
      [op(4)],
    );
    expect(rows[0]).toMatchObject({
      actor: ids.person,
      input: { month: "2026-12", note: "After" },
      changes: [
        {
          op: "update",
          type: "MonthNote",
          row: { note: "After" },
          prior: { planId: ids.plan, month: "2026-12", note: "Before" },
        },
      ],
    });
  });

  it("leaves every table as before when the fifth Action of a batch fails (US2-AS5, FR-024)", async () => {
    const { db, count } = await setup();
    const batch = [1, 2, 3, 4].map((n) =>
      envelope(op(10 + n), `ok ${String(n)}`, `2026-0${String(n)}`),
    );
    const result = await applyBatch(
      db,
      [...batch, envelope(op(15), "no")].map((e) => batchItem(setNote, loadNote, e)),
    );
    expect(result).toMatchObject({ ok: false, index: 4, error: { code: "ref.missing" } });
    expect(await count("month_notes")).toBe(0);
    expect(await count("operations")).toBe(0);
  });

  it("serialises two batches on the same plan: the second sees the first committed (FR-021a)", async () => {
    // PGlite has one connection, so this proves ordering, not the row lock; the lock itself
    // (select … for update on the plan row) is exercised against managed Postgres in 002.
    const { db, client } = await setup();
    await Promise.all([
      applyBatch(db, [batchItem(setNote, loadNote, envelope(op(21), "A"))]),
      applyBatch(db, [batchItem(setNote, loadNote, envelope(op(22), "B"))]),
    ]);
    const { rows } = await client.query<{ changes: { op: string }[] }>(
      "select changes from operations order by applied_at, id",
    );
    expect(rows.map((r) => r.changes[0]?.op)).toEqual(["insert", "update"]);
  });
});

describe("a broken reference the Action did not check (US3 review F1)", () => {
  it("throws, so a missing precondition is never mistaken for a refusal", async () => {
    const { db } = await setup();
    const orphan = defineAction({
      name: "orphanNote",
      input: z.object({}),
      preconditions: () => null,
      apply: (): FactChange[] => [
        {
          op: "insert",
          type: "MonthNote",
          row: { planId: op(999), month: yearMonth("2026-12"), note: "x" },
        },
      ],
    });
    await expect(
      applyAction(db, orphan, () => Promise.resolve(null), {
        operationId: op(900),
        planId: ids.plan,
        actor: ids.person,
        input: {},
      }),
    ).rejects.toMatchObject({
      cause: { code: "23503", constraint: "month_notes_plan_id_fkey" },
    });
  });
});
