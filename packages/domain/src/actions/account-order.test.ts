import { describe, expect, it } from "vitest";
import { accountSections } from "../engine/accountSections.ts";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanState } from "../ontology/objects.ts";
import { moveAccount, moveStarredAccount, setAccountStar } from "./account-order.ts";
import {
  closeAccount,
  createAccount,
  deleteAccount,
  reopenAccount,
  updateAccount,
} from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges, rowAt } from "./apply-changes.ts";
import { runAction, type Action, type FactChange } from "./define.ts";
import { undoOperation, type UndoState } from "./undo.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [one, two, three, card, asset, loan] = [1, 2, 3, 4, 5, 6].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
  string,
];

/** Three cash accounts, a card, a tracking account and a loan. */
const plan = (): PlanState =>
  stateOf(
    planFacts("2026-12")
      .account(one, "checking")
      .account(two, "savings")
      .account(card, "creditCard")
      .account(three, "cash")
      .account(asset, "otherAsset")
      .account(loan, "autoLoan")
      .build(),
    "2026-12-20",
  );
const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
  const result = runAction(action, state, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
  return applyChanges(state, result.changes);
};
const code = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown) => {
  const result = runAction(action, state, input);
  return result.ok ? result.changes.length : result.error.code;
};
const move = (state: PlanState, accountId: string, afterAccountId: string | null) =>
  step(state, moveAccount, { accountId, afterAccountId });
const star = (state: PlanState, accountId: string, starred = true) =>
  step(state, setAccountStar, { accountId, starred });
const close = (state: PlanState, accountId: string) =>
  step(state, closeAccount, {
    accountId,
    adjustmentTransactionId: uuid(50),
    adjustmentPayeeId: uuid(51),
  });
const cashOf = (state: PlanState) => accountSections(state).open.cash;
const starred = (state: PlanState) => accountSections(state).starred;

describe("the order of accounts (feature 004, US5, FR-014, YR-93)", () => {
  it("puts an account first, or after another of its section, and moves no other section (US5-AS1)", () => {
    const before = plan();
    const first = move(before, three, null);
    expect(accountSections(first).open).toEqual({
      ...accountSections(before).open,
      cash: [three, one, two],
    });
    expect(cashOf(move(first, three, two))).toEqual([one, two, three]);
    expect(cashOf(move(first, two, three))).toEqual([three, two, one]);
    // Where it is already: nothing to record.
    expect(code(first, moveAccount, { accountId: three, afterAccountId: null })).toBe(0);
  });

  it("refuses another section's account, itself, and a closed one on either side (US5-AS2)", () => {
    const closed = close(plan(), two);
    const refusals: [PlanState, string, string | null, string][] = [
      [plan(), one, card, "order.invalid"],
      [plan(), one, one, "order.invalid"],
      [closed, two, null, "account.closed"],
      [closed, one, two, "account.closed"],
      [plan(), uuid(99), null, "ref.missing"],
      [plan(), one, uuid(99), "ref.missing"],
    ];
    for (const [state, accountId, afterAccountId, refusal] of refusals)
      expect(code(state, moveAccount, { accountId, afterAccountId })).toBe(refusal);
  });

  it("lists a new account and one reopened last in their section (US5-AS5)", () => {
    const created = step(plan(), createAccount, {
      accountId: uuid(10),
      name: "New",
      type: "checking",
      transferPayeeId: uuid(11),
    });
    expect(cashOf(created)).toEqual([one, two, three, uuid(10)]);
    expect(created.accountPlaces.filter((p) => p.accountId === uuid(10))).toHaveLength(1);
    const closed = close(created, one);
    expect(cashOf(closed)).toEqual([two, three, uuid(10)]);
    expect(cashOf(step(closed, reopenAccount, { accountId: one }))).toEqual([
      two,
      three,
      uuid(10),
      one,
    ]);
    const migrated = step({ ...closed, actor: migrationActor("person-1") }, updateAccount, {
      accountId: one,
      closed: false,
    });
    expect(cashOf(migrated)).toEqual([two, three, uuid(10), one]);
  });

  it("starts the first account of a section, and drops a deleted one's place", () => {
    const empty = stateOf(planFacts("2026-12").build(), "2026-12-20");
    const input = { accountId: uuid(10), name: "New", type: "cash", transferPayeeId: uuid(11) };
    const created = step(empty, createAccount, input);
    expect(cashOf(created)).toEqual([uuid(10)]);
    expect(step(created, deleteAccount, { accountId: uuid(10) }).accountPlaces).toEqual([]);
  });

  it("takes two offline moves of one section in turn, the later winning where they meet", () => {
    // Both devices saw one, two, three: one member sends three first, the other one last.
    const both = move(move(plan(), three, null), one, two);
    expect(cashOf(both)).toEqual([three, two, one]);
    expect(cashOf(move(both, three, two))).toEqual([two, three, one]);
  });
});

describe("starred accounts (feature 004, US5, FR-015, L-141)", () => {
  it("lists a starred account in both lists, last first given, in an order of its own (US5-AS3)", () => {
    const three3 = star(star(star(plan(), card), one), two);
    expect(starred(three3)).toEqual([card, one, two]);
    expect(cashOf(three3)).toEqual([one, two, three]);
    const moved = step(three3, moveStarredAccount, { accountId: two, afterAccountId: null });
    expect(starred(moved)).toEqual([two, card, one]);
    expect(
      starred(step(moved, moveStarredAccount, { accountId: two, afterAccountId: card })),
    ).toEqual([card, two, one]);
    expect(cashOf(moved)).toEqual([one, two, three]);
    expect(starred(star(moved, card, false))).toEqual([two, one]);
  });

  it("records nothing for a star it has, or a star it lacks removed", () => {
    expect(code(star(plan(), one), setAccountStar, { accountId: one, starred: true })).toBe(0);
    expect(code(plan(), setAccountStar, { accountId: one, starred: false })).toBe(0);
  });

  it("refuses a loan, a tracking account and a closed one, and a move of either not starred", () => {
    const set = (state: PlanState, accountId: string) =>
      code(state, setAccountStar, { accountId, starred: true });
    expect(set(plan(), loan)).toBe("account.type");
    expect(set(plan(), asset)).toBe("account.type");
    expect(set(close(plan(), one), one)).toBe("account.closed");
    expect(set(plan(), uuid(99))).toBe("ref.missing");
    const some = star(star(plan(), one), two);
    for (const [accountId, afterAccountId] of [
      [three, one],
      [one, three],
      [three, null],
      [one, one],
    ])
      expect(code(some, moveStarredAccount, { accountId, afterAccountId })).toBe("order.invalid");
  });

  it("removes the star on closing, by a person or a migration, and reopening keeps it off (US5-AS4)", () => {
    const some = star(star(plan(), card), one);
    const closed = close(some, card);
    expect(starred(closed)).toEqual([one]);
    expect(starred(step(closed, reopenAccount, { accountId: card }))).toEqual([one]);
    const migrated = step({ ...some, actor: migrationActor("person-1") }, updateAccount, {
      accountId: card,
      closed: true,
    });
    expect(starred(migrated)).toEqual([one]);
  });
});

/** An operation as the store records it: each change with the row it replaced. */
const recorded = (before: PlanState, action: string, changes: readonly FactChange[]) => ({
  id: uuid(90),
  action,
  actor: before.actor,
  groupId: null,
  undoes: null,
  changes: changes.map((c) => {
    const prior = rowAt(before, c.type, c.op === "delete" ? c.key : c.row);
    if (prior === undefined) throw new Error("these steps only update");
    return { ...c, prior };
  }),
});

it("refuses to star a closed account by undoing the star's removal (T022)", () => {
  const before = star(plan(), one);
  const removal = runAction(setAccountStar, before, { accountId: one, starred: false });
  if (!removal.ok) throw new Error(removal.error.message);
  const history = [recorded(before, "setAccountStar", removal.changes)];
  const undo = (state: PlanState) =>
    runAction(
      undoOperation,
      { ...state, history },
      {
        target: uuid(90),
        at: "2026-12-20T10:00:00.000Z",
      },
    );
  const removed = applyChanges(before, removal.changes);
  expect(undo(close(removed, one))).toMatchObject({ ok: false, error: { code: "undo.changed" } });
  expect(undo(removed)).toMatchObject({ ok: true });
});

it("undoes a rename after another member moved the account (research R6)", () => {
  const before: UndoState = { ...plan(), history: [] };
  const rename = runAction(updateAccount, before, { accountId: one, name: "Everyday" });
  if (!rename.ok) throw new Error(rename.error.message);
  const operation = recorded(before, "updateAccount", rename.changes);
  const moved = move({ ...applyChanges(before, rename.changes), actor: "person-2" }, one, three);
  const undone = runAction(
    undoOperation,
    { ...moved, actor: before.actor, history: [operation] },
    { target: uuid(90), at: "2026-12-20T10:00:00.000Z" },
  );
  if (!undone.ok) throw new Error(undone.error.message);
  const after = applyChanges(moved, undone.changes);
  expect(after.accounts.find((a) => a.id === one)?.name).toBe(one);
  expect(cashOf(after)).toEqual([two, three, one]);
});

it("removes the star on closing, and undoing the closing brings it back (Lab L-147)", () => {
  const before = star(star(plan(), one), two);
  const closing = runAction(closeAccount, before, {
    accountId: one,
    adjustmentTransactionId: uuid(50),
    adjustmentPayeeId: uuid(51),
  });
  if (!closing.ok) throw new Error(closing.error.message);
  const closed = applyChanges(before, closing.changes);
  expect(starred(closed)).toEqual([two]);
  const undone = runAction(
    undoOperation,
    { ...closed, history: [recorded(before, "closeAccount", closing.changes)] },
    { target: uuid(90), at: "2026-12-20T12:00:00.000Z" },
  );
  if (!undone.ok) throw new Error(undone.error.message);
  expect(starred(applyChanges(closed, undone.changes))).toEqual([one, two]);
});
