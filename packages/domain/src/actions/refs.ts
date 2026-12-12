import type { ObjectTypeName } from "../ontology/objects.ts";
import type { ActionError } from "./errors.ts";

/** What a reference refusal names, so the store can tell a missing id from another plan's. */
export interface RefDetails {
  readonly type: ObjectTypeName;
  readonly id: string;
}

/**
 * Checks that a referenced row exists in the plan (FR-004). A row of another plan in the state
 * is `ref.crossPlan`. A row absent from the state is `ref.missing`, with the type and id as
 * details: the state holds one plan, so the store checks whether that id is another plan's and
 * reports `ref.crossPlan` if so (store/src/apply.ts).
 */
export function checkRef(
  rows: readonly { readonly id: string; readonly planId: string }[],
  id: string,
  planId: string,
  type: ObjectTypeName,
): ActionError | null {
  const row = rows.find((r) => r.id === id);
  const details: RefDetails = { type, id };
  if (row === undefined) return { code: "ref.missing", message: `no ${type} ${id}`, details };
  if (row.planId !== planId) {
    return { code: "ref.crossPlan", message: `${type} ${id} belongs to another plan`, details };
  }
  return null;
}
