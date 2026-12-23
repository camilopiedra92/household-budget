import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { monthFigures } from "../engine/monthFigures.ts";
import { stateOf } from "../engine/state.ts";
import * as domain from "../index.ts";
import { flagColors } from "../ontology/objects.ts";
import { isoDate } from "../time/time.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges, rowAt } from "./apply-changes.ts";
import { assign, moveMoney, recordMoneyMovement, recordMoneyMovementGroup } from "./assignments.ts";
import {
  closeAccount,
  createAccount,
  deleteAccount,
  reopenAccount,
  rememberImportSettings,
  replaceWithLoanAccount,
  setAccountBalance,
  setLoanTerms,
  updateAccount,
} from "./accounts.ts";
import { moveAccount, moveStarredAccount, setAccountStar } from "./account-order.ts";
import { applyAutoAssign, planReset } from "./auto-assign.ts";
import { moveTransactions, duplicateTransactions } from "./bulk.ts";
import {
  createCategory,
  createCategoryGroup,
  deleteCategory,
  deleteCategoryGroup,
  updateCategory,
  updateCategoryGroup,
} from "./categories.ts";
import { runAction, type Action, type FactChange } from "./define.ts";
import {
  approveTransactions,
  importTransactions,
  matchTransactions,
  rejectTransactions,
  unmatchTransaction,
} from "./imports.ts";
import {
  recordBlockedImportIds,
  recordImportFields,
  recordInterestCategory,
  recordMatchedPartner,
  recordMigrationRun,
} from "./migration.ts";
import {
  combinePayees,
  deletePayee,
  removePayeeRenameRule,
  setPayeeCategorization,
  setPayeeRenameRule,
  setRenameOnImport,
  upsertPayee,
} from "./payees.ts";
import {
  addMember,
  freshStart,
  freshStartCarries,
  openMonth,
  setMonthNote,
  updatePlanSettings,
} from "./plan.ts";
import { pairLoanCategory, unpairLoanCategory } from "./loan-pairing.ts";
import { reconcileAccount, updateLoanBalance } from "./reconciliation.ts";
import {
  createScheduledTransaction,
  deleteScheduledTransaction,
  enterScheduledOccurrence,
  updateScheduledTransaction,
} from "./schedules.ts";
import { createSavedView, deleteSavedView, moveView, updateSavedView } from "./saved-views.ts";
import { removeTarget, setExpectedIncome, setTarget, snoozeTarget } from "./targets.ts";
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
const undo = (state: UndoState, target = lastId(state)) => did(state, undoOperation, { target });
const redo = (state: UndoState, target = lastId(state)) => did(state, redoOperation, { target });
const refusal = (state: UndoState, action: typeof undoOperation, target: string) =>
  runAction(action, state, { target });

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

  const autoAssign = {
    month: "2026-12",
    option: "underfunded",
    scope: { kind: "month" },
    groupId: uuid(60),
    movementIds: [uuid(61)],
    createdAt: at,
  };
  const assignFood = (state: UndoState, amount: number, movement: number, month = "2026-12") =>
    did(state, assign, {
      categoryId: food,
      month,
      amount,
      movementId: uuid(movement),
      movedAt: at,
    });

  it("undoes an auto-assign by deleting its movements and group, and redo brings both back (feature 005, US1-AS1, US1-AS2, L-176, L-202)", () => {
    const before = plan();
    const after = did(before, applyAutoAssign, autoAssign);
    expect(after.moneyMovements).toHaveLength(before.moneyMovements.length + 1);
    const undone = undo(after);
    expect(factsOf(undone)).toEqual(factsOf(before));
    expect(factsOf(redo(undone))).toEqual(factsOf(after));
  });

  it("undoes a Plan Reset in every month it touched, and redoes it (feature 005, US1-AS3)", () => {
    const before = assignFood(plan(), 40_000, 62, "2027-02");
    const after = did(before, planReset, {
      groupId: uuid(63),
      movementIds: [uuid(64), uuid(65)],
      createdAt: at,
    });
    expect(after.moneyMovements.filter((m) => m.groupId === uuid(63)).map((m) => m.month)).toEqual([
      "2027-02",
      "2026-12",
    ]);
    const undone = undo(after);
    expect(asSets(undone)).toEqual(asSets(before));
    expect(asSets(redo(undone))).toEqual(asSets(after));
  });

  it("refuses an auto-assign's undo while a category holds another amount (feature 005, US1-AS4)", () => {
    const before = plan();
    const after = did(before, applyAutoAssign, autoAssign);
    const target = lastId(after);
    const edited = assignFood(after, 70_000, 66);
    expect(refusal(edited, undoOperation, target)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
    // Set back to what the auto-assign left, it is undone as if it had not changed.
    const back = undo(assignFood(edited, 100_000, 67), target);
    expect(back.assignments).toEqual(before.assignments);
    expect(back.moneyMovements.map((m) => m.id)).toEqual([uuid(66), uuid(67)]);
  });

  it("undoes an auto-assign over later steps on other facts, and one that lowered an amount (feature 005)", () => {
    const before = plan();
    const after = did(before, applyAutoAssign, { ...autoAssign, option: "resetAssigned" });
    const later = assignFood(did(after, recordTransaction, entry), 30_000, 68, "2027-01");
    const undone = undo(later, lastId(after));
    expect(undone.assignments.filter((a) => a.month === "2026-12")).toEqual(before.assignments);
    expect(undone.moneyMovements.map((m) => m.id)).toEqual([uuid(68)]);
  });

  it("refuses to put money back in a category deleted since (feature 005, US1-AS5)", () => {
    const after = did(plan(), applyAutoAssign, { ...autoAssign, option: "resetAssigned" });
    const target = lastId(after);
    const deleted = did(after, deleteCategory, {
      categoryId: food,
      movementIds: [],
      movedAt: at,
    });
    expect(refusal(deleted, undoOperation, target)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });

  describe("a month a step opened stays open when it is undone (feature 005, US1-AS8, L-203, YR-36)", () => {
    const fun = uuid(5);
    const later = "2027-03";
    const inLater = { ...autoAssign, month: later };
    /** The plan with a second category, in which another step assigns in the opened month. */
    const wider = () => {
      const s = did(plan(), createCategoryGroup, { groupId: uuid(4), name: "Wants" });
      return did(s, createCategory, { categoryId: fun, groupId: uuid(4), name: "Fun" });
    };
    const assignFun = (state: UndoState, month = later) =>
      did(state, assign, {
        categoryId: fun,
        month,
        amount: 50_000,
        movementId: uuid(69),
        movedAt: at,
      });
    const readyToAssign = (state: UndoState) =>
      monthFigures(state, isoDate("2026-12-21")).months.find((m) => m.month === "2026-12")
        ?.readyToAssign;

    it.each([
      ["an auto-assign", (s: UndoState) => did(s, applyAutoAssign, inLater)],
      ["a manual assignment", (s: UndoState) => assignFood(s, 80_000, 66, later)],
    ])("keeps what another step assigned there counted, after %s", (_name, step) => {
      const opened = step(wider());
      const both = assignFun(opened);
      const undone = undo(both, lastId(opened));
      expect(undone.plan.lastMonth).toBe(later);
      // 1,000 come in, 20 in Food this month and 50 in Fun in March.
      expect(readyToAssign(undone)).toBe(930_000);
      expect(asSets(redo(undone))).toEqual(asSets(both));
    });

    it("is undone after the plan's settings changed, or a further month was opened", () => {
      const opened = did(wider(), applyAutoAssign, inLater);
      const target = lastId(opened);
      const changed = did(opened, updatePlanSettings, { dateFormat: "DD.MM.YYYY" });
      const further = undo(assignFun(changed, "2027-05"), target);
      expect(further.plan).toMatchObject({ dateFormat: "DD.MM.YYYY", lastMonth: "2027-05" });
      expect(further.assignments.map((a) => a.month)).toEqual(["2026-12", "2027-05"]);
    });

    it("does not keep a change to the plan's settings from being undone", () => {
      const before = wider();
      const changed = did(before, updatePlanSettings, { dateFormat: "DD.MM.YYYY" });
      const undone = undo(assignFun(changed), lastId(changed));
      expect(undone.plan).toEqual({ ...before.plan, lastMonth: later });
    });

    it("redoes an undo recorded before, which had closed the month migration 0024 opened again", () => {
      const before = plan();
      const opened = did(before, applyAutoAssign, inLater);
      const undone = undo(opened);
      const closing: RecordedChange = {
        op: "update",
        type: "Plan",
        row: { id: before.plan.id, lastMonth: before.plan.lastMonth },
        prior: opened.plan,
      };
      const old: UndoState = {
        ...undone,
        history: undone.history.map((o) =>
          o.undoes === null ? o : { ...o, changes: [closing, ...o.changes] },
        ),
      };
      expect(factsOf(redo(old))).toEqual(factsOf(opened));
    });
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

  it("brings back a deleted payment stored before its loan was paired (feature 004, R2)", () => {
    const [loan, group, pay] = [uuid(40), uuid(41), uuid(42)];
    let s = did(plan(), createAccount, {
      accountId: loan,
      name: "Car",
      type: "autoLoan",
      transferPayeeId: uuid(43),
    });
    s = did(s, createCategoryGroup, { groupId: group, name: "Debts" });
    s = did(s, createCategory, { categoryId: pay, groupId: group, name: "Car payment" });
    s = did(s, createAccount, {
      accountId: uuid(46),
      name: "Joint",
      type: "checking",
      transferPayeeId: uuid(47),
    });
    s = did(s, recordTransaction, {
      transactionId: uuid(44),
      accountId: loan,
      date: "2026-12-10",
      amount: 5_000,
      transferAccountId: uuid(46),
      transferTransactionId: uuid(45),
      categoryId: food,
      cleared: "uncleared",
      approved: true,
    });
    s = did(s, pairLoanCategory, {
      accountId: loan,
      from: "loan",
      pairedCategory: { categoryId: pay },
    });
    const gone = did(s, deleteTransaction, { transactionId: uuid(44) });
    expect(gone.transactions).toHaveLength(s.transactions.length - 2);
    // The order of the rows is no fact: an undo puts them back in the order it writes them.
    const byId = (state: UndoState) =>
      [...state.transactions].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(undo(gone))).toEqual(byId(s));
  });

  it("refuses to undo an unpairing once the loan pays from another category (feature 004, research R3)", () => {
    const loan = uuid(34);
    const pairing = (state: UndoState, name: string, n: number) =>
      did(state, pairLoanCategory, {
        accountId: loan,
        from: "loan",
        pairedCategory: { categoryId: uuid(n), groupId: uuid(13), name },
      });
    let s = did(plan(), createCategoryGroup, { groupId: uuid(13), name: "Debts" });
    s = did(s, createAccount, {
      accountId: loan,
      name: "Car",
      type: "autoLoan",
      transferPayeeId: uuid(35),
    });
    s = did(pairing(s, "Car payment", 36), unpairLoanCategory, { accountId: loan });
    const unpairing = lastId(s);
    expect(refusal(s, undoOperation, unpairing)).toMatchObject({ ok: true });
    s = pairing(s, "New car payment", 37);
    expect(refusal(s, undoOperation, unpairing)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });

  it("refuses an undo that would point a row at a deleted category (US6-AS3, T043 F3)", () => {
    const fun = uuid(12);
    let s = did(plan(), createCategoryGroup, { groupId: uuid(13), name: "Fun things" });
    s = did(s, createCategory, { categoryId: fun, groupId: uuid(13), name: "Fun" });
    s = did(s, recordTransaction, { ...entry, categoryId: fun });
    s = did(s, updateTransaction, { transactionId: uuid(10), categoryId: food });
    const recategorised = lastId(s);
    s = did(s, deleteCategory, { categoryId: fun, movementIds: [], movedAt: at });
    // The write path refuses that state; so does undo.
    expect(
      runAction(updateTransaction, s, { transactionId: uuid(10), categoryId: fun }),
    ).toMatchObject({
      ok: false,
    });
    expect(refusal(s, undoOperation, recategorised)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });

  it("refuses to bring a category back into its deleted group (T043 second re-check)", () => {
    const fun = uuid(12);
    let s = did(plan(), createCategoryGroup, { groupId: uuid(13), name: "Fun things" });
    s = did(s, createCategory, { categoryId: fun, groupId: uuid(13), name: "Fun" });
    s = did(s, deleteCategory, { categoryId: fun, movementIds: [], movedAt: at });
    const deleted = lastId(s);
    s = did(s, deleteCategoryGroup, { groupId: uuid(13) });
    expect(refusal(s, undoOperation, deleted)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });

  it("undoes an edit to a row that only keeps its deleted category (T043 re-check)", () => {
    const fun = uuid(12);
    let s = did(plan(), createCategoryGroup, { groupId: uuid(13), name: "Fun things" });
    s = did(s, createCategory, { categoryId: fun, groupId: uuid(13), name: "Fun" });
    s = did(s, createScheduledTransaction, {
      scheduledTransactionId: uuid(14),
      accountId: checking,
      frequency: "monthly",
      date: "2027-01-05",
      amount: -5_000,
      categoryId: fun,
    });
    s = did(s, updateScheduledTransaction, { scheduledTransactionId: uuid(14), memo: "Cinema" });
    const memo = lastId(s);
    s = did(s, setTarget, {
      categoryId: fun,
      kind: "monthlySavings",
      amount: 10_000,
      month: "2026-12",
    });
    s = did(s, setTarget, {
      categoryId: fun,
      kind: "monthlySavings",
      amount: 20_000,
      month: "2026-12",
    });
    const target = lastId(s);
    s = did(s, deleteCategory, { categoryId: fun, movementIds: [], movedAt: at });
    // Each undo writes back a memo or an amount; neither points anything at Fun anew.
    expect(runAction(undoOperation, s, { target: memo })).toMatchObject({ ok: true });
    expect(runAction(undoOperation, s, { target })).toMatchObject({ ok: true });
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

  it("undoes and redoes only the member's own steps (US6, clarification 2026-12-20; branch review F8)", () => {
    const entered = did(plan(), recordTransaction, entry);
    const other = { ...entered, actor: "person-2" };
    expect(refusal(other, undoOperation, lastId(entered))).toMatchObject({
      ok: false,
      error: { code: "undo.notOwn" },
    });
    const undone = undo(entered);
    expect(refusal({ ...undone, actor: "person-2" }, redoOperation, lastId(undone))).toMatchObject({
      ok: false,
      error: { code: "undo.notOwn" },
    });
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

  it("refuses to undo a Fresh Start (FR-018, undo.unsupported)", () => {
    const before = plan("owner");
    const carries = freshStartCarries(before);
    let n = 7000;
    const started = did(before, freshStart, {
      newPlanId: uuid(n++),
      name: "Next",
      ids: Object.fromEntries(carries.rows.map((id) => [id, uuid(n++)])),
      startingBalanceIds: Object.fromEntries(carries.openAccounts.map((id) => [id, uuid(n++)])),
      startingBalancePayeeId: uuid(n++),
    });
    expect(refusal(started, undoOperation, lastId(started))).toMatchObject({
      ok: false,
      error: { code: "undo.unsupported" },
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

/** What a scenario draws from: values that change no step's validity. Synthetic. */
interface Values {
  readonly amounts: readonly number[];
  readonly days: readonly number[];
  readonly words: readonly string[];
  readonly memos: readonly string[];
  readonly flags: readonly (typeof flagColors)[number][];
}

const values: fc.Arbitrary<Values> = fc.record({
  // Whole cents up to 100.00, so every amount fits the plan's two decimals and Ready to Assign
  // stays ahead of what the scenario assigns.
  amounts: fc.array(
    fc.integer({ min: 1, max: 10_000 }).map((n) => n * 10),
    { minLength: 8, maxLength: 8 },
  ),
  // Days of December up to today, 2026-12-21: a person enters nothing later.
  days: fc.array(fc.integer({ min: 1, max: 21 }), { minLength: 4, maxLength: 4 }),
  words: fc.array(fc.stringMatching(/^[A-Z][a-z]{2,8}$/), { minLength: 4, maxLength: 4 }),
  memos: fc.array(fc.stringMatching(/^[a-z]{1,10}$/), { minLength: 4, maxLength: 4 }),
  flags: fc.array(fc.constantFrom(...flagColors), { minLength: 2, maxLength: 2 }),
});

/** Draws from a list in turn, round and round. */
function drawing<T>(list: readonly T[]): () => T {
  let index = 0;
  return () => {
    const value = list[index % list.length];
    index += 1;
    if (value === undefined) throw new Error("an empty list of values");
    return value;
  };
}

interface Step {
  readonly name: string;
  readonly before: UndoState;
  readonly after: UndoState;
}

/** Steps a migration alone may take (actor.migrationOnly), which undo refuses (FR-018). */
const migrationOnlyActions = [
  "recordMigrationRun",
  "recordMoneyMovementGroup",
  "recordMoneyMovement",
  "openMonth",
  "recordInterestCategory",
  "recordBlockedImportIds",
  "recordImportFields",
  "recordMatchedPartner",
];

/**
 * Drives one plan through every Action a person can undo, each in a state where it is valid, and
 * hands each step to `onStep`; then takes the migration's own steps and checks undo refuses them.
 */
function runScenario(given: Values, onStep: (step: Step) => void): void {
  const amount = drawing(given.amounts);
  const word = drawing(given.words);
  const memo = drawing(given.memos);
  const flag = drawing(given.flags);
  const dayOf = drawing(given.days);
  const date = () => `2026-12-${String(dayOf()).padStart(2, "0")}`;
  const id = (n: number) => uuid(100_000 + n);

  let state = plan();
  const step = <I>(action: Action<UndoState, I>, input: unknown) => {
    const before = state;
    state = did(before, action, input);
    onStep({ name: action.name, before, after: state });
  };

  const [bills, spare] = [id(1), id(2)];
  const [rent, fun, gone, loanPay, saving, home] = [id(10), id(11), id(12), id(13), id(14), id(15)];
  const [savings, cash, card, mortgage, liability, unused, inbox, replacement] = [
    id(20),
    id(21),
    id(22),
    id(23),
    id(24),
    id(25),
    id(26),
    id(27),
  ];
  const [grocer, market, florist] = [id(40), id(41), id(42)];
  const month = "2026-12";

  // Categories and groups.
  step(createCategoryGroup, { groupId: bills, name: `${word()} Bills` });
  step(updateCategoryGroup, { groupId: bills, name: `${word()} Costs`, sortOrder: 5 });
  for (const [categoryId, suffix] of [
    [rent, "Rent"],
    [fun, "Fun"],
    [gone, "Gone"],
    [loanPay, "Loan"],
    [saving, "Saving"],
  ] as const) {
    step(createCategory, { categoryId, groupId: bills, name: `${word()} ${suffix}` });
  }
  step(updateCategory, { categoryId: rent, note: memo(), sortOrder: 3 });
  // Two views: one renamed and given other categories, one deleted.
  step(createSavedView, { viewId: id(180), name: `${word()} Fixed`, categoryIds: [rent, fun] });
  step(createSavedView, { viewId: id(182), name: `${word()} Later`, categoryIds: [gone, rent] });
  step(createSavedView, { viewId: id(181), name: `${word()} Treats`, categoryIds: [fun] });
  step(updateSavedView, {
    viewId: id(180),
    name: `${word()} Needs`,
    categoryIds: [rent, saving],
  });
  step(moveView, { view: id(181), after: null });
  step(deleteSavedView, { viewId: id(181) });
  step(createCategoryGroup, { groupId: spare, name: `${word()} Spare` });
  step(deleteCategoryGroup, { groupId: spare });

  // Accounts of each kind: budget with a starting balance, a card, a loan, a liability.
  step(createAccount, {
    accountId: savings,
    name: `${word()} Savings`,
    type: "savings",
    transferPayeeId: id(50),
    startingBalance: { transactionId: id(60), payeeId: id(51), amount: amount() },
  });
  step(createAccount, {
    accountId: cash,
    name: `${word()} Cash`,
    type: "cash",
    transferPayeeId: id(52),
    startingBalance: { transactionId: id(61), payeeId: id(53), amount: amount() },
  });
  step(createAccount, {
    accountId: card,
    name: `${word()} Card`,
    type: "creditCard",
    transferPayeeId: id(54),
    paymentCategoryId: id(16),
    paymentGroupId: id(3),
  });
  step(createAccount, {
    accountId: mortgage,
    name: `${word()} Mortgage`,
    type: "mortgage",
    transferPayeeId: id(55),
    loanDetails: {
      interestRates: { "2026-12-01": amount() },
      minimumPayments: {},
      escrowAmounts: {},
    },
    startingBalance: { transactionId: id(62), payeeId: id(51), amount: -amount() },
  });
  step(createAccount, {
    accountId: liability,
    name: `${word()} Liability`,
    type: "otherLiability",
    transferPayeeId: id(56),
    startingBalance: { transactionId: id(63), payeeId: id(51), amount: -amount() },
  });
  step(createAccount, {
    accountId: inbox,
    name: `${word()} Inbox`,
    type: "savings",
    transferPayeeId: id(57),
  });
  step(createAccount, {
    accountId: unused,
    name: `${word()} Unused`,
    type: "checking",
    transferPayeeId: id(58),
  });
  step(deleteAccount, { accountId: unused });
  // Starred, moved, one star removed; cash keeps its star until it closes.
  step(setAccountStar, { accountId: savings, starred: true });
  step(setAccountStar, { accountId: card, starred: true });
  step(setAccountStar, { accountId: cash, starred: true });
  step(moveStarredAccount, { accountId: cash, afterAccountId: null });
  step(setAccountStar, { accountId: card, starred: false });
  step(updateAccount, { accountId: savings, name: `${word()} Reserve`, note: memo() });
  step(rememberImportSettings, {
    accountId: savings,
    format: "ofx",
    options: { importMemos: true, swapPayeeMemo: false, swapInflowOutflow: false },
  });
  step(setLoanTerms, {
    accountId: mortgage,
    month,
    interestRate: amount(),
    minimumPayment: amount(),
    escrowAmount: amount(),
  });
  step(pairLoanCategory, {
    accountId: mortgage,
    from: "loan",
    pairedCategory: { categoryId: home, groupId: bills, name: `${word()} Home` },
  });
  // Unpaired, then paired again from the loan, which takes the target and its snooze.
  step(setTarget, { categoryId: home, kind: "debtPayment", amount: amount(), month });
  step(snoozeTarget, { categoryId: home, month, snoozed: true, snoozedAt: at });
  step(unpairLoanCategory, { accountId: mortgage });
  step(pairLoanCategory, {
    accountId: mortgage,
    from: "category",
    pairedCategory: { categoryId: home },
  });
  step(unpairLoanCategory, { accountId: mortgage });
  step(pairLoanCategory, {
    accountId: mortgage,
    from: "loan",
    pairedCategory: { categoryId: home },
  });
  step(replaceWithLoanAccount, {
    accountId: liability,
    loanAccountId: replacement,
    loanType: "personalLoan",
    transferPayeeId: id(59),
    adjustmentTransactionId: id(64),
    adjustmentPayeeId: id(65),
    startingTransactionId: id(66),
    startingPayeeId: id(51),
    pairedCategory: { categoryId: loanPay },
  });

  // Payees and their rules.
  step(upsertPayee, { payeeId: grocer, name: `${word()} Grocer` });
  step(upsertPayee, { payeeId: grocer, name: `${word()} Greengrocer`, hidden: true });
  step(upsertPayee, { payeeId: market, name: `${word()} Market` });
  step(upsertPayee, { payeeId: florist, name: `${word()} Florist` });
  step(setPayeeRenameRule, {
    id: id(70),
    payeeId: grocer,
    operator: "contains",
    operand: word(),
  });
  step(setPayeeRenameRule, { id: id(71), payeeId: grocer, operator: "is", operand: memo() });
  step(removePayeeRenameRule, { id: id(71) });
  step(setRenameOnImport, { payeeId: grocer, enabled: false });
  step(setPayeeCategorization, { payeeId: grocer, categorization: "chosen", categoryId: rent });

  // Transactions: whole, split, a transfer, a card purchase, an edit and a deletion.
  step(recordTransaction, {
    transactionId: id(80),
    accountId: checking,
    date: date(),
    amount: -amount(),
    payeeId: grocer,
    categoryId: rent,
    memo: memo(),
    flagColor: flag(),
    cleared: "cleared",
    approved: true,
  });
  const [left, right] = [amount(), amount()];
  step(recordTransaction, {
    transactionId: id(81),
    accountId: checking,
    date: date(),
    amount: -(left + right),
    payeeId: florist,
    cleared: "uncleared",
    approved: true,
    subtransactions: [
      { subtransactionId: id(82), amount: -left, categoryId: rent, memo: memo() },
      { subtransactionId: id(83), amount: -right, categoryId: fun },
    ],
  });
  step(recordTransaction, {
    transactionId: id(84),
    accountId: savings,
    date: date(),
    amount: -amount(),
    transferAccountId: cash,
    transferTransactionId: id(85),
    memo: memo(),
    cleared: "cleared",
    approved: true,
  });
  step(recordTransaction, {
    transactionId: id(86),
    accountId: card,
    date: date(),
    amount: -amount(),
    payeeId: market,
    categoryId: fun,
    cleared: "uncleared",
    approved: true,
  });
  step(updateTransaction, { transactionId: id(80), memo: `${memo()} edited`, flagColor: null });
  step(recordTransaction, {
    transactionId: id(87),
    accountId: checking,
    date: date(),
    amount: -amount(),
    payeeId: market,
    categoryId: fun,
    cleared: "uncleared",
    approved: false,
  });
  step(deleteTransaction, { transactionId: id(87) });
  step(combinePayees, { payeeIds: [market, florist], keptPayeeId: market });
  step(deletePayee, { payeeId: market, replacementPayeeId: grocer });

  // Assigning, moving, targets and expected income.
  step(assign, {
    categoryId: rent,
    month,
    amount: amount(),
    movementId: id(90),
    movedAt: at,
  });
  step(moveMoney, {
    month,
    fromCategoryId: rent,
    toCategoryId: fun,
    amount: amount(),
    movementId: id(91),
    movedAt: at,
  });
  step(setTarget, { categoryId: fun, kind: "monthlySavings", amount: amount(), month });
  step(snoozeTarget, { categoryId: fun, month, snoozed: true, snoozedAt: at });
  step(snoozeTarget, { categoryId: fun, month, snoozed: false });
  step(removeTarget, { categoryId: fun });
  // Set, changed, and cleared.
  step(setExpectedIncome, { amount: 1_000_000 });
  step(setExpectedIncome, { amount: 2_000_000 });
  step(setExpectedIncome, { amount: 0 });
  step(setTarget, { categoryId: saving, kind: "monthlySavings", amount: amount(), month });
  step(applyAutoAssign, {
    month,
    option: "underfunded",
    scope: { kind: "categories", categoryIds: [saving] },
    groupId: id(92),
    movementIds: [id(93), id(94)],
    createdAt: at,
  });
  step(planReset, {
    groupId: id(300),
    movementIds: Array.from({ length: 40 }, (_, n) => id(301 + n)),
    createdAt: at,
  });
  step(assign, { categoryId: gone, month, amount: amount(), movementId: id(98), movedAt: at });
  step(deleteCategory, {
    categoryId: gone,
    reassignTo: fun,
    movementIds: [id(99)],
    movedAt: at,
  });

  // The month and the plan.
  step(setMonthNote, { month, note: memo() });
  step(updatePlanSettings, { dateFormat: "DD/MM/YYYY", flagNames: { [flag()]: word() } });

  // Schedules: one entered now, one split and deleted.
  step(createScheduledTransaction, {
    scheduledTransactionId: id(100),
    accountId: checking,
    frequency: "monthly",
    date: "2027-01-05",
    amount: -amount(),
    payeeId: grocer,
    categoryId: rent,
    memo: memo(),
  });
  step(updateScheduledTransaction, {
    scheduledTransactionId: id(100),
    memo: `${memo()} edited`,
    flagColor: flag(),
  });
  step(enterScheduledOccurrence, {
    scheduledTransactionId: id(100),
    occurrenceDate: "2027-01-05",
    now: true,
    transactionId: id(101),
  });
  const [first, second] = [amount(), amount()];
  step(createScheduledTransaction, {
    scheduledTransactionId: id(102),
    accountId: checking,
    frequency: "weekly",
    date: "2027-01-10",
    amount: -(first + second),
    subtransactions: [
      { subtransactionId: id(103), amount: -first, categoryId: rent },
      { subtransactionId: id(104), amount: -second, categoryId: fun },
    ],
  });
  step(deleteScheduledTransaction, { scheduledTransactionId: id(102) });

  // Imports into an account with nothing entered, so nothing matches on arrival.
  const [bank, other] = [amount(), amount()];
  step(importTransactions, {
    accountId: inbox,
    includeBeforeReconciled: false,
    rows: [
      {
        transactionId: id(110),
        payeeId: id(111),
        date: date(),
        amount: -bank,
        payeeText: `${word()} SHOP`,
      },
      {
        transactionId: id(112),
        payeeId: id(113),
        date: date(),
        amount: -other,
        payeeText: `${word()} STORE`,
      },
    ],
  });
  step(recordTransaction, {
    transactionId: id(114),
    accountId: inbox,
    date: date(),
    amount: -bank - 10,
    payeeId: grocer,
    categoryId: rent,
    cleared: "uncleared",
    approved: true,
  });
  step(matchTransactions, { importedTransactionId: id(110), enteredTransactionId: id(114) });
  step(unmatchTransaction, { transactionId: id(114) });
  step(approveTransactions, { transactionIds: [id(110)] });
  step(rejectTransactions, { transactionIds: [id(112)], blockedAt: at });

  // Bulk steps.
  step(moveTransactions, { transactionIds: [id(80)], toAccountId: savings });
  step(duplicateTransactions, {
    copies: [
      {
        transactionId: id(81),
        copyId: id(120),
        parts: [{ subtransactionId: id(121) }, { subtransactionId: id(122) }],
      },
    ],
  });

  // Reconciling, a loan's balance, closing and reopening.
  step(reconcileAccount, {
    accountId: checking,
    adjustmentTransactionId: id(130),
    adjustmentPayeeId: id(131),
    reconciledAt: at,
    bankBalance: amount(),
  });
  step(updateLoanBalance, {
    accountId: mortgage,
    adjustmentTransactionId: id(132),
    adjustmentPayeeId: id(131),
    reconciledAt: at,
    balance: -amount(),
    estimateTransactionIds: [id(133), id(134), id(135)],
  });
  step(closeAccount, {
    accountId: cash,
    adjustmentTransactionId: id(136),
    adjustmentPayeeId: id(137),
  });
  step(reopenAccount, { accountId: cash });
  step(moveAccount, { accountId: cash, afterAccountId: null });
  step(setAccountBalance, {
    accountId: cash,
    balance: 123_450,
    adjustmentTransactionId: id(173),
    adjustmentPayeeId: id(137),
  });
  // A new account's zero opening of today, amended.
  step(createAccount, {
    accountId: id(174),
    name: `${word()} Jar`,
    type: "cash",
    transferPayeeId: id(175),
    startingBalance: { transactionId: id(176), payeeId: id(51), amount: 0 },
  });
  step(setAccountBalance, {
    accountId: id(174),
    balance: 7_000,
    adjustmentTransactionId: id(177),
    adjustmentPayeeId: id(137),
  });
  // A paired mortgage with escrow: another type and back, closed and reopened, then one deleted.
  step(updateAccount, { accountId: mortgage, type: "personalLoan" });
  step(updateAccount, { accountId: mortgage, type: "mortgage" });
  step(closeAccount, {
    accountId: mortgage,
    adjustmentTransactionId: id(170),
    adjustmentPayeeId: id(137),
  });
  step(reopenAccount, { accountId: mortgage });
  step(createAccount, {
    accountId: id(171),
    name: `${word()} Short loan`,
    type: "otherDebt",
    transferPayeeId: id(172),
  });
  step(pairLoanCategory, {
    accountId: id(171),
    from: "loan",
    pairedCategory: { categoryId: home },
  });
  step(deleteAccount, { accountId: id(171) });

  // A migration's own steps: refused to a person, and not undone once a migration took them.
  const person = state.actor;
  let migrating: UndoState = { ...state, actor: migrationActor(person) };
  const migrationStep = <I>(action: Action<UndoState, I>, input: unknown) => {
    expect(runAction(action, state, input)).toMatchObject({
      ok: false,
      error: { code: "actor.migrationOnly" },
    });
    migrating = did(migrating, action, input);
    expect(
      refusal({ ...migrating, actor: person }, undoOperation, lastId(migrating)),
    ).toMatchObject({ ok: false, error: { code: "undo.unsupported" } });
  };
  migrationStep(recordMigrationRun, { ynabPlanId: id(140), serverKnowledge: 7, ranAt: at });
  migrationStep(recordInterestCategory, { categoryId: id(150), name: word(), hidden: false });
  migrationStep(recordBlockedImportIds, {
    blocked: [{ accountId: checking, importId: "YNAB:-1000:2026-11-02:1" }],
    blockedAt: at,
  });
  const entered = migrating.transactions.find(
    // One the scenario entered: the facts builder's own rows carry no UUID ids.
    (t) =>
      t.id.startsWith(id(0).slice(0, 24)) &&
      t.accountId === checking &&
      t.importId === null &&
      t.matchedTransactionId === null,
  );
  if (entered === undefined) throw new Error("the scenario enters a transaction in checking");
  migrationStep(recordImportFields, {
    transactionId: entered.id,
    importId: "YNAB:-1000:2026-11-03:1",
    importPayeeName: word(),
    importPayeeNameOriginal: null,
    matchedTransactionId: id(151),
  });
  migrationStep(recordMatchedPartner, {
    partnerId: id(151),
    transactionId: entered.id,
    fields: {
      date: "2026-11-03",
      amount: -1000,
      payeeId: null,
      categoryId: null,
      memo: null,
      cleared: "uncleared",
      approved: false,
      flagColor: null,
      importId: "YNAB:-1000:2026-11-03:1",
      importPayeeName: null,
      importPayeeNameOriginal: null,
    },
  });
  migrationStep(recordMoneyMovementGroup, { groupId: id(141), month, createdAt: at });
  migrationStep(recordMoneyMovement, {
    movementId: id(142),
    month,
    fromCategoryId: null,
    toCategoryId: rent,
    amount: amount(),
    movedAt: at,
    source: "manual_assign",
    groupId: id(141),
  });
  migrationStep(openMonth, { month: "2027-01" });
}

/** JSON with sorted keys, so two rows compare equal whatever the order of their fields. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** A row's canonical JSON, kept: a step replaces the rows it changes and shares every other. */
const canonicalRow = (row: object): string => {
  const known = canonicalRows.get(row) ?? canonical(row);
  canonicalRows.set(row, known);
  return known;
};
const canonicalRows = new WeakMap<object, string>();

/**
 * The facts as the store holds them: each collection a set of rows. A row an undo puts back
 * lands at the end of its list, where the store has no order to keep.
 */
const asSets = (state: UndoState) =>
  Object.fromEntries(
    Object.entries(factsOf(state)).map(([key, value]) => [
      key,
      Array.isArray(value) ? (value as object[]).map(canonicalRow).sort() : canonical(value),
    ]),
  );

/** Undoes the step, back to the facts before it, then redoes it, to the facts after it (SC-004). */
function undoThenRedo(step: Step): void {
  const undone = undo(step.after);
  expect(asSets(undone), `${step.name}, undone`).toEqual(asSets(step.before));
  expect(asSets(redo(undone)), `${step.name}, redone`).toEqual(asSets(step.after));
}

/**
 * Actions no person's undo takes, each with why. Every other Action the domain exports runs in
 * the scenario.
 */
const notUndone = [
  // Run on no plan's state: a person, and a plan's creation (FR-018).
  "createPerson",
  "createPlan",
  // Membership: who may see the plan is not undone (FR-018, undo.unsupported).
  "addMember",
  "removeMember",
  // Deleting, restoring and handing over a plan: each has its own opposite (feature 004, FR-013).
  "deletePlan",
  "restorePlan",
  "transferPlanOwnership",
  // A Fresh Start: the archive and the new plan are both kept (FR-018, undo.unsupported).
  "freshStart",
  // The reversals themselves: an undo is taken back by redo, a redo by undo.
  "undoOperation",
  "redoOperation",
  // A migration's alone (actor.migrationOnly): re-running the migration settles them; the
  // scenario checks undo refuses each.
  ...migrationOnlyActions,
];

const isAction = (value: unknown): value is { readonly name: string } =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  "input" in value &&
  "preconditions" in value &&
  "apply" in value;

// 20 random runs of every Action: ~0.35 s alone, past 5 s while the rest of the suite and other apps
// load the machine (observed 2026-12-22). The limit is there to stop a hang, not to time the work.
describe("every Action, undone then redone (SC-004, US6, FR-018)", { timeout: 30_000 }, () => {
  it("leaves the facts before a step when undone, and those after it when redone", () => {
    fc.assert(
      fc.property(values, (given) => {
        runScenario(given, undoThenRedo);
      }),
      { numRuns: 20 },
    );
  });

  it("runs every Action the domain exports, but those listed as not undone", () => {
    const [given] = fc.sample(values, { numRuns: 1, seed: 42 });
    if (given === undefined) throw new Error("no sample");
    const ran: string[] = [];
    const unchanged: string[] = [];
    runScenario(given, (step) => {
      ran.push(step.name);
      // A step that changes nothing would make its undo prove nothing.
      if (canonical(asSets(step.before)) === canonical(asSets(step.after)))
        unchanged.push(step.name);
    });
    expect(unchanged).toEqual([]);
    const everything: unknown[] = Object.values(domain);
    const exported = everything.filter(isAction).map((action) => action.name);
    expect([...new Set([...ran, ...notUndone])].sort()).toEqual([...new Set(exported)].sort());
    expect(ran.filter((name) => notUndone.includes(name))).toEqual([]);
  });
});
