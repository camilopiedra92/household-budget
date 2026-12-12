import type { ObjectTypeName } from "../ontology/objects.ts";
import type { ActionError } from "./errors.ts";

/**
 * Checks that a referenced row exists in the plan (FR-004). A row of another plan is answered
 * exactly as a missing one: telling them apart would confirm that an id exists in a plan the
 * caller may not belong to (owner's decision, 2026-12-12; register YA-15).
 */
export function checkRef(
  rows: readonly { readonly id: string; readonly planId: string }[],
  id: string,
  planId: string,
  type: ObjectTypeName,
): ActionError | null {
  return rows.some((r) => r.id === id && r.planId === planId)
    ? null
    : { code: "ref.missing", message: `no ${type} ${id}` };
}
