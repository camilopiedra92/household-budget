import type { ActionError } from "./errors.ts";

/**
 * Checks that a referenced row exists in the plan (FR-004). A row of another plan in the state
 * is `ref.crossPlan`; a row absent from the plan's state is `ref.missing` (the store maps an id
 * that exists only in another plan to `ref.crossPlan`, T035).
 */
export function checkRef(
  rows: readonly { readonly id: string; readonly planId: string }[],
  id: string,
  planId: string,
  what: string,
): ActionError | null {
  const row = rows.find((r) => r.id === id);
  if (row === undefined) return { code: "ref.missing", message: `no ${what} ${id}` };
  if (row.planId !== planId)
    return { code: "ref.crossPlan", message: `${what} ${id} belongs to another plan` };
  return null;
}
