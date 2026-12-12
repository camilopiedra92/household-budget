/** The stable error codes of contracts/actions.md; screens localise them by code. */
export const errorCodes = [
  "input.invalid",
  "amount.precision",
  "amount.unsafe",
  "split.sum",
  "split.parts",
  "date.future",
  "ref.missing",
  "id.taken",
  "operation.reused",
  "transfer.category",
  "loan.pairedCategory",
  "membership.notOwner",
  "delete.referenced",
  "category.system",
  "name.taken",
  "delete.reassignmentRequired",
  "actor.migrationOnly",
] as const;
export type ErrorCode = (typeof errorCodes)[number];

export interface ActionError {
  readonly code: ErrorCode;
  /** English, for logs (constitution VIII); never shown to a person as is. */
  readonly message: string;
  readonly details?: unknown;
}
