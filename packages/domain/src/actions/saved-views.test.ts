import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { viewOrder } from "../engine/views.ts";
import type { PlanState } from "../ontology/objects.ts";
import { createAccount, deleteAccount } from "./accounts.ts";
import { migrationActor } from "./actor.ts";
import { applyChanges, rowAt } from "./apply-changes.ts";
import { deleteCategory } from "./categories.ts";
import { runAction, type Action } from "./define.ts";
import { createPlan } from "./plan.ts";
import { createSavedView, deleteSavedView, moveView, updateSavedView } from "./saved-views.ts";
import { redoOperation, undoOperation, type RecordedChange, type UndoState } from "./undo.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [food, rent, card, gone] = [1, 2, 3, 4].map(uuid) as [string, string, string, string];
const at = "2026-12-20T10:00:00.000Z";

/** Food and Rent, a card's payment category, one deleted category; the four presets' places. */
function plan(): PlanState {
  const facts = planFacts("2026-12").categoryNamed(food).categoryNamed(rent).build();
  const [first] = facts.categories.filter((c) => c.id === food);
  if (first === undefined) throw new Error("the builder adds Food");
  return {
    ...stateOf(
      {
        ...facts,
        categories: [
          ...facts.categories,
          { ...first, id: card, name: "Card", kind: "creditCardPayment" },
          { ...first, id: gone, name: "Gone", deleted: true, hidden: true },
        ],
      },
      "2026-12-20",
    ),
    presetViewPlaces: (["underfunded", "overfunded", "moneyAvailable", "snoozed"] as const).map(
      (preset, sortOrder) => ({ planId: "plan", preset, sortOrder }),
    ),
  };
}

const step = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown): PlanState => {
  const result = runAction(action, state, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.code} ${result.error.message}`);
  return applyChanges(state, result.changes);
};
const code = <I>(state: PlanState, action: Action<PlanState, I>, input: unknown) => {
  const result = runAction(action, state, input);
  return result.ok ? result.changes.length : result.error.code;
};
const saved = (state: PlanState, n: number, name: string, categoryIds: string[] = []) =>
  step(state, createSavedView, { viewId: uuid(n), name, categoryIds });
const held = (state: PlanState, n: number) =>
  state.savedViewCategories
    .filter((c) => c.viewId === uuid(n))
    .map((c) => c.categoryId)
    .sort();
/** As many saved views as asked, from id 100 on. */
const withViews = (count: number) =>
  Array.from({ length: count }, (_, n) => n).reduce(
    (state, n) => saved(state, 100 + n, `View ${String(n)}`, [food]),
    plan(),
  );

describe("saved views (feature 004, US6, FR-018; register YR-94, L-150)", () => {
  it("saves a view last in the one order, renames it, and deletes it (US6-AS3)", () => {
    const one = saved(plan(), 10, "  Bills ", [food, card]);
    expect(one.savedViews).toEqual([
      { id: uuid(10), planId: "plan", name: "Bills", nameKey: "bills" },
    ]);
    expect(held(one, 10)).toEqual([food, card].sort());
    const two = saved(one, 11, "Fun", [food]);
    expect(two.savedViewPlaces.map((v) => v.sortOrder)).toEqual([4, 5]);
    const renamed = step(two, updateSavedView, { viewId: uuid(10), name: "Fixed" });
    expect(renamed.savedViews[0]).toMatchObject({ name: "Fixed", nameKey: "fixed" });
    expect(held(renamed, 10)).toEqual(held(two, 10));
    const deleted = step(renamed, deleteSavedView, { viewId: uuid(10) });
    expect(deleted.savedViews.map((v) => v.id)).toEqual([uuid(11)]);
    // A category in two views stays in the other.
    expect(deleted.savedViewCategories).toEqual([
      { viewId: uuid(11), categoryId: food, planId: "plan" },
    ]);
  });

  it("takes the categories given as the whole set, writing only what changes, down to none (US6-AS3)", () => {
    const one = saved(plan(), 10, "Bills", [food, card]);
    const input = { viewId: uuid(10), categoryIds: [rent, card] };
    expect(code(one, updateSavedView, input)).toBe(2);
    const other = step(one, updateSavedView, input);
    expect(held(other, 10)).toEqual([rent, card].sort());
    expect(code(other, updateSavedView, input)).toBe(0);
    const none = step(other, updateSavedView, { viewId: uuid(10), categoryIds: [] });
    expect([held(none, 10), none.savedViews.length]).toEqual([[], 1]);
    expect(saved(plan(), 10, "Empty").savedViews).toHaveLength(1);
  });

  it("refuses a 13th view, and nothing else, once 12 are saved (US6-AS4)", () => {
    const full = withViews(12);
    const more = { viewId: uuid(200), name: "More", categoryIds: [] };
    expect(code(withViews(11), createSavedView, more)).toBe(2);
    expect(code(full, createSavedView, more)).toBe("view.limit");
    expect(code(full, updateSavedView, { viewId: uuid(100), name: "More" })).toBe(1);
  });

  it("refuses a name taken, a preset's, All's, none, or one over 50 characters (US6-AS5)", () => {
    const one = saved(saved(plan(), 10, "Bills"), 11, "Fun");
    const refusals: [string, string][] = [
      ["bills", "name.taken"],
      [" BILLS ", "name.taken"],
      ["ALL", "name.taken"],
      ["overspent", "name.taken"],
      ["Underfunded", "name.taken"],
      ["Overfunded", "name.taken"],
      ["money available", "name.taken"],
      ["Snoozed", "name.taken"],
      ["", "input.invalid"],
      ["   ", "input.invalid"],
      ["x".repeat(51), "input.invalid"],
    ];
    for (const [name, refusal] of refusals) {
      expect(code(one, createSavedView, { viewId: uuid(12), name, categoryIds: [] })).toBe(refusal);
      expect(code(one, updateSavedView, { viewId: uuid(11), name })).toBe(refusal);
    }
    const long = ` ${"x".repeat(50)} `;
    expect(code(one, createSavedView, { viewId: uuid(12), name: long, categoryIds: [] })).toBe(2);
    // Its own name in another case is not taken; as it is already, nothing to write.
    expect(
      step(one, updateSavedView, { viewId: uuid(10), name: "BILLS" }).savedViews[0]?.name,
    ).toBe("BILLS");
    expect(code(one, updateSavedView, { viewId: uuid(10), name: "Bills" })).toBe(0);
  });

  it("refuses a category repeated, deleted, unknown or internal, and a view that is not there", () => {
    const one = saved(plan(), 10, "Bills");
    const refusals: [string[], string][] = [
      [[food, food], "input.invalid"],
      [[gone], "ref.missing"],
      [[uuid(99)], "ref.missing"],
      [["uncategorized"], "input.invalid"],
    ];
    const internal = uuid(5);
    const withInternal: PlanState = {
      ...one,
      categories: one.categories.map((c) =>
        c.kind === "uncategorized" ? { ...c, id: internal } : c,
      ),
    };
    for (const [categoryIds, refusal] of [...refusals, [[internal], "category.system"]] as const) {
      const input = { viewId: uuid(11), name: "Other", categoryIds };
      expect(code(withInternal, createSavedView, input)).toBe(refusal);
      expect(code(withInternal, updateSavedView, { viewId: uuid(10), categoryIds })).toBe(refusal);
    }
    expect(code(one, updateSavedView, { viewId: uuid(99), name: "X" })).toBe("ref.missing");
    expect(code(one, deleteSavedView, { viewId: uuid(99) })).toBe("ref.missing");
  });

  it("holds a hidden category (US6-AS2)", () => {
    const state = plan();
    const hidden = {
      ...state,
      categories: state.categories.map((c) => (c.id === food ? { ...c, hidden: true } : c)),
    };
    expect(held(saved(hidden, 10, "Bills", [food]), 10)).toEqual([food]);
  });
});

describe("the order of views (feature 004, US6-AS6, FR-018; L-150)", () => {
  const moving = (state: PlanState, view: string, after: string | null) =>
    step(state, moveView, { view, after });
  const two = () => saved(saved(plan(), 10, "Bills"), 11, "Fun");
  const presets = ["underfunded", "overfunded", "moneyAvailable", "snoozed"];

  it("mixes saved and preset views, Overspent staying first", () => {
    expect(viewOrder(two())).toEqual(["overspent", ...presets, uuid(10), uuid(11)]);
    const mixed = moving(moving(two(), uuid(11), null), "snoozed", uuid(11));
    expect(viewOrder(mixed)).toEqual([
      "overspent",
      uuid(11),
      "snoozed",
      "underfunded",
      "overfunded",
      "moneyAvailable",
      uuid(10),
    ]);
    // Down again, and where it is already: nothing to write.
    expect(viewOrder(moving(mixed, uuid(11), "moneyAvailable"))).toEqual([
      "overspent",
      "snoozed",
      "underfunded",
      "overfunded",
      "moneyAvailable",
      uuid(11),
      uuid(10),
    ]);
    expect(code(mixed, moveView, { view: uuid(11), after: null })).toBe(0);
  });

  it("refuses All, Overspent and itself on either side, and a view that is not there", () => {
    const refusals: [string, string | null, string][] = [
      ["all", null, "order.invalid"],
      ["overspent", null, "order.invalid"],
      [uuid(10), "all", "order.invalid"],
      ["snoozed", "overspent", "order.invalid"],
      ["snoozed", "snoozed", "order.invalid"],
      [uuid(10), uuid(10), "order.invalid"],
      [uuid(99), null, "ref.missing"],
      [uuid(10), uuid(99), "ref.missing"],
      ["other", null, "input.invalid"],
    ];
    for (const [view, after, refusal] of refusals)
      expect(code(two(), moveView, { view, after })).toBe(refusal);
  });

  it("gives a tie to the presets, by name, then to the lower id", () => {
    const tied = {
      ...two(),
      savedViewPlaces: [...two().savedViewPlaces].reverse().map((v) => ({ ...v, sortOrder: 0 })),
      presetViewPlaces: plan().presetViewPlaces.map((p) => ({ ...p, sortOrder: 0 })),
    };
    const order = ["overspent", ...[...presets].sort(), uuid(10), uuid(11)];
    expect(viewOrder(tied)).toEqual(order);
    // Moving from a tie numbers it.
    const moved = moving(tied, uuid(11), uuid(10));
    expect(viewOrder(moved)).toEqual(order);
    expect(moved.savedViewPlaces.map((v) => v.sortOrder).sort()).toEqual([4, 5]);
  });

  it("takes two offline edits in turn, the later winning where they meet (EC)", () => {
    expect(viewOrder(moving(moving(two(), uuid(10), null), uuid(11), null)).slice(1, 3)).toEqual([
      uuid(11),
      uuid(10),
    ]);
    const edit = (state: PlanState, name: string, categoryIds: string[]) =>
      step(state, updateSavedView, { viewId: uuid(10), name, categoryIds });
    const both = edit(edit(two(), "Mine", [food]), "Theirs", [rent]);
    expect(both.savedViews.find((v) => v.id === uuid(10))?.name).toBe("Theirs");
    expect(held(both, 10)).toEqual([rent]);
  });
});

/** A step, and its operation as the store records it. */
function recorded<S extends PlanState, I>(before: S, action: Action<S, I>, input: unknown) {
  const result = runAction(action, before, input);
  if (!result.ok) throw new Error(`${action.name}: ${result.error.message}`);
  const operation = {
    id: uuid(900),
    action: action.name,
    actor: before.actor,
    groupId: null,
    undoes: null,
    changes: result.changes.map((c): RecordedChange => {
      const prior =
        c.op === "insert" ? undefined : rowAt(before, c.type, c.op === "delete" ? c.key : c.row);
      return prior === undefined ? c : { ...c, prior };
    }),
  };
  return { after: applyChanges(before, result.changes), history: [operation] };
}
const undo = (state: PlanState, history: UndoState["history"]) =>
  runAction(undoOperation, { ...state, history }, { target: uuid(900), at });

describe("a category that leaves its views (feature 004, US6-AS7, research R7)", () => {
  const two = () => saved(saved(plan(), 10, "Bills", [food, rent]), 11, "Fun", [food]);

  it("goes from every view when deleted, by a person or a migration, and comes back on undo", () => {
    for (const actor of ["person-1", migrationActor("person-1")]) {
      const before = { ...two(), actor };
      const { after, history } = recorded(before, deleteCategory, {
        categoryId: food,
        movementIds: [],
        movedAt: at,
      });
      expect([held(after, 10), held(after, 11), after.savedViews.length]).toEqual([[rent], [], 2]);
      if (actor !== "person-1") continue;
      const undone = undo(after, history);
      if (!undone.ok) throw new Error(undone.error.message);
      const back = applyChanges(after, undone.changes);
      expect([held(back, 10), held(back, 11)]).toEqual([[food, rent].sort(), [food]]);
    }
  });

  it("stays deleted while a view it was in is gone", () => {
    const { after, history } = recorded(two(), deleteCategory, {
      categoryId: food,
      movementIds: [],
      movedAt: at,
    });
    const gone = step(after, deleteSavedView, { viewId: uuid(11) });
    expect(undo(gone, history)).toMatchObject({ ok: false, error: { code: "undo.changed" } });
  });

  it("is not deleted again by a redo while a view made since holds it", () => {
    const opened = step(plan(), createAccount, {
      accountId: uuid(30),
      name: "Visa",
      type: "creditCard",
      transferPayeeId: uuid(31),
      paymentCategoryId: uuid(32),
      paymentGroupId: uuid(33),
    });
    const deletions: [string, ReturnType<typeof recorded>][] = [
      [food, recorded(opened, deleteCategory, { categoryId: food, movementIds: [], movedAt: at })],
      [uuid(32), recorded(opened, deleteAccount, { accountId: uuid(30) })],
    ];
    for (const [category, { after, history }] of deletions) {
      const deleted: UndoState = { ...after, history };
      const undone = recorded(deleted, undoOperation, {
        target: uuid(900),
        at,
      });
      const steps = [
        ...history,
        ...undone.history.map((o) => ({ ...o, id: uuid(901), undoes: uuid(900) })),
      ];
      const redo = (state: PlanState) =>
        runAction(redoOperation, { ...state, history: steps }, { target: uuid(901), at });
      const viewed = saved(undone.after, 10, "Bills", [category]);
      expect(redo(viewed)).toMatchObject({ ok: false, error: { code: "undo.changed" } });
      const left = step(viewed, updateSavedView, { viewId: uuid(10), categoryIds: [] });
      expect(redo(left)).toMatchObject({ ok: true });
    }
  });

  it("goes with its card, and comes back with it", () => {
    const cardAccount = uuid(30);
    const opened = step(plan(), createAccount, {
      accountId: cardAccount,
      name: "Visa",
      type: "creditCard",
      transferPayeeId: uuid(31),
      paymentCategoryId: uuid(32),
      paymentGroupId: uuid(33),
    });
    const before = saved(opened, 10, "Bills", [uuid(32), rent]);
    const { after, history } = recorded(before, deleteAccount, { accountId: cardAccount });
    expect(held(after, 10)).toEqual([rent]);
    const undone = undo(after, history);
    if (!undone.ok) throw new Error(undone.error.message);
    expect(held(applyChanges(after, undone.changes), 10)).toEqual([rent, uuid(32)].sort());
  });
});

it("undoes a view's rename after another member moved it (T027, as R6 for accounts)", () => {
  const one = saved(plan(), 10, "Bills", [food]);
  const { after, history } = recorded(one, updateSavedView, { viewId: uuid(10), name: "Fixed" });
  const moved = step({ ...after, actor: "person-2" }, moveView, { view: uuid(10), after: null });
  const undone = undo({ ...moved, actor: one.actor }, history);
  if (!undone.ok) throw new Error(undone.error.message);
  const back = applyChanges(moved, undone.changes);
  expect(back.savedViews.map((v) => v.name)).toEqual(["Bills"]);
  expect(viewOrder(back)[1]).toBe(uuid(10));
});

describe("undoing a view's deletion (research R7)", () => {
  const deletion = (before: PlanState) => recorded(before, deleteSavedView, { viewId: uuid(100) });

  it("brings it back whole with 12 others, a 13th, and none is created until there is room", () => {
    const before = withViews(12);
    const { after, history } = deletion(before);
    const full = saved(after, 200, "More");
    const undone = undo(full, history);
    if (!undone.ok) throw new Error(undone.error.message);
    const back = applyChanges(full, undone.changes);
    expect(back.savedViews).toHaveLength(13);
    expect(held(back, 100)).toEqual([food]);
    expect(code(back, createSavedView, { viewId: uuid(201), name: "Y", categoryIds: [] })).toBe(
      "view.limit",
    );
  });

  it("is refused once another view has its name", () => {
    const { after, history } = deletion(withViews(1));
    expect(undo(saved(after, 200, "VIEW 0"), history)).toMatchObject({
      ok: false,
      error: { code: "undo.changed" },
    });
  });
});

it("gives a new plan the four movable presets, in the order YNAB lists them (R7, L-150)", () => {
  const result = runAction(createPlan, null, {
    planId: uuid(1),
    ownerId: uuid(2),
    name: "Home",
    currency: "USD",
    dateFormat: "YYYY-MM-DD",
    timeZone: "UTC",
    firstMonth: "2026-12",
    internalGroupId: uuid(3),
    readyToAssignCategoryId: uuid(4),
    uncategorizedCategoryId: uuid(5),
  });
  if (!result.ok) throw new Error(result.error.message);
  expect(result.changes.filter((c) => c.type === "PresetViewPlace")).toEqual(
    ["underfunded", "overfunded", "moneyAvailable", "snoozed"].map((preset, sortOrder) => ({
      op: "insert",
      type: "PresetViewPlace",
      row: { planId: uuid(1), preset, sortOrder },
    })),
  );
});
