import { objectTypes, type ObjectTypeName, type PlanState } from "../ontology/objects.ts";
import type { FactChange } from "./define.ts";

/** A plan's facts and history, whoever asks and whenever. */
export type PlanContents = Omit<PlanState, "today" | "actor">;

const collections = {
  Account: "accounts",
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
  if (type === "Person" || type === "Operation") return undefined;
  const rows = state[collections[type]] as unknown as Row[];
  return rows.find((r) => sameKey(type, r, key));
}

/**
 * A plan after an Action's changes, as the store would hold it once they are written, so a
 * batch need not read the plan back after each Action. Each change finds its row by key:
 * O(rows) per change, which a batch of a full migration (about 8,000 changes) bears easily.
 */
export function applyChanges<S extends PlanContents>(state: S, changes: readonly FactChange[]): S {
  let next = state;
  for (const change of changes) next = applyChange(next, change);
  return next;
}

function applyChange<S extends PlanContents>(state: S, change: FactChange): S {
  if (change.type === "Plan") {
    if (change.op === "delete") throw new Error("a plan is not deleted here");
    return { ...state, plan: { ...state.plan, ...change.row } };
  }
  if (change.type === "MigrationSource") {
    if (change.op === "delete") throw new Error("a migration source is not deleted");
    return {
      ...state,
      migrationSource: { ...state.migrationSource, ...change.row } as S["migrationSource"],
    };
  }
  if (change.type === "Person" || change.type === "Operation") {
    throw new Error(`${change.type} is not part of a plan's state`);
  }
  const name = collections[change.type];
  const rows = state[name] as unknown as Row[];
  const key = change.op === "delete" ? change.key : change.row;
  const index = rows.findIndex((r) => sameKey(change.type, r, key));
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
  return { ...state, [name]: next };
}
