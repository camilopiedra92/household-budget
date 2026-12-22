import * as z from "zod";
import { resolvePayee } from "../engine/payees.ts";
import { assignImportIds } from "../import/importIds.ts";
import { f } from "../ontology/fields.ts";
import { flagColors, notImported, type PlanState, type RowOf } from "../ontology/objects.ts";
import { addDays, type IsoDate } from "../time/time.ts";
import { defineAction, runAction, type FactChange } from "./define.ts";
import { matchCandidates } from "../engine/matching.ts";
import { applyChanges } from "./apply-changes.ts";
import { defaultCategoryOf, withDefaultUpkeep } from "./payee-defaults.ts";
import type { ActionError } from "./errors.ts";
import { enterInput, enterScheduledOccurrence } from "./schedules.ts";
import {
  checkTransaction,
  deleteTransaction,
  oneUpdatePerRow,
  transactionChanges,
  transactionEdit,
  updateTransaction,
  type TransactionInput,
} from "./transactions.ts";

const rowInput = z.object({
  /** The id the row's transaction takes, or its MatchedPartner when it matches (R4). */
  transactionId: f.id().schema,
  /** The id of the payee the row creates, if no payee takes its text (FR-003). */
  payeeId: f.id().schema,
  date: f.date().schema,
  amount: f.money().schema,
  payeeText: z.string(),
  originalText: z.string().min(1).nullish(),
  memo: z.string().min(1).nullish(),
  categoryId: f.id().schema.nullish(),
  flagColor: z.enum(flagColors).nullish(),
  cleared: z.enum(["uncleared", "cleared"]).nullish(),
  approved: z.boolean().nullish(),
  /** An API row's own id; a file row has none and gets YNAB's (FR-002, R3). */
  importId: z.string().min(1).max(36).nullish(),
  /**
   * The ids a scheduled occurrence takes when the row matches one: it is entered as
   * enterScheduledOccurrence enters it, then matched (R4). Required for such a row.
   */
  occurrence: enterInput
    .pick({ transactionId: true, transferTransactionId: true, subtransactions: true })
    .optional(),
});

const importInput = z.object({
  accountId: f.id().schema,
  rows: z.array(rowInput).min(1),
  includeBeforeReconciled: z.boolean(),
});
export type ImportInput = z.infer<typeof importInput>;
type Row = ImportInput["rows"][number];

/** A file row's payee text: each word's first letter upper-case, the rest lower-case (L-117). */
const titleCase = (text: string): string =>
  text
    .toLowerCase()
    .replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase());

/**
 * The earliest date a file row may carry, or null for none (FR-006; "File-Based Import: A Guide":
 * rows "dated more than three days prior to the last reconciled transaction aren't imported",
 * unless the member includes them). A row dated before the account's starting balance is imported
 * (Lab L-122), and an API row applies no cut-off (L-117).
 */
function earliestFileDate(state: PlanState, input: ImportInput): IsoDate | null {
  if (input.includeBeforeReconciled) return null;
  const reconciled = state.transactions
    .filter((t) => t.accountId === input.accountId && t.cleared === "reconciled")
    .map((t) => t.date)
    .sort()
    .at(-1);
  return reconciled === undefined ? null : addDays(reconciled, -3);
}

/** Every import id an account holds: on its transactions, and on its matched partners (L-122). */
export function importIdsIn(state: PlanState, accountId: string): Set<string | null> {
  const own = state.transactions.filter((t) => t.accountId === accountId);
  const ids = new Set(own.map((t) => t.importId));
  const live = new Set(own.map((t) => t.id));
  for (const p of state.matchedPartners) if (live.has(p.transactionId)) ids.add(p.fields.importId);
  return ids;
}

/** A row as the import reads it: its import id, payee text and arrival state settled (FR-002, FR-003). */
interface Arrival {
  readonly row: Row;
  readonly file: boolean;
  readonly importId: string;
  readonly text: string;
}

/** The payee a row takes, by renaming rule or name, and the insert when it is new (FR-003, FR-011). */
function payeeOf(state: PlanState, arrival: Arrival): { id: string; changes: FactChange[] } {
  const found = resolvePayee(state.payees, state.payeeRenameRules, arrival.text);
  if (found !== null) return { id: found, changes: [] };
  const row: RowOf<"Payee"> = {
    id: arrival.row.payeeId,
    planId: state.plan.id,
    name: arrival.text,
    transferAccountId: null,
    hidden: false,
    kind: "standard",
    renameOnImport: true,
    categorization: "history",
    defaultCategoryId: null,
  };
  return { id: row.id, changes: [{ op: "insert", type: "Payee", row }] };
}

/** What a row records on its own, before its import fields (FR-003, L-117). */
function arrivalInput(
  state: PlanState,
  input: ImportInput,
  arrival: Arrival,
  payeeId: string,
): TransactionInput {
  const { row, file } = arrival;
  return {
    transactionId: row.transactionId,
    accountId: input.accountId,
    date: row.date,
    amount: row.amount,
    payeeId,
    categoryId: row.categoryId ?? defaultCategoryOf(state, payeeId, input.accountId),
    memo: row.memo ?? null,
    cleared: file ? "cleared" : (row.cleared ?? "uncleared"),
    approved: file ? false : (row.approved ?? false),
    flagColor: row.flagColor ?? null,
  };
}

/** The transaction a row becomes on its own, with its import fields. */
function arrivalRow(
  state: PlanState,
  arrival: Arrival,
  given: TransactionInput,
): RowOf<"Transaction"> {
  const [created] = transactionChanges(state, given);
  if (created?.op !== "insert" || created.type !== "Transaction") {
    throw new Error("an import row records one transaction");
  }
  return {
    ...created.row,
    importId: arrival.importId,
    importPayeeName: arrival.text,
    importPayeeNameOriginal: arrival.file
      ? arrival.row.payeeText
      : (arrival.row.originalText ?? null),
  };
}

/** The live row's cleared state and approval once matched. */
interface Settled {
  readonly cleared: RowOf<"Transaction">["cleared"];
  readonly approved: boolean;
  /** Whether the live row shows the import id; else its partner alone holds it (L-122). */
  readonly showsImportId: boolean;
}

/**
 * Folds an import into the entered transaction it matches (FR-004, FR-005; "Approving and Matching
 * Transactions", https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i):
 * the bank's amount, the import fields, and the entered payee, memo, date and category. The import is
 * kept as its MatchedPartner with what the match changed, so unmatching restores both (R4, L-107).
 */
function matchChanges(
  state: PlanState,
  imported: RowOf<"Transaction">,
  entered: RowOf<"Transaction">,
  settled: Settled,
  before: RowOf<"Transaction"> = entered,
): FactChange[] {
  return [
    {
      op: "update",
      type: "Transaction",
      row: {
        ...entered,
        cleared: settled.cleared,
        approved: settled.approved,
        amount: imported.amount,
        importId: settled.showsImportId ? imported.importId : null,
        importPayeeName: imported.importPayeeName,
        importPayeeNameOriginal: imported.importPayeeNameOriginal,
        matchedTransactionId: imported.id,
      },
    },
    {
      op: "insert",
      type: "MatchedPartner",
      row: {
        id: imported.id,
        planId: state.plan.id,
        transactionId: entered.id,
        fields: {
          date: imported.date,
          amount: imported.amount,
          payeeId: imported.payeeId,
          categoryId: imported.categoryId,
          memo: imported.memo,
          cleared: imported.cleared,
          approved: imported.approved,
          flagColor: imported.flagColor,
          importId: imported.importId,
          importPayeeName: imported.importPayeeName,
          importPayeeNameOriginal: imported.importPayeeNameOriginal,
        },
        enteredBefore: {
          amount: before.amount,
          cleared: before.cleared,
          approved: before.approved,
        },
      },
    },
  ];
}

/**
 * How an arriving row leaves the live row: cleared unless reconciled; approved for a file row and
 * awaiting approval for an API row, whatever it brings (FR-004, L-106). A file row's import id shows
 * on the live row; an API row's stays on the partner, where it still makes a re-send a duplicate
 * (Lab L-122, observed 2026-12-21).
 */
const onArrival = (arrival: Arrival, entered: RowOf<"Transaction">): Settled => ({
  cleared: entered.cleared === "reconciled" ? "reconciled" : "cleared",
  approved: arrival.file,
  showsImportId: arrival.file,
});

/**
 * The changes one import makes (FR-002 to FR-006; "File-Based Import: A Guide",
 * https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo). Rows are read in order, each
 * against the state the rows before it left, so one import never matches a transaction twice nor
 * creates an import id twice. O(rows × facts): fine for a statement, revisit past ~10k rows.
 */
/** What became of one row (contract: the result reports created, matched and skipped). */
export type RowOutcome = "created" | "matched" | "duplicate" | "blocked" | "beforeCutOff";

interface Planned {
  readonly changes: readonly FactChange[];
  readonly outcomes: readonly RowOutcome[];
}

function planImport(state: PlanState, input: ImportInput): Planned | ActionError {
  const fileRows = input.rows.filter((row) => row.importId == null);
  const fileIds = assignImportIds(
    fileRows.map((row) => ({
      date: row.date,
      amount: row.amount,
      payeeText: row.payeeText,
    })),
  );
  const idOf = new Map<Row, string>(fileRows.map((row, i) => [row, fileIds[i]?.importId ?? ""]));
  const blocked = new Set(
    state.blockedImportIds.filter((b) => b.accountId === input.accountId).map((b) => b.importId),
  );
  const earliest = earliestFileDate(state, input);
  let now = state;
  const changes: FactChange[] = [];
  const outcomes: RowOutcome[] = [];
  // Each step's default-category upkeep is taken with it, the rows in order (FR-013). A row
  // awaiting approval sets no default, so a later row takes the one from before the import until
  // the row is approved (Lab L-133).
  const take = (made: readonly FactChange[]) => {
    const kept = withDefaultUpkeep(now, made);
    now = applyChanges(now, kept);
    changes.push(...kept);
  };
  for (const row of input.rows) {
    const file = row.importId == null;
    if (file && earliest !== null && row.date < earliest) {
      outcomes.push("beforeCutOff");
      continue;
    }
    const importId = file ? (idOf.get(row) ?? "") : (row.importId ?? "");
    // An id on a transaction of the account, or blocked there by a rejection or deletion, is never
    // created again (FR-002, R3).
    const present = importIdsIn(now, input.accountId).has(importId);
    if (present || blocked.has(importId)) {
      outcomes.push(present ? "duplicate" : "blocked");
      continue;
    }
    const arrival: Arrival = {
      row,
      file,
      importId,
      text: file ? titleCase(row.payeeText) : row.payeeText,
    };
    const payee = payeeOf(now, arrival);
    take(payee.changes);
    const given = arrivalInput(now, input, arrival, payee.id);
    const refused = checkTransaction(now, given);
    if (refused) return refused;
    const imported = arrivalRow(now, arrival, given);
    const [candidate] = matchCandidates(
      { date: imported.date, amount: imported.amount, payeeText: row.payeeText },
      now,
      input.accountId,
      now.today,
    );
    outcomes.push(candidate === undefined ? "created" : "matched");
    if (candidate === undefined) {
      take([{ op: "insert", type: "Transaction", row: imported }]);
    } else if (candidate.kind === "transaction") {
      take(
        matchChanges(
          now,
          imported,
          candidate.transaction,
          onArrival(arrival, candidate.transaction),
        ),
      );
    } else {
      if (row.occurrence === undefined) {
        return {
          code: "input.invalid",
          message: `row ${row.transactionId} matches a scheduled occurrence and needs its ids`,
        };
      }
      const entry = {
        ...row.occurrence,
        scheduledTransactionId: candidate.schedule.id,
        occurrenceDate: candidate.date,
        now: false,
      };
      const notEntered = enterScheduledOccurrence.preconditions(now, entry);
      if (notEntered) return notEntered;
      take(enterScheduledOccurrence.apply(now, entry));
      const entered = now.transactions.find((t) => t.id === row.occurrence?.transactionId);
      if (entered === undefined) throw new Error("the occurrence was not entered");
      take(matchChanges(now, imported, entered, onArrival(arrival, entered)));
    }
  }
  return { changes, outcomes };
}

export const importTransactions = defineAction<PlanState, ImportInput>({
  name: "importTransactions",
  input: importInput,
  preconditions: (state, input) => {
    const planned = planImport(state, input);
    return "code" in planned ? planned : null;
  },
  apply: (state, input) => {
    const planned = planImport(state, input);
    if ("code" in planned) throw new Error(planned.message);
    return planned.changes;
  },
});

/** Each row's outcome, for the result the caller reports; the same fold the Action applies. */
export function importOutcome(
  state: PlanState,
  raw: unknown,
): { ok: true; rows: readonly RowOutcome[] } | { ok: false; error: ActionError } {
  const result = runAction(importTransactions, state, raw);
  if (!result.ok) return result;
  const planned = planImport(state, importInput.parse(raw));
  if ("code" in planned) return { ok: false, error: planned };
  return { ok: true, rows: planned.outcomes };
}

const matchInput = z.object({
  importedTransactionId: f.id().schema,
  enteredTransactionId: f.id().schema,
});
type MatchInput = z.infer<typeof matchInput>;

function findTransaction(state: PlanState, id: string): RowOf<"Transaction"> | ActionError {
  return (
    state.transactions.find((t) => t.id === id) ?? {
      code: "ref.missing",
      message: `no Transaction ${id}`,
    }
  );
}

function matching(
  state: PlanState,
  input: MatchInput,
): { imported: RowOf<"Transaction">; entered: RowOf<"Transaction"> } | ActionError {
  const imported = findTransaction(state, input.importedTransactionId);
  if ("code" in imported) return imported;
  const entered = findTransaction(state, input.enteredTransactionId);
  if ("code" in entered) return entered;
  if (imported.importId === null) {
    return { code: "match.notImported", message: "the first transaction carries no import id" };
  }
  if (imported.accountId !== entered.accountId) {
    return { code: "match.account", message: "a match is between two transactions of one account" };
  }
  // One-to-one (FR-004): neither side already matched (an API row's match shows no import id on
  // the live row, L-122), and the entered side not itself an import.
  if (
    imported.matchedTransactionId !== null ||
    entered.matchedTransactionId !== null ||
    entered.importId !== null
  ) {
    return { code: "match.taken", message: "a transaction is already matched or imported" };
  }
  // The import folds into the partner whole: a split or a transfer has more than one row to keep.
  if (
    imported.transferAccountId !== null ||
    state.subtransactions.some((p) => p.transactionId === imported.id)
  ) {
    return {
      code: "input.invalid",
      message: "a split or transfer import is matched as it arrived, not by hand",
    };
  }
  // The bank's amount replaces the entered one. A split's parts would no longer add up, so YNAB
  // asks for the split's amount to be changed first, as do we; so does a split part's other side,
  // whose amount its split sets. A whole transfer takes it, its other side moving with it (Lab
  // L-132, observed 2026-12-21).
  if (
    imported.amount !== entered.amount &&
    state.subtransactions.some(
      (p) => p.transactionId === entered.id || p.transferTransactionId === entered.id,
    )
  ) {
    return {
      code: "input.invalid",
      message: "a split is matched by hand only to an import of its own amount",
    };
  }
  return { imported, entered };
}

/**
 * The entered side's amount set to the bank's as an edit, so a transfer's other side moves and a
 * loan side takes the debt type its new sign implies; the payee's default stays as it was, as in a
 * match at the same amount. Its preconditions are the edit's.
 */
function bankAmount(
  state: PlanState,
  imported: RowOf<"Transaction">,
  entered: RowOf<"Transaction">,
): FactChange[] | ActionError {
  if (imported.amount === entered.amount) return [];
  const edit = { transactionId: entered.id, amount: imported.amount };
  const refused = updateTransaction.preconditions(state, edit);
  return refused ?? transactionEdit(state, edit);
}

/**
 * Matches an import with an entered transaction by hand, whatever their dates and amounts: the bank's
 * amount, the entered one's cleared state and approval (FR-005, L-107). The import is deleted before
 * the live row takes its id, which is unique per account.
 */
export const matchTransactions = defineAction<PlanState, MatchInput>({
  name: "matchTransactions",
  input: matchInput,
  preconditions: (state, input) => {
    const sides = matching(state, input);
    if ("code" in sides) return sides;
    const moved = bankAmount(state, sides.imported, sides.entered);
    return "code" in moved ? moved : null;
  },
  apply: (state, input) => {
    const sides = matching(state, input);
    if ("code" in sides) throw new Error(sides.message);
    const { imported, entered } = sides;
    const moved = bankAmount(state, imported, entered);
    if ("code" in moved) throw new Error(moved.message);
    // The match folds into the row as the edit left it; the partner keeps what it was before.
    const edited = applyChanges(state, moved).transactions.find((t) => t.id === entered.id);
    if (edited === undefined) throw new Error("the entered transaction was not kept");
    // The import goes first: the live row takes its id, unique per account.
    return oneUpdatePerRow([
      { op: "delete", type: "Transaction", key: { id: imported.id } },
      ...moved,
      ...matchChanges(
        state,
        imported,
        edited,
        { cleared: entered.cleared, approved: entered.approved, showsImportId: true },
        entered,
      ),
    ]);
  },
});

const unmatchInput = z.object({ transactionId: f.id().schema });
type UnmatchInput = z.infer<typeof unmatchInput>;

function unmatching(
  state: PlanState,
  input: UnmatchInput,
): { live: RowOf<"Transaction">; partner: RowOf<"MatchedPartner"> } | ActionError {
  const live = findTransaction(state, input.transactionId);
  if ("code" in live) return live;
  if (live.matchedTransactionId === null) {
    return { code: "input.invalid", message: "the transaction is not matched" };
  }
  const partner = state.matchedPartners.find((p) => p.transactionId === live.id);
  if (partner === undefined) {
    // A migrated match whose partner YNAB's API did not return (R13).
    return {
      code: "match.partnerUnknown",
      message: "the matched import was carried without its fields",
    };
  }
  return { live, partner };
}

/** The import an unmatch re-creates, as it was when matched, under its own id (R4, L-107). */
function recreatedInput(
  live: RowOf<"Transaction">,
  partner: RowOf<"MatchedPartner">,
): TransactionInput {
  const { fields } = partner;
  return {
    transactionId: partner.id,
    accountId: live.accountId,
    date: fields.date,
    amount: fields.amount,
    payeeId: fields.payeeId,
    categoryId: fields.categoryId,
    memo: fields.memo,
    cleared: fields.cleared,
    approved: fields.approved,
    flagColor: fields.flagColor,
  };
}

/**
 * The prior state unmatch gives back to the live row, or null when it keeps its own. A migrated
 * match carries none (YR-86). A row whose amount its split sets, the split itself or a split part's
 * other side, keeps its own when that amount differs from the one before the match: giving the old
 * one back would break the parts (Lab L-126, 2026-12-21: a split edited from 40 to 50 kept 50, its parts and
 * its cleared state). With its amount as matched, it gets back its cleared state and approval and
 * keeps its parts as they stand (Lab L-128 and L-129, 2026-12-21). A split part's other side was not
 * observed; it follows its split.
 */
function priorToRestore(
  state: PlanState,
  live: RowOf<"Transaction">,
  partner: RowOf<"MatchedPartner">,
): NonNullable<RowOf<"MatchedPartner">["enteredBefore"]> | null {
  const prior = partner.enteredBefore;
  if (prior == null) return null;
  const splitSets = state.subtransactions.some(
    (p) => p.transactionId === live.id || p.transferTransactionId === live.id,
  );
  return splitSets && prior.amount !== live.amount ? null : prior;
}

/**
 * The live row's amount and approval restored as an edit of it (L-107): through updateTransaction,
 * so a transfer's other side moves with it (branch review F1). Cleared is each side's own and is
 * written by unmatch itself, as L-107 saw a reconciled state reverted, which an edit refuses.
 */
function restoreChanges(
  state: PlanState,
  live: RowOf<"Transaction">,
  partner: RowOf<"MatchedPartner">,
): FactChange[] | ActionError {
  const prior = priorToRestore(state, live, partner);
  if (prior === null) return [];
  const { amount, approved } = prior;
  const result = runAction(updateTransaction, state, { transactionId: live.id, amount, approved });
  return result.ok ? [...result.changes] : result.error;
}

/** The two sides of a match unmatch can part, once the live row's prior state can be given back. */
function unmatchable(
  state: PlanState,
  input: UnmatchInput,
): { live: RowOf<"Transaction">; partner: RowOf<"MatchedPartner"> } | ActionError {
  const sides = unmatching(state, input);
  if ("code" in sides) return sides;
  const restored = restoreChanges(state, sides.live, sides.partner);
  return "code" in restored ? restored : sides;
}

/**
 * Unmatches (FR-005, data-model MatchedPartner): the live row gets back the amount, cleared state and
 * approval it had before the match, even where edited since, except a row whose split sets an
 * amount other than that one (priorToRestore), keeps its other edits and drops the import fields; the import is re-created as
 * it was when matched, under its own id (R4, L-107).
 */
export const unmatchTransaction = defineAction<PlanState, UnmatchInput>({
  name: "unmatchTransaction",
  input: unmatchInput,
  preconditions: (state, input) => {
    const sides = unmatchable(state, input);
    if ("code" in sides) return sides;
    // The re-created import meets an entry's rules, so no unmatch writes what an entry could not. It
    // was stored before, so the category it had is kept where that pays a loan since (FR-004, R2),
    // also when the entry was moved to another account while matched.
    const recreated = recreatedInput(sides.live, sides.partner);
    return checkTransaction(state, recreated, recreated);
  },
  apply: (state, input) => {
    const sides = unmatching(state, input);
    if ("code" in sides) throw new Error(sides.message);
    const { live, partner } = sides;
    const restored = restoreChanges(state, live, partner);
    if ("code" in restored) throw new Error(restored.message);
    const prior = priorToRestore(state, live, partner);
    const { fields } = partner;
    const [recreated] = transactionChanges(state, recreatedInput(live, partner));
    if (recreated?.op !== "insert" || recreated.type !== "Transaction") {
      throw new Error("an import is re-created as one transaction");
    }
    return oneUpdatePerRow([
      { op: "delete", type: "MatchedPartner", key: { id: partner.id } },
      ...restored,
      {
        op: "update",
        type: "Transaction",
        row: {
          id: live.id,
          ...(prior === null ? {} : { cleared: prior.cleared }),
          ...notImported,
        },
      },
      {
        op: "insert",
        type: "Transaction",
        row: {
          ...recreated.row,
          importId: fields.importId,
          importPayeeName: fields.importPayeeName,
          importPayeeNameOriginal: fields.importPayeeNameOriginal,
        },
      },
    ]);
  },
});

const idsInput = z.object({ transactionIds: z.array(f.id().schema).min(1) });
type IdsInput = z.infer<typeof idsInput>;

function checkIds(state: PlanState, ids: readonly string[]): ActionError | null {
  for (const id of ids) {
    const tx = findTransaction(state, id);
    if ("code" in tx) return tx;
  }
  return null;
}

/**
 * Approves each transaction and each transfer's other side, its parts' included ("Approving and
 * Matching Transactions": approving one side of a transfer approves both,
 * https://support.ynab.com/en_us/approving-and-matching-transactions-a-guide-ByYNZaQ1i).
 */
export const approveTransactions = defineAction<PlanState, IdsInput>({
  name: "approveTransactions",
  input: idsInput,
  preconditions: (state, input) => checkIds(state, input.transactionIds),
  apply: (state, input): FactChange[] => {
    const given = new Set(input.transactionIds);
    const sides = new Set(input.transactionIds);
    for (const t of state.transactions) {
      if (given.has(t.id) && t.transferTransactionId !== null) sides.add(t.transferTransactionId);
    }
    for (const p of state.subtransactions) {
      if (given.has(p.transactionId) && p.transferTransactionId !== null)
        sides.add(p.transferTransactionId);
    }
    // Approval is what lets a transaction set its payee's default category (Lab L-133).
    return withDefaultUpkeep(
      state,
      state.transactions
        .filter((t) => sides.has(t.id) && !t.approved)
        .map((t) => ({ op: "update", type: "Transaction", row: { ...t, approved: true } })),
    );
  },
});

const rejectInput = idsInput.extend({ blockedAt: f.timestamp().schema });
type RejectInput = z.infer<typeof rejectInput>;

/**
 * Rejects transactions awaiting approval: each is deleted as deleteTransaction deletes, its import
 * id blocked; a pending match gives up only its import, the entered transaction kept (L-123) ("Approving and Matching Transactions": "Once a transaction is rejected or deleted, it
 * won't import again"). Nothing approved is rejected; it is deleted instead (FR-005).
 */
export const rejectTransactions = defineAction<PlanState, RejectInput>({
  name: "rejectTransactions",
  input: rejectInput,
  preconditions: (state, input) => {
    const missing = checkIds(state, input.transactionIds);
    if (missing) return missing;
    if (state.transactions.some((t) => input.transactionIds.includes(t.id) && t.approved)) {
      return {
        code: "transaction.approved",
        message: "an approved transaction is deleted, not rejected",
      };
    }
    // A pending match is rejected through its unmatch, so a match whose sides it cannot part is
    // refused, as unmatch refuses it, rather than deleting the member's entered transaction or
    // failing midway (branch review F6, re-check R1). The import it re-creates is deleted at once,
    // so that import's own rules are not asked (review F6 of the post-close fixes).
    for (const t of state.transactions) {
      if (!input.transactionIds.includes(t.id) || t.matchedTransactionId === null) continue;
      const sides = unmatchable(state, { transactionId: t.id });
      if ("code" in sides) return sides;
    }
    return null;
  },
  apply: (state, input): FactChange[] => {
    let now = state;
    const changes: FactChange[] = [];
    // An id given twice is rejected once: a kept match would otherwise be deleted the second time.
    for (const transactionId of new Set(input.transactionIds)) {
      // A transfer's two sides rejected together: the first deletion took the second.
      if (!now.transactions.some((t) => t.id === transactionId)) continue;
      // A pending match is rejected by unmatching it and deleting the import it gives back: the
      // entered transaction stays as it was before the match (Lab L-123, observed 2026-12-21).
      const partner = now.matchedPartners.find((p) => p.transactionId === transactionId);
      if (partner !== undefined) {
        const unmatched = unmatchTransaction.apply(now, { transactionId });
        now = applyChanges(now, unmatched);
        changes.push(...unmatched);
      }
      const target = partner?.id ?? transactionId;
      const made = deleteTransaction.apply(now, {
        transactionId: target,
        blockedAt: input.blockedAt,
      });
      now = applyChanges(now, made);
      changes.push(...made);
    }
    return changes;
  },
});
