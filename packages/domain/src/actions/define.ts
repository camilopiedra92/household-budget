import type * as z from "zod";
import type { ObjectTypeName, RowOf } from "../ontology/objects.ts";
import type { ActionError } from "./errors.ts";

/** One fact change an Action produces; the store applies them in order, in one transaction. */
export type FactChange =
  | {
      [N in ObjectTypeName]: { readonly op: "insert"; readonly type: N; readonly row: RowOf<N> };
    }[ObjectTypeName]
  | {
      readonly op: "update";
      readonly type: ObjectTypeName;
      readonly row: Readonly<Record<string, unknown>>;
    }
  | {
      readonly op: "delete";
      readonly type: ObjectTypeName;
      readonly key: Readonly<Record<string, unknown>>;
    };

/**
 * An Action: the only way to change facts (constitution III). Its input is validated, its
 * preconditions are checked against the facts they need, and only then does `apply` describe
 * the changes. Everything here is pure; the store loads the state and persists the changes.
 */
export interface Action<S, I> {
  readonly name: string;
  readonly input: z.ZodType<I>;
  readonly preconditions: (state: S, input: I) => ActionError | null;
  readonly apply: (state: S, input: I) => readonly FactChange[];
  /** For undo and redo: the operation or group this one reverses, recorded as Operation.undoes. */
  readonly undoes?: (input: I) => string;
  /** Runs on a plan its owner deleted, which refuses every other Action: restorePlan (R8). */
  readonly onDeletedPlan?: true;
}

export type ActionResult =
  | { readonly ok: true; readonly changes: readonly FactChange[]; readonly undoes?: string }
  | { readonly ok: false; readonly error: ActionError };

export const defineAction = <S, I>(action: Action<S, I>): Action<S, I> => action;

/** Whether an Action's state is a deleted plan's; createPlan and createPerson run on none. */
const isDeletedPlan = (state: unknown): boolean =>
  typeof state === "object" &&
  state !== null &&
  "planDeletion" in state &&
  state.planDeletion !== null;

export function runAction<S, I>(action: Action<S, I>, state: S, rawInput: unknown): ActionResult {
  // One gate for every Action, before its input is read (feature 004, FR-011; YR-95).
  if (action.onDeletedPlan !== true && isDeletedPlan(state)) {
    return { ok: false, error: { code: "plan.deleted", message: "the plan's owner deleted it" } };
  }
  const parsed = action.input.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: "input.invalid",
        message: parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
        details: parsed.error.issues,
      },
    };
  }
  const refused = action.preconditions(state, parsed.data);
  if (refused) return { ok: false, error: refused };
  const changes = action.apply(state, parsed.data);
  return action.undoes === undefined
    ? { ok: true, changes }
    : { ok: true, changes, undoes: action.undoes(parsed.data) };
}
