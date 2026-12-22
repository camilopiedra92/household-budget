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
  "target.invalid",
  "target.category",
  "target.snooze",
  "schedule.date",
  "schedule.stale",
  "schedule.closedAccount",
  "autoAssign.empty",
  "autoAssign.changed",
  "reconcile.account",
  "transaction.reconciled",
  // Feature 003 (contracts/actions.md, New error codes).
  "import.format",
  "import.duplicate",
  "match.account",
  "match.taken",
  "match.notImported",
  "match.partnerUnknown",
  "transaction.approved",
  "payee.system",
  "account.type",
  "transfer.self",
  "move.target",
  "bulk.payeeRename",
  "bulk.cardPayment",
  "range.invalid",
  "undo.changed",
  "undo.done",
  "undo.notOwn",
  "undo.unsupported",
  "plan.notOwner",
  // Feature 004 (contracts/actions.md, New error codes).
  "account.closed",
  "order.invalid",
  "view.limit",
  "plan.deleted",
] as const;
export type ErrorCode = (typeof errorCodes)[number];

export interface ActionError {
  readonly code: ErrorCode;
  /** English, for logs (constitution VIII); never shown to a person as is. */
  readonly message: string;
  readonly details?: unknown;
}
