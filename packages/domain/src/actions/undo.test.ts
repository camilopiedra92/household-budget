import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges, rowAt } from "./apply-changes.ts";
import { assign } from "./assignments.ts";
import { createAccount, deleteAccount, updateAccount } from "./accounts.ts";
import { applyAutoAssign } from "./auto-assign.ts";
import { runAction, type Action, type FactChange } from "./define.ts";
import { importTransactions, rejectTransactions } from "./imports.ts";
import { addMember } from "./plan.ts";
import { deleteTransaction, recordTransaction, updateTransaction } from "./transactions.ts";
import { redoOperation, undoOperation, type RecordedChange, type UndoState } from "./undo.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const checking = uuid(1);
const food = uuid(2);
const at = "2026-12-21T10:00:00.000Z";

/** A plan with checking, Food holding 20 of 1,000 come in; no history yet. Synthetic. */
function plan(actor = "person-1"): UndoState {
  const facts = planFacts("2026-12")
    .account(checking, "checking")
    .categoryNamed(food)
    .target(food, { amount: 100_000 })
    .transaction(checking, "2026-12-01", 1_000_000, "rta")
    .assign(food, "2026-12", 20_000)
    .build();
  return { ...stateOf(facts, "2026-12-21", actor), history: [] };
}

/** Each change with the row it replaced, as the store records it (FR-021). */
function recorded(state: UndoState, changes: readonly FactChange[]): RecordedChange[] {
  let now = state;
  return changes.map((change) => {
    const prior =
      change.op === "insert"
        ? undefined
        : rowAt(now, change.type, change.op === "delete" ? change.key : change.row);
    now = applyChanges(now, [change]);
    return prior === undefined ? change : { ...change, prior };
  });
}

let next = 900;
/** Runs an Action as the store would, recording its Operation in the history. */
function did<I>(
  state: UndoState,
  action: Action<UndoState, I>,
  input: unknown,
  groupId: string | null = null,
): UndoState {
  const result = runAction(action, state, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.code} ${result.error.message}`);
  next += 1;
  const op = {
    id: uuid(next),
    action: action.name,
    actor: state.actor,
    groupId,
    undoes: result.undoes ?? null,
    changes: recorded(state, result.changes),
  };
  return { ...applyChanges(state, result.changes), history: [...state.history, op] };
}
const lastId = (state: UndoState): string => {
  const op = state.history.at(-1);
  if (op === undefined) throw new Error("no history");
  return op.id;
};
/** The plan's facts and history rows, without the operation log. */
const factsOf = (state: UndoState) =>
  Object.fromEntries(Object.entries(state).filter(([key]) => key !== "history"));
const undo = (state: UndoState, target = lastId(state), newIds: string[] = []) =>
  did(state, undoOperation, { target, newIds, at });
const redo = (state: UndoState, target = lastId(state), newIds: string[] = []) =>
  did(state, redoOperation, { target, newIds, at });
const refusal = (state: UndoState, action: typeof undoOperation, target: string) =>
  runAction(action, state, { target, at });

const entry = {
  transactionId: uuid(10),
  accountId: checking,
  date: "2026-12-20",
  amount: -12_000,
  categoryId: food,
  cleared: "uncleared",
  approved: true,
};

describe("undo and redo any step (US6, FR-018, research R10)", () => {
  it("undoes an entry, an edit and a deletion to the facts before, and redo brings each back (US6-AS1)", () => {
    const before = plan();
    const entered = did(before, recordTransaction, entry);
    const steps: [UndoState, UndoState][] = [
      [before, entered],
      [entered, did(entered, updateTransaction, { transactionId: uuid(10), memo: "edited" })],
      [entered, did(entered, deleteTransaction, { transactionId: uuid(10) })],
    ];
    for (const [from, to] of steps) {
      const undone = undo(to);
      expect(factsOf(undone)).toEqual(factsOf(from));
      expect(factsOf(redo(undone))).toEqual(factsOf(to));
    }
  });

  it("undoes a bulk step as one, through its group (US6-AS2)", () => {
    const before = plan();
    const group = uuid(50);
    let after = did(before, recordTransaction, entry, group);
    after = did(after, recordTransaction, { ...entry, transactionId: uuid(11) }, group);
    expect(factsOf(undo(after, group))).toEqual(factsOf(before));
    // One of its operations alone is not a step; an undo is taken back by redo, not by undo.
    expect(refusal(after, undoOperation, lastId(after))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
    const undone = undo(after, group);
    expect(refusal(undone, undoOperation, lastId(undone))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("undoes an auto-assign through undoAutoAssign, as one step, and redoes it (US6-AS2, YR-60)", () => {
    const before = plan();
    const after = did(before, applyAutoAssign, {
      month: "2026-12",
      option: "underfunded",
      scope: { kind: "month" },
      groupId: uuid(60),
      movementIds: [uuid(61)],
      createdAt: at,
    });
    const undone = undo(after, lastId(after), [uuid(62), uuid(63)]);
    expect(undone.assignments).toEqual(before.assignments);
    expect(undone.moneyMovements.map((m) => m.groupId)).toEqual([uuid(60), uuid(62)]);
    const redone = redo(undone, lastId(undone), [uuid(64), uuid(65)]);
    expect(redone.assignments).toEqual(after.assignments);
  });

  it("undoes a manual assignment by deleting its movement, and redo brings both back (US6-AS4, L-115)", () => {
    const before = plan();
    const after = did(before, assign, {
      categoryId: food,
      month: "2026-12",
      amount: 31_500,
      movementId: uuid(70),
      movedAt: at,
    });
    expect(after.moneyMovements).toHaveLength(before.moneyMovements.length + 1);
    const undone = undo(after);
    expect(factsOf(undone)).toEqual(factsOf(before));
    expect(factsOf(redo(undone))).toEqual(factsOf(after));
  });

  it("refuses an undo when another step changed the same facts since, or now leans on what it made (US6-AS3)", () => {
    const entered = did(plan(), recordTransaction, entry);
    const target = lastId(entered);
    const edited = did(entered, updateTransaction, { transactionId: uuid(10), memo: "since" });
    expect(refusal(edited, undoOperation, target)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
    // Undoing the edit first, the entry is as it left it again.
    expect(refusal(undo(edited), undoOperation, target)).toMatchObject({ ok: true });
  });

  it("refuses an undo whose result would break a reference or a unique rule (US6-AS3)", () => {
    const savings = uuid(30);
    const opened = did(plan(), createAccount, {
      accountId: savings,
      name: "Savings",
      type: "savings",
      transferPayeeId: uuid(31),
    });
    const opening = lastId(opened);
    // An entry in the account since: deleting the account would leave it with no account.
    const used = did(opened, recordTransaction, { ...entry, accountId: savings, categoryId: food });
    expect(refusal(used, undoOperation, opening)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
    // The entry deleted, then the account: putting the entry back finds no account.
    const deleted = did(used, deleteTransaction, { transactionId: uuid(10) });
    const deletion = lastId(deleted);
    const gone = did(deleted, deleteAccount, { accountId: savings });
    expect(refusal(gone, undoOperation, deletion)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
    // Renamed, then another open account takes the old name: the name would be held twice.
    const renamed = did(opened, updateAccount, { accountId: savings, name: "Rainy day" });
    const renaming = lastId(renamed);
    const taken = did(renamed, createAccount, {
      accountId: uuid(32),
      name: "Savings",
      type: "savings",
      transferPayeeId: uuid(33),
    });
    expect(refusal(taken, undoOperation, renaming)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });

  it("refuses a second undo and a second redo (undo.done)", () => {
    const undone = undo(did(plan(), recordTransaction, entry));
    const first = undone.history[0]?.id ?? "";
    expect(refusal(undone, undoOperation, first)).toMatchObject({
      ok: false,
      error: { code: "undo.done" },
    });
    const redone = redo(undone);
    expect(refusal(redone, redoOperation, undone.history[1]?.id ?? "")).toMatchObject({
      ok: false,
      error: { code: "undo.done" },
    });
    // Redone, the step can be undone again.
    expect(refusal(redone, undoOperation, first)).toMatchObject({ ok: true });
  });

  it("refuses membership changes, a migration's writes and an unknown target (undo.unsupported, ref.missing)", () => {
    const member = did(plan("owner"), addMember, { personId: uuid(80) });
    expect(refusal(member, undoOperation, lastId(member))).toMatchObject({
      ok: false,
      error: { code: "undo.unsupported" },
    });
    const migrated = did(plan(migrationActor("person-1")), recordTransaction, entry);
    expect(
      refusal({ ...migrated, actor: "person-1" }, undoOperation, lastId(migrated)),
    ).toMatchObject({
      ok: false,
      error: { code: "undo.unsupported" },
    });
    expect(refusal(plan(), undoOperation, uuid(99))).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
    expect(refusal(member, redoOperation, lastId(member))).toMatchObject({
      ok: false,
      error: { code: "input.invalid" },
    });
  });

  it("undoing an import blocks no id; undoing a rejection lifts its block (FR-018)", () => {
    const imported = did(plan(), importTransactions, {
      accountId: checking,
      includeBeforeReconciled: false,
      rows: [
        {
          transactionId: uuid(20),
          payeeId: uuid(21),
          date: "2026-12-10",
          amount: -5_000,
          payeeText: "CORNER SHOP",
        },
      ],
    });
    expect(undo(imported).blockedImportIds).toEqual([]);
    const rejected = did(imported, rejectTransactions, {
      transactionIds: [uuid(20)],
      blockedAt: at,
    });
    expect(rejected.blockedImportIds).toHaveLength(1);
    expect(factsOf(undo(rejected))).toEqual(factsOf(imported));
  });
});
