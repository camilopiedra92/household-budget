import * as z from "zod";
import { money } from "../money/money.ts";
import { f } from "../ontology/fields.ts";
import {
  flagColors,
  loanAccountTypes,
  scheduleFrequencies,
  type PlanState,
  type RowOf,
} from "../ontology/objects.ts";
import { isTooOverdue, nextDate } from "../engine/schedules.ts";
import { addMonthsToDate, isoDate, type IsoDate } from "../time/time.ts";
import { isMigration, migrationOnly } from "./actor.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { withDefaultUpkeep } from "./payee-defaults.ts";
import { checkRef } from "./refs.ts";
import {
  checkAmount,
  checkEntry,
  checkTransaction,
  loanCategoryFor,
  pairedLoan,
  transactionChanges,
  transferPayee,
  type TransactionInput,
} from "./transactions.ts";

const partInput = z.object({
  subtransactionId: f.id().schema,
  amount: z.number(),
  categoryId: f.id().schema.nullish(),
  payeeId: f.id().schema.nullish(),
  memo: z.string().min(1).nullish(),
  transferAccountId: f.id().schema.nullish(),
});

const createInput = z.object({
  scheduledTransactionId: f.id().schema,
  accountId: f.id().schema,
  frequency: z.enum(scheduleFrequencies),
  /** The next occurrence; a new schedule's anchor too (research R5, Lab L-98). */
  date: f.date().schema,
  /** Milliunits; checked against the safe range and the plan's step by the preconditions. */
  amount: z.number(),
  payeeId: f.id().schema.nullish(),
  categoryId: f.id().schema.nullish(),
  transferAccountId: f.id().schema.nullish(),
  memo: z.string().min(1).nullish(),
  flagColor: z.enum(flagColors).nullish(),
  /** A split's parts (FR-016); the schedule then carries no category and no transfer. */
  subtransactions: z.array(partInput).optional(),
  /** YNAB's `date_first`, when it differs from the next date; only a migration gives it. */
  dateFirst: f.date().schema.optional(),
});
type CreateInput = z.infer<typeof createInput>;

const FIRST_DATE = isoDate("2000-01-01");

/**
 * A person's schedule takes a next date from 2000-01-01 to ten years after today, as YNAB's web
 * app does (FR-007; register YR-41, Lab L-86); a later date, which the web app silently records
 * as a transaction dated today, is refused instead (kept ours). A migration keeps YNAB's dates.
 */
function checkDate(state: PlanState, date: IsoDate): ActionError | null {
  if (isMigration(state.actor)) return null;
  const last = addMonthsToDate(state.today, 120);
  return date < FIRST_DATE || date > last
    ? { code: "schedule.date", message: `${date} is outside ${FIRST_DATE} to ${last}` }
    : null;
}

/**
 * A schedule is an entry not yet made: its account must be open (FR-007, research R6) and its
 * lines follow a transaction's rules (FR-003, FR-015, FR-016), with no pair id until entered.
 */
function checkSchedule(
  state: PlanState,
  input: CreateInput,
  stored?: CreateInput,
): ActionError | null {
  const badAmount = checkAmount(state, input.amount);
  if (badAmount) return badAmount;
  const missing = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
  const account = state.accounts.find((a) => a.id === input.accountId);
  if (missing || account === undefined) return missing;
  // YNAB keeps a schedule in an account closed after it (Lab L-100), so a migration carries
  // one into an account the store already holds as closed (FR-023, feature 002 review).
  if (account.closed && !isMigration(state.actor)) {
    return { code: "schedule.closedAccount", message: "a closed account takes no schedule" };
  }
  const entry = (given: CreateInput) => ({ ...given, transactionId: given.scheduledTransactionId });
  return checkEntry(state, entry(input), account, stored && entry(stored));
}

/** A transfer's payee is the other account's transfer payee, as on a transaction (FR-015). */
interface PayeeLeg {
  readonly payeeId?: string | null | undefined;
  readonly transferAccountId?: string | null | undefined;
}
const payeeOf = (state: PlanState, leg: PayeeLeg) =>
  leg.transferAccountId == null
    ? (leg.payeeId ?? null)
    : transferPayee(state, leg.transferAccountId);

type Part = z.infer<typeof partInput>;
type Row = Readonly<Record<string, unknown>>;

function scheduleRow(
  state: PlanState,
  input: CreateInput,
  dateFirst: string | undefined,
): RowOf<"ScheduledTransaction"> {
  return {
    id: input.scheduledTransactionId,
    planId: state.plan.id,
    accountId: input.accountId,
    frequency: input.frequency,
    dateFirst: isoDate(dateFirst ?? input.date),
    dateNext: isoDate(input.date),
    amount: money(input.amount),
    payeeId: payeeOf(state, input),
    categoryId: input.categoryId ?? null,
    transferAccountId: input.transferAccountId ?? null,
    memo: input.memo ?? null,
    flagColor: input.flagColor ?? null,
  };
}

const partRow = (
  state: PlanState,
  scheduleId: string,
  part: Part,
): RowOf<"ScheduledSubtransaction"> => ({
  id: part.subtransactionId,
  scheduledTransactionId: scheduleId,
  amount: money(part.amount),
  categoryId: part.categoryId ?? null,
  transferAccountId: part.transferAccountId ?? null,
  payeeId: payeeOf(state, part),
  memo: part.memo ?? null,
});

/** Creates a scheduled transaction (FR-003; Scheduled Transactions article; research R5). */
export const createScheduledTransaction = defineAction<PlanState, CreateInput>({
  name: "createScheduledTransaction",
  input: createInput,
  preconditions: (state, input) => {
    if (input.dateFirst !== undefined && !isMigration(state.actor)) {
      return migrationOnly("gives a schedule an anchor other than its date");
    }
    return checkDate(state, isoDate(input.date)) ?? checkSchedule(state, input);
  },
  apply: (state, input): FactChange[] => [
    { op: "insert", type: "ScheduledTransaction", row: scheduleRow(state, input, input.dateFirst) },
    ...(input.subtransactions ?? []).map((part): FactChange => ({
      op: "insert",
      type: "ScheduledSubtransaction",
      row: partRow(state, input.scheduledTransactionId, part),
    })),
  ],
});

const updateInput = createInput.partial().extend({
  scheduledTransactionId: f.id().schema,
  /** A split's new parts; null takes the split away; absent keeps them. */
  subtransactions: z.array(partInput).nullish(),
});
type UpdateInput = z.infer<typeof updateInput>;
type Schedule = RowOf<"ScheduledTransaction">;

function findSchedule(state: PlanState, id: string): Schedule | ActionError {
  const missing = checkRef(state.scheduledTransactions, id, state.plan.id, "ScheduledTransaction");
  const row = state.scheduledTransactions.find((s) => s.id === id);
  return missing ?? row ?? { code: "ref.missing", message: `no ScheduledTransaction ${id}` };
}

const partsOf = (state: PlanState, scheduleId: string) =>
  state.scheduledSubtransactions.filter((p) => p.scheduledTransactionId === scheduleId);

/** The schedule as it would be after the edit, in the shape a new one is given. */
function merged(state: PlanState, held: Schedule, patch: UpdateInput): CreateInput {
  const keep = <T>(given: T | undefined, current: T): T => (given === undefined ? current : given);
  const transferAccountId = keep(patch.transferAccountId, held.transferAccountId);
  const heldParts = partsOf(state, held.id).map((p) => ({
    subtransactionId: p.id,
    amount: p.amount,
    categoryId: p.categoryId,
    // A transfer's payee is derived, never given (FR-015).
    payeeId: p.transferAccountId === null ? p.payeeId : null,
    memo: p.memo,
    transferAccountId: p.transferAccountId,
  }));
  const parts = patch.subtransactions === undefined ? heldParts : (patch.subtransactions ?? []);
  return {
    scheduledTransactionId: held.id,
    accountId: keep(patch.accountId, held.accountId),
    frequency: keep(patch.frequency, held.frequency),
    date: keep(patch.date, held.dateNext),
    amount: keep(patch.amount, held.amount),
    // A transfer's payee is derived from its other account (FR-015): kept only while neither
    // the old schedule nor the new one is a transfer.
    payeeId: keep(
      patch.payeeId,
      transferAccountId === null && held.transferAccountId === null ? held.payeeId : null,
    ),
    categoryId: keep(patch.categoryId, held.categoryId),
    transferAccountId,
    memo: keep(patch.memo, held.memo),
    flagColor: keep(patch.flagColor, held.flagColor),
    ...(parts.length > 0 ? { subtransactions: parts } : {}),
  };
}

const same = (a: Row, b: Row) => Object.keys(a).every((k) => a[k] === b[k]);

/**
 * Edits a schedule (FR-003; US2-AS5): only the schedule changes, so only occurrences not yet
 * entered do. A new date or frequency makes the next date the anchor; any other edit keeps it
 * (Lab L-98, register YR-53). A kept date is not checked again: a migrated one stays as YNAB
 * gave it (FR-007).
 */
export const updateScheduledTransaction = defineAction<PlanState, UpdateInput>({
  name: "updateScheduledTransaction",
  input: updateInput,
  preconditions: (state, patch) => {
    const held = findSchedule(state, patch.scheduledTransactionId);
    if ("code" in held) return held;
    if (patch.dateFirst !== undefined && !isMigration(state.actor)) {
      return migrationOnly("gives a schedule an anchor other than its date");
    }
    const next = merged(state, held, patch);
    const badDate = next.date === held.dateNext ? null : checkDate(state, isoDate(next.date));
    return (
      badDate ??
      checkSchedule(state, next, merged(state, held, { scheduledTransactionId: held.id }))
    );
  },
  apply: (state, patch): FactChange[] => {
    const held = findSchedule(state, patch.scheduledTransactionId);
    if ("code" in held) throw new Error(held.message);
    const next = merged(state, held, patch);
    const reanchored = next.date !== held.dateNext || next.frequency !== held.frequency;
    const row = scheduleRow(
      state,
      next,
      patch.dateFirst ?? (reanchored ? next.date : held.dateFirst),
    );
    const changes: FactChange[] = same(row, held)
      ? []
      : [{ op: "update", type: "ScheduledTransaction", row }];
    const before = partsOf(state, held.id);
    const kept = new Set<string>();
    for (const part of next.subtransactions ?? []) {
      kept.add(part.subtransactionId);
      const partNow = partRow(state, held.id, part);
      const was = before.find((p) => p.id === part.subtransactionId);
      if (was === undefined) {
        changes.push({ op: "insert", type: "ScheduledSubtransaction", row: partNow });
      } else if (!same(partNow, was)) {
        changes.push({ op: "update", type: "ScheduledSubtransaction", row: partNow });
      }
    }
    for (const part of before.filter((p) => !kept.has(p.id))) {
      changes.push({ op: "delete", type: "ScheduledSubtransaction", key: { id: part.id } });
    }
    return changes;
  },
});

const deleteInput = z.object({ scheduledTransactionId: f.id().schema });
type DeleteInput = z.infer<typeof deleteInput>;

/** Deletes a schedule and its parts; the occurrences it entered stay (FR-003; R6). */
export const deleteScheduledTransaction = defineAction<PlanState, DeleteInput>({
  name: "deleteScheduledTransaction",
  input: deleteInput,
  preconditions: (state, input) => {
    const held = findSchedule(state, input.scheduledTransactionId);
    return "code" in held ? held : null;
  },
  apply: (state, input): FactChange[] => [
    ...partsOf(state, input.scheduledTransactionId).map((p): FactChange => ({
      op: "delete",
      type: "ScheduledSubtransaction",
      key: { id: p.id },
    })),
    { op: "delete", type: "ScheduledTransaction", key: { id: input.scheduledTransactionId } },
  ],
});

export const enterInput = z.object({
  scheduledTransactionId: f.id().schema,
  /** The occurrence entered: the schedule's next date, so a second entry of it is refused. */
  occurrenceDate: f.date().schema,
  /** "Enter now": the same occurrence, dated today and approved (research R6, Lab L-80). */
  now: z.boolean(),
  transactionId: f.id().schema,
  /** A transfer's pair, required when the schedule is a transfer (FR-015). */
  transferTransactionId: f.id().schema.nullish(),
  /** One id for each of a split schedule's parts, and its pair's for a part that transfers. */
  subtransactions: z
    .array(
      z.object({
        scheduledSubtransactionId: f.id().schema,
        subtransactionId: f.id().schema,
        transferTransactionId: f.id().schema.nullish(),
      }),
    )
    .optional(),
});
type EnterInput = z.infer<typeof enterInput>;

interface Entering {
  readonly held: Schedule;
  /** The transaction to record, or null for an occurrence YNAB skips. */
  readonly transaction: TransactionInput | null;
}

/**
 * The transaction an occurrence becomes (FR-006, research R6; Scheduled Transactions article; register YR-55):
 * cleared in a cash account, else uncleared; approved in a loan account or when entered now,
 * else awaiting approval; a line whose category is hidden stays uncategorized, and a paired loan's
 * payment takes the loan's category. One too overdue
 * (`isTooOverdue`) is skipped.
 */
function entering(state: PlanState, input: EnterInput): Entering | ActionError {
  const held = findSchedule(state, input.scheduledTransactionId);
  if ("code" in held) return held;
  if (input.occurrenceDate !== held.dateNext) {
    return {
      code: "schedule.stale",
      message: `${input.occurrenceDate} is not the schedule's next date, ${held.dateNext}`,
    };
  }
  const account = state.accounts.find((a) => a.id === held.accountId);
  if (account === undefined)
    return { code: "ref.missing", message: `no Account ${held.accountId}` };
  // A closed account's occurrences wait for no date, but a person may still enter one now
  // ([CLOSE], US4-AS3; Lab L-124).
  if (account.closed && !input.now) {
    return {
      code: "schedule.closedAccount",
      message: "a closed account's occurrence is entered only now",
    };
  }
  if (!input.now && isTooOverdue(held.dateNext, state.today)) {
    return { held, transaction: null };
  }
  const hidden = new Set(state.categories.filter((c) => c.hidden).map((c) => c.id));
  // A payment to a loan paired since the schedule was made goes in the loan's category, hidden or
  // not: YNAB drops such a schedule and records nothing (Lab L-149, kept ours), a payment lost
  // (constitution V). Any other line whose category pays a loan now is as one that is hidden.
  const categoryOf = (line: { categoryId: string | null; transferAccountId: string | null }) => {
    const { categoryId } = line;
    const loans = loanCategoryFor(state, account.id, line.transferAccountId);
    if (loans !== null || categoryId === null) return loans;
    return hidden.has(categoryId) || pairedLoan(state, categoryId) !== null ? null : categoryId;
  };
  const parts = partsOf(state, held.id);
  const given = input.subtransactions ?? [];
  const idsOf = parts.map((part) => given.find((g) => g.scheduledSubtransactionId === part.id));
  if (given.length !== parts.length || idsOf.some((ids) => ids === undefined)) {
    return {
      code: "input.invalid",
      message: "each part of the schedule needs exactly one id, and nothing else does",
    };
  }
  return {
    held,
    transaction: {
      transactionId: input.transactionId,
      accountId: held.accountId,
      date: input.now ? state.today : held.dateNext,
      amount: held.amount,
      // A transfer's payee is derived from its other account, never given (FR-015).
      payeeId: held.transferAccountId === null ? held.payeeId : null,
      categoryId: categoryOf(held),
      transferAccountId: held.transferAccountId,
      transferTransactionId: input.transferTransactionId ?? null,
      memo: held.memo,
      cleared: account.type === "cash" ? "cleared" : "uncleared",
      approved: input.now || loanAccountTypes.includes(account.type),
      flagColor: held.flagColor,
      ...(parts.length > 0
        ? {
            subtransactions: parts.map((part, i) => ({
              subtransactionId: idsOf[i]?.subtransactionId ?? part.id,
              amount: part.amount,
              categoryId: categoryOf(part),
              payeeId: part.transferAccountId === null ? part.payeeId : null,
              memo: part.memo,
              transferAccountId: part.transferAccountId,
              transferTransactionId: idsOf[i]?.transferTransactionId ?? null,
            })),
          }
        : {}),
    },
  };
}

/**
 * Enters one due occurrence as a transaction, or skips it, then moves the schedule's next date
 * one period on, or ends a one-off schedule (FR-006, research R6). The engine lists what is due
 * (dueOccurrences); a replay of the same operation applies once, and a second entry of the same
 * date finds the next date moved and is refused with schedule.stale.
 */
export const enterScheduledOccurrence = defineAction<PlanState, EnterInput>({
  name: "enterScheduledOccurrence",
  input: enterInput,
  preconditions: (state, input) => {
    const entry = entering(state, input);
    if ("code" in entry) return entry;
    return entry.transaction === null ? null : checkTransaction(state, entry.transaction);
  },
  apply: (state, input): FactChange[] => {
    const entry = entering(state, input);
    if ("code" in entry) throw new Error(entry.message);
    const { held, transaction } = entry;
    const next = nextDate(held, held.dateNext);
    // An entered occurrence is a transaction entered with its category (FR-013; US3 review F5).
    return withDefaultUpkeep(state, [
      ...(transaction === null ? [] : transactionChanges(state, transaction)),
      ...(next === null
        ? [
            ...partsOf(state, held.id).map((p): FactChange => ({
              op: "delete",
              type: "ScheduledSubtransaction",
              key: { id: p.id },
            })),
            { op: "delete", type: "ScheduledTransaction", key: { id: held.id } } as const,
          ]
        : [
            {
              op: "update",
              type: "ScheduledTransaction",
              row: { ...held, dateNext: next },
            } as const,
          ]),
    ]);
  },
});
