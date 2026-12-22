import { objectTypes, type ObjectTypeName, type PlanState } from "../ontology/objects.ts";
import type { FactChange } from "./define.ts";

/** A plan's facts and history, whoever asks and whenever. */
export type PlanContents = Omit<PlanState, "today" | "actor">;

const collections = {
  Account: "accounts",
  AccountPlace: "accountPlaces",
  CategoryGroup: "categoryGroups",
  Category: "categories",
  Target: "targets",
  TargetSnooze: "targetSnoozes",
  ExpectedIncome: "expectedIncomes",
  Payee: "payees",
  ScheduledTransaction: "scheduledTransactions",
  ScheduledSubtransaction: "scheduledSubtransactions",
  Transaction: "transactions",
  Subtransaction: "subtransactions",
  Assignment: "assignments",
  MoneyMovement: "moneyMovements",
  MoneyMovementGroup: "moneyMovementGroups",
  MonthNote: "monthNotes",
  SavedView: "savedViews",
  SavedViewCategory: "savedViewCategories",
  SavedViewPlace: "savedViewPlaces",
  PresetViewPlace: "presetViewPlaces",
  PlanMember: "members",
  PayeeRenameRule: "payeeRenameRules",
  BlockedImportId: "blockedImportIds",
  MatchedPartner: "matchedPartners",
} as const satisfies Partial<Record<ObjectTypeName, keyof PlanContents>>;

type Row = Record<string, unknown>;

const sameKey = (type: ObjectTypeName, a: Row, b: Row): boolean =>
  objectTypes[type].key.every((field) => a[field] === b[field]);

/** Every row of a plan-scoped type: none for a type no plan holds as a list. */
export function rowsOf(state: PlanContents, type: ObjectTypeName): readonly Row[] {
  if (type === "Plan") return [state.plan];
  if (type === "MigrationSource")
    return state.migrationSource === null ? [] : [state.migrationSource];
  if (type === "PlanDeletion") return state.planDeletion === null ? [] : [state.planDeletion];
  if (type === "Person" || type === "Operation") return [];
  return state[collections[type]];
}

/** The row of a type whose key fields match, or undefined: what a change keyed so would touch. */
export function rowAt(
  state: PlanContents,
  type: ObjectTypeName,
  key: Readonly<Record<string, unknown>>,
): Row | undefined {
  if (type === "Plan") return state.plan;
  if (type === "MigrationSource") return state.migrationSource ?? undefined;
  if (type === "PlanDeletion") return state.planDeletion ?? undefined;
  if (type === "Person" || type === "Operation") return undefined;
  const rows = state[collections[type]] as unknown as Row[];
  return rows.find((r) => sameKey(type, r, key));
}

/** A row's key as one string: two rows share it exactly when `sameKey` says so. */
export function keyString(type: ObjectTypeName, row: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(
    objectTypes[type].key.map((field) => (row[field] === undefined ? [] : row[field])),
  );
}

/**
 * Finds rows of a plan by key through one index per type, built when first asked: for a caller
 * that looks up many rows of one unchanging plan, as undo's checks do (branch review F9).
 */
export function rowIndex(
  state: PlanContents,
): (type: ObjectTypeName, key: Readonly<Record<string, unknown>>) => Row | undefined {
  const byType = new Map<ObjectTypeName, Map<string, Row>>();
  return (type, key) => {
    if (!(type in collections)) return rowAt(state, type, key);
    let index = byType.get(type);
    if (index === undefined) {
      index = new Map(rowsOf(state, type).map((r) => [keyString(type, r), r]));
      byType.set(type, index);
    }
    return index.get(keyString(type, key));
  };
}

/**
 * A plan after an Action's changes, as the store would hold it once they are written, so a
 * batch need not read the plan back after each Action. Each collection is copied once and its
 * rows found through a key index, so the changes cost O(rows + changes): an undo of a
 * 1,000-row import writes 2,000 changes over a plan of thousands of rows (branch review F9).
 * Rows keep their order; an inserted row goes last, as the store returns it.
 */
export function applyChanges<S extends PlanContents>(state: S, changes: readonly FactChange[]): S {
  // Indexing costs a pass over each collection a change touches; a scan per change is cheaper
  // for the few changes most Actions make (an import applies each row's on its own).
  if (changes.length <= indexedFrom) return changes.reduce(applyOne, state);
  const working = new Map<
    keyof typeof collections,
    { rows: (Row | undefined)[]; at: Map<string, number> }
  >();
  let next = state;
  for (const change of changes) {
    if (!(change.type in collections)) {
      next = applySingleton(next, change);
      continue;
    }
    const type = change.type as keyof typeof collections;
    let set = working.get(type);
    if (set === undefined) {
      const rows = [...(next[collections[type]] as unknown as Row[])];
      set = { rows, at: new Map(rows.map((r, i) => [keyString(type, r), i])) };
      working.set(type, set);
    }
    const key = keyString(type, change.op === "delete" ? change.key : change.row);
    const index = set.at.get(key);
    if (change.op === "insert") {
      if (index !== undefined) throw new Error(`${change.type} inserted twice`);
      set.at.set(key, set.rows.length);
      set.rows.push(change.row);
    } else if (index === undefined) {
      throw new Error(`${change.type} ${change.op} of a missing row`);
    } else if (change.op === "update") {
      set.rows[index] = { ...set.rows[index], ...change.row };
    } else {
      set.rows[index] = undefined;
      set.at.delete(key);
    }
  }
  for (const [type, set] of working) {
    next = { ...next, [collections[type]]: set.rows.filter((r) => r !== undefined) };
  }
  return next;
}

/** The batch size from which applyChanges indexes rows: measured by the engine benches. */
const indexedFrom = 64;

/** One change, its row found by a scan. */
function applyOne<S extends PlanContents>(state: S, change: FactChange): S {
  if (!(change.type in collections)) return applySingleton(state, change);
  const type = change.type as keyof typeof collections;
  const rows = state[collections[type]] as unknown as Row[];
  const key = change.op === "delete" ? change.key : change.row;
  const index = rows.findIndex((r) => sameKey(type, r, key));
  const next = [...rows];
  if (change.op === "insert") {
    if (index !== -1) throw new Error(`${change.type} inserted twice`);
    next.push(change.row);
  } else if (index === -1) {
    throw new Error(`${change.type} ${change.op} of a missing row`);
  } else if (change.op === "update") {
    next[index] = { ...next[index], ...change.row };
  } else {
    next.splice(index, 1);
  }
  return { ...state, [collections[type]]: next };
}

function applySingleton<S extends PlanContents>(state: S, change: FactChange): S {
  if (change.type === "Plan") {
    if (change.op === "delete") throw new Error("a plan is not deleted here");
    return { ...state, plan: { ...state.plan, ...change.row } };
  }
  if (change.type === "PlanDeletion") {
    if (change.op === "update") throw new Error("a plan's deletion is not changed");
    return { ...state, planDeletion: change.op === "insert" ? change.row : null };
  }
  if (change.type === "MigrationSource") {
    if (change.op === "delete") throw new Error("a migration source is not deleted");
    return {
      ...state,
      migrationSource: { ...state.migrationSource, ...change.row } as S["migrationSource"],
    };
  }
  throw new Error(`${change.type} is not part of a plan's state`);
}
