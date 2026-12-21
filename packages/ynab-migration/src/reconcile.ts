import {
  accountBalances,
  add,
  addDays,
  ageOfMoney,
  loanAccountTypes,
  monthOf,
  nextDate,
  targetFigures,
  unwrittenLoanEstimates,
  yearMonth,
  isoDate,
  money,
  monthFigures,
  parseAmount,
  sub,
  ZERO,
  type AmountFormat,
  type IsoDate,
  type Money,
  type PlanFacts,
  type PlanState,
  importOutcome,
  incomeVsExpense,
  netWorth,
  resolveRange,
  spendingBreakdown,
  spendingTrends,
  type MonthRange,
  type RangePreset,
  type Rational,
  type ReportLine,
  stepOf,
} from "@ynab-v2/domain";
import type { PlanDetail, TransactionSummaryBase } from "ynab";
import { withUuidIds, withUuidTransactionIds, ynabNames } from "./map.ts";

/** What the reconciliation reads from an export folder (contracts/migration-cli.md). */
export interface ExportFiles {
  readonly planCsv: string;
  readonly registerCsv: string;
  /** YNAB's month figures, saved by `ynab-snapshot`. */
  readonly months: readonly {
    readonly month: string;
    readonly to_be_budgeted: number;
    readonly deleted: boolean;
  }[];
  /** The plan's `currency_format`, saved by `ynab-snapshot`: how the CSV writes amounts. */
  readonly currencyFormat: {
    readonly decimal_separator: string;
    readonly group_separator: string;
    readonly currency_symbol: string;
    readonly symbol_first: boolean;
    readonly decimal_digits: number;
  };
  /** The date YNAB stamped on the export: later Register rows are scheduled, not entered. */
  readonly exportDate: IsoDate;
}

/** One figure where YNAB and the engine disagree, or a row that could not be compared. */
export interface Difference {
  readonly month: string;
  readonly subject: string;
  readonly figure: string;
  readonly ynab: string;
  readonly ours: string;
}

/**
 * RFC 4180 CSV, as YNAB writes it: an optional byte-order mark, fields quoted with doubled
 * quotes inside, and CRLF or LF line ends. A last empty line is not a row.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  for (let i = 0; i < source.length; i++) {
    const c = source.charAt(i);
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "Nov 2026", as the Plan export writes a month, to "2026-11"; null when it is not one. */
function exportMonth(text: string): string | null {
  const match = /^([A-Z][a-z]{2}) (\d{4})$/.exec(text);
  const index = match === null ? -1 : monthNames.indexOf(match[1] ?? "");
  return match === null || index < 0
    ? null
    : `${match[2] ?? ""}-${String(index + 1).padStart(2, "0")}`;
}

/** A Register date in the plan's date format (e.g. "DD/MM/YYYY"); null when it is not one. */
function exportDate(text: string, format: string): IsoDate | null {
  const order: string[] = [];
  const pattern = format.replace(/YYYY|MM|DD|[^A-Z]/g, (token) => {
    if (token === "YYYY" || token === "MM" || token === "DD") {
      order.push(token);
      return token === "YYYY" ? "(\\d{4})" : "(\\d{2})";
    }
    return token.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  });
  const match = new RegExp(`^${pattern}$`).exec(text);
  if (match === null || order.length !== 3) return null;
  const part = (token: string) => match[order.indexOf(token) + 1] ?? "";
  try {
    return isoDate(`${part("YYYY")}-${part("MM")}-${part("DD")}`);
  } catch {
    return null;
  }
}

/** Where a row's columns are, by header name; a missing column makes the file unreadable. */
function columns(header: readonly string[], names: readonly string[], file: string) {
  return names.map((name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`${file} has no "${name}" column`);
    return index;
  });
}

/** The group YNAB's Plan export files every hidden category under, by its own name. */
const hiddenGroup = "Hidden Categories";

/**
 * Compares the engine's figures for a migrated plan with YNAB's export of it (FR-025,
 * constitution VI): every Plan.csv row's assigned, activity and available; each account's
 * Register total up to the export date; and Ready to Assign for each of YNAB's months. A value
 * that cannot be read, or a row that matches no category or account, is a difference: nothing
 * is skipped. Categories sharing a name in a group are matched to their rows as a set, each to
 * one row with all three figures equal; a different number of rows and categories is a
 * difference.
 */
export function compareExport(facts: PlanFacts, files: ExportFiles): Difference[] {
  const f = files.currencyFormat;
  const format: AmountFormat = {
    currencySymbol: f.currency_symbol,
    decimalSeparator: f.decimal_separator,
    groupSeparator: f.group_separator,
  };
  const show = (m: Money): string => {
    const units = Math.abs(m);
    const whole = String(Math.trunc(units / 1000));
    const thousandths = String(units % 1000).padStart(3, "0");
    // Shown at the currency's precision unless the amount needs a milliunit more.
    const fraction =
      thousandths.slice(f.decimal_digits).replaceAll("0", "") === ""
        ? thousandths.slice(0, f.decimal_digits)
        : thousandths;
    const digits = fraction === "" ? whole : `${whole}${f.decimal_separator}${fraction}`;
    const signed = f.symbol_first
      ? `${f.currency_symbol}${digits}`
      : `${digits}${f.currency_symbol}`;
    return m < 0 ? `-${signed}` : signed;
  };
  const differences: Difference[] = [];
  const figures = monthFigures(facts, files.exportDate);

  // Plan.csv: one row per category and month.
  const groups = new Map(facts.categoryGroups.map((g) => [g.id, g]));
  const live = facts.categories.filter(
    (c) => !c.deleted && groups.get(c.groupId)?.deleted !== true,
  );
  const isHidden = (c: (typeof live)[number]) => c.hidden || groups.get(c.groupId)?.hidden === true;
  const [header = [], ...planRows] = parseCsv(files.planCsv);
  const [monthAt, groupAt, nameAt, assignedAt, activityAt, availableAt] = columns(
    header,
    ["Month", "Category Group", "Category", "Assigned", "Activity", "Available"],
    "Plan.csv",
  ) as [number, number, number, number, number, number];
  // Rows of categories sharing a name in a group (a move in YNAB leaves them, YR-31, Lab L-18),
  // per month: the export carries no id, so they are matched as a set after the loop.
  const twins = new Map<
    string,
    { month: string; subject: string; categories: typeof live; rows: string[][] }
  >();
  for (const row of planRows) {
    const cell = (index: number) => row[index] ?? "";
    const group = cell(groupAt);
    const name = cell(nameAt);
    const subject = `${group}: ${name}`;
    const month = exportMonth(cell(monthAt));
    if (month === null) {
      differences.push({
        month: cell(monthAt),
        subject,
        figure: "month",
        ynab: cell(monthAt),
        ours: "not a month",
      });
      continue;
    }
    const matches = live.filter((c) =>
      group === hiddenGroup
        ? isHidden(c) && c.name === name
        : !isHidden(c) && c.name === name && groups.get(c.groupId)?.name === group,
    );
    if (matches.length > 1) {
      const key = `${month}\u0000${subject}`;
      const bucket = twins.get(key) ?? { month, subject, categories: matches, rows: [] };
      bucket.rows.push([...row]);
      twins.set(key, bucket);
      continue;
    }
    const category = matches[0];
    if (category === undefined) {
      differences.push({ month, subject, figure: "category", ynab: "row", ours: "no category" });
      continue;
    }
    const computed = figures.months.find((m) => m.month === month)?.categories.get(category.id);
    if (computed === undefined) {
      differences.push({ month, subject, figure: "month", ynab: "row", ours: "not computed" });
      continue;
    }
    for (const [figure, index, ours] of [
      ["assigned", assignedAt, computed.assigned],
      ["activity", activityAt, computed.activity],
      ["available", availableAt, computed.available],
    ] as const) {
      const parsed = parseAmount(cell(index), format);
      if (!parsed.ok || parsed.value !== ours)
        differences.push({ month, subject, figure, ynab: cell(index), ours: show(ours) });
    }
  }

  for (const { month, subject, categories, rows } of twins.values()) {
    if (rows.length !== categories.length) {
      const ours = `${String(categories.length)} categories`;
      differences.push(
        ...rows.map(() => ({ month, subject, figure: "category", ynab: "row", ours })),
      );
      continue;
    }
    const cells = figures.months.find((m) => m.month === month)?.categories;
    const unused = [...categories];
    for (const row of rows) {
      const read = [assignedAt, activityAt, availableAt].map((i) => row[i] ?? "");
      const parsed = read.map((text) => parseAmount(text, format));
      // Exact amounts: any category whose three figures equal the row's is as good as another.
      const at = unused.findIndex((c) => {
        const computed = cells?.get(c.id);
        return (
          computed !== undefined &&
          parsed.every(
            (p, i) =>
              p.ok && p.value === [computed.assigned, computed.activity, computed.available][i],
          )
        );
      });
      if (at >= 0) {
        unused.splice(at, 1);
        continue;
      }
      const ynab = `assigned ${read[0] ?? ""}, activity ${read[1] ?? ""}, available ${read[2] ?? ""}`;
      differences.push({
        month,
        subject,
        figure: "category",
        ynab,
        ours: "no category with these figures",
      });
    }
  }

  // Register.csv: each account's transactions entered by the export date.
  const [registerHeader = [], ...registerRows] = parseCsv(files.registerCsv);
  const [accountAt, dateAt, outflowAt, inflowAt] = columns(
    registerHeader,
    ["Account", "Date", "Outflow", "Inflow"],
    "Register.csv",
  ) as [number, number, number, number];
  const totals = new Map<string, Money>();
  for (const row of registerRows) {
    const cell = (index: number) => row[index] ?? "";
    const account = cell(accountAt);
    const date = exportDate(cell(dateAt), facts.plan.dateFormat);
    if (date === null) {
      differences.push({
        month: cell(dateAt),
        subject: account,
        figure: "date",
        ynab: cell(dateAt),
        ours: "not a date",
      });
      continue;
    }
    if (date > files.exportDate) continue;
    const outflow = parseAmount(cell(outflowAt), format);
    const inflow = parseAmount(cell(inflowAt), format);
    if (!outflow.ok || !inflow.ok) {
      const [figure, text] = outflow.ok ? ["inflow", cell(inflowAt)] : ["outflow", cell(outflowAt)];
      differences.push({
        month: date,
        subject: account,
        figure,
        ynab: text,
        ours: "row not counted",
      });
      continue;
    }
    totals.set(
      account,
      add(totals.get(account) ?? ZERO, sub(inflow.value, outflow.value, account), account),
    );
  }
  const balances = accountBalances(facts, files.exportDate);
  const asOf = files.exportDate as string;
  for (const [name, total] of totals) {
    const matches = facts.accounts.filter((a) => a.name === name);
    const account = matches.length === 1 ? matches[0] : undefined;
    if (account === undefined) {
      const ours = matches.length === 0 ? "no account" : `${String(matches.length)} accounts`;
      differences.push({ month: asOf, subject: name, figure: "account", ynab: show(total), ours });
      continue;
    }
    const ours = balances.get(account.id)?.total ?? ZERO;
    if (ours !== total)
      differences.push({
        month: asOf,
        subject: name,
        figure: "balance",
        ynab: show(total),
        ours: show(ours),
      });
  }
  for (const account of facts.accounts) {
    const ours = balances.get(account.id)?.total ?? ZERO;
    if (!totals.has(account.name) && ours !== ZERO)
      differences.push({
        month: asOf,
        subject: account.name,
        figure: "balance",
        ynab: "no rows",
        ours: show(ours),
      });
  }

  // months.json: Ready to Assign, as YNAB computed it for each month.
  for (const m of files.months) {
    if (m.deleted) continue;
    const month = m.month.slice(0, 7);
    const ynab = money(m.to_be_budgeted);
    const ours = figures.months.find((r) => r.month === month)?.readyToAssign;
    if (ours !== ynab)
      differences.push({
        month,
        subject: "Ready to Assign",
        figure: "readyToAssign",
        ynab: show(ynab),
        ours: ours === undefined ? "not computed" : show(ours),
      });
  }
  return differences;
}

/** A fact as the reconciliation prints it: absent and empty read as none. */
type Fact = string | number | boolean | null | undefined;
const shown = (value: Fact) =>
  value === null || value === undefined || value === "" ? "none" : String(value);

/** Collects differences: a figure each side shows otherwise, or a row only one side holds. */
function collector() {
  const differences: Difference[] = [];
  const compare = (
    month: string,
    subject: string,
    pairs: readonly (readonly [string, Fact, Fact])[],
  ) => {
    for (const [figure, ynab, ours] of pairs) {
      if (shown(ynab) !== shown(ours))
        differences.push({ month, subject, figure, ynab: shown(ynab), ours: shown(ours) });
    }
  };
  const presence = (month: string, subject: string, inYnab: boolean, figure: string) =>
    differences.push({
      month,
      subject,
      figure,
      ynab: inYnab ? "present" : "missing",
      ours: inYnab ? "missing" : "present",
    });
  return { differences, compare, presence };
}

/**
 * Every transaction and split part of the plan against YNAB's read of it, field by field
 * (research R16): the figures alone missed memos, flags and debt types a migration lost. Two
 * differences are the plan's on purpose and not reported: a split's parent carries no category,
 * its parts do (FR-016), and a split part's pair is linked back to its account and part, where
 * YNAB links it to nothing; the part carries YNAB's link and is compared (register YR-37).
 */
export function compareFacts(facts: PlanFacts, ynabPlan: PlanDetail): Difference[] {
  const plan = withUuidTransactionIds(ynabPlan);
  const parts = (plan.subtransactions ?? []).filter((p) => !p.deleted);
  const parents = new Set(parts.map((p) => p.transaction_id));
  const partPairs = new Set(parts.flatMap((p) => p.transfer_transaction_id ?? []));
  const { differences, compare, presence } = collector();

  const ours = new Map(facts.transactions.map((t) => [t.id, t]));
  const live = (plan.transactions ?? []).filter((t) => !t.deleted);
  for (const t of live) {
    const month = t.date.slice(0, 7);
    const subject = `transaction ${t.id}`;
    const o = ours.get(t.id);
    if (o === undefined) {
      presence(month, subject, true, "transaction");
      continue;
    }
    compare(month, subject, [
      ["accountId", t.account_id, o.accountId],
      ["date", t.date, o.date],
      ["amount", t.amount, o.amount],
      ["payeeId", t.payee_id, o.payeeId],
      // A split's parent has no category of ours, whatever YNAB keeps on it (YR-37).
      ["categoryId", parents.has(t.id) ? null : t.category_id, o.categoryId],
      // A part's pair: only the links YNAB leaves out are ours alone (YR-37).
      ...(partPairs.has(t.id) && t.transfer_account_id == null
        ? []
        : [["transferAccountId", t.transfer_account_id, o.transferAccountId] as const]),
      ...(partPairs.has(t.id) && t.transfer_transaction_id == null
        ? []
        : [["transferTransactionId", t.transfer_transaction_id, o.transferTransactionId] as const]),
      ["memo", t.memo, o.memo],
      ["cleared", t.cleared, o.cleared],
      ["approved", t.approved, o.approved],
      ["flagColor", t.flag_color, o.flagColor],
      ["debtTransactionType", t.debt_transaction_type, o.debtTransactionType],
      // What the migration carries of imports and matches (R13, YR-86).
      ["importId", t.import_id, o.importId],
      ["importPayeeName", t.import_payee_name, o.importPayeeName],
      ["importPayeeNameOriginal", t.import_payee_name_original, o.importPayeeNameOriginal],
      ["matchedTransactionId", t.matched_transaction_id, o.matchedTransactionId],
    ]);
  }
  // YNAB's Credit Card Interest category: its one internal category besides the fixed two (L-110).
  const fixed: readonly string[] = [ynabNames.readyToAssign, ynabNames.uncategorized];
  const interest = (plan.categories ?? []).filter(
    (c) => c.internal && !c.deleted && !fixed.includes(c.name),
  );
  const ourInterest = facts.categories.filter((c) => c.kind === "creditCardInterest");
  for (const c of interest) {
    const o = ourInterest.find((k) => k.id === c.id);
    if (o === undefined) presence("", c.name, true, "category");
    else
      compare("", c.name, [
        ["name", c.name, o.name],
        ["hidden", c.hidden, o.hidden],
      ]);
  }
  for (const o of ourInterest)
    if (!interest.some((c) => c.id === o.id)) presence("", o.name, false, "category");
  const inYnab = new Set(live.map((t) => t.id));
  for (const o of facts.transactions) {
    if (!inYnab.has(o.id))
      presence(o.date.slice(0, 7), `transaction ${o.id}`, false, "transaction");
  }

  const ourParts = new Map(facts.subtransactions.map((p) => [p.id, p]));
  const monthOf = (transactionId: string) =>
    ours.get(transactionId)?.date.slice(0, 7) ??
    // A part whose parent YNAB deleted and we lack: the deleted parent still dates it.
    plan.transactions?.find((t) => t.id === transactionId)?.date.slice(0, 7) ??
    "";
  for (const p of parts) {
    const subject = `split part ${p.id}`;
    const o = ourParts.get(p.id);
    if (o === undefined) {
      presence(monthOf(p.transaction_id), subject, true, "split part");
      continue;
    }
    compare(monthOf(p.transaction_id), subject, [
      ["transactionId", p.transaction_id, o.transactionId],
      ["amount", p.amount, o.amount],
      ["payeeId", p.payee_id, o.payeeId],
      ["categoryId", p.category_id, o.categoryId],
      ["memo", p.memo, o.memo],
      ["transferAccountId", p.transfer_account_id, o.transferAccountId],
      ["transferTransactionId", p.transfer_transaction_id, o.transferTransactionId],
    ]);
  }
  const partsInYnab = new Set(parts.map((p) => p.id));
  for (const o of facts.subtransactions) {
    if (!partsInYnab.has(o.id))
      presence(monthOf(o.transactionId), `split part ${o.id}`, false, "split part");
  }
  return differences;
}

/**
 * YNAB's own computed figures, from the plan read, against the engine's (T041, FR-024, research
 * R11): each month's assigned, activity, available and target figures per category, by id, and
 * Age of Money, every account's balances,
 * and every schedule and part. The plan read carries the same per-month figures as
 * `/months/{month}` (compared on the Lab plan and on two months of a real plan, 2026-12-20), so
 * no other request is made.
 */
export function comparePublished(
  facts: PlanFacts,
  ynabPlan: PlanDetail,
  today: IsoDate,
): Difference[] {
  const { differences, compare, presence } = collector();
  const asOf = monthOf(today) as string;

  // A loan's balance in YNAB counts its months' interest and escrow estimates not yet written:
  // this month's as uncleared (Lab L-84), an earlier month's as cleared (the active real plan's
  // loan, 2026-12-20, T043; register YR-47).
  const balances = accountBalances(facts, today);
  const loans = new Set(
    facts.accounts.filter((a) => loanAccountTypes.includes(a.type)).map((a) => a.id),
  );
  for (const a of (ynabPlan.accounts ?? []).filter((x) => !x.deleted)) {
    const ours = balances.get(a.id);
    const unwritten = loans.has(a.id) ? unwrittenLoanEstimates(facts, a.id, today) : [];
    const total = (list: readonly { amount: Money }[]) =>
      list.reduce((sum, e) => add(sum, e.amount, a.id), ZERO);
    const past = unwritten.filter((e) => monthOf(e.date) < asOf);
    compare(asOf, `account ${a.id}`, [
      ["balance", a.balance, ours && add(ours.total, total(unwritten), a.id)],
      ["clearedBalance", a.cleared_balance, ours && add(ours.cleared, total(past), a.id)],
    ]);
  }

  const stored = new Map(facts.targets.map((t) => [t.categoryId, t]));
  const ages = ageOfMoney(facts, today);
  const computed = new Map(monthFigures(facts, today).months.map((m) => [m.month, m.categories]));
  // YNAB's Ready to Assign category is no category of the grid: its activity is every entry
  // filed under Ready to Assign, card ones included (both real plans, every month,
  // 2026-12-20), which compareFacts checks entry by entry. The engine's Ready to Assign, which
  // counts card amounts as debt, is compared through to_be_budgeted.
  const inflowCategory = facts.categories.find((c) => c.kind === "readyToAssignInflow")?.id;
  const held = new Set(facts.categories.map((c) => c.id));
  const ynabMonths = (ynabPlan.months ?? []).filter((x) => !x.deleted);
  const shownMonths = new Set(ynabMonths.map((m) => m.month.slice(0, 7)));
  for (const month of computed.keys())
    if (!shownMonths.has(month)) presence(month, "month", false, "month");
  for (const m of ynabMonths) {
    const month = yearMonth(m.month.slice(0, 7));
    const figures = targetFigures(facts, today, month);
    const inYnab = new Map(m.categories.filter((c) => !c.deleted).map((c) => [c.id, c]));
    // Each category's figures by id, on either side: the export names categories, so it cannot
    // tell apart two of one name in a group (YR-31), and a swap between them shows only here.
    // YNAB's internal categories other than the two the plan holds are not migrated (map.ts).
    const cells = computed.get(month);
    if (cells === undefined) {
      presence(month, "month", true, "month");
    } else {
      const ids = new Set([
        ...[...inYnab.values()].filter((c) => !c.internal || held.has(c.id)).map((c) => c.id),
        ...cells.keys(),
      ]);
      ids.delete(inflowCategory ?? "");
      for (const categoryId of ids) {
        const c = inYnab.get(categoryId);
        const o = cells.get(categoryId);
        if (c === undefined || o === undefined) {
          presence(month, `category ${categoryId}`, c !== undefined, "category");
          continue;
        }
        compare(month, `category ${categoryId}`, [
          ["assigned", c.budgeted, o.assigned],
          ["activity", c.activity, o.activity],
          ["available", c.balance, o.available],
        ]);
      }
    }
    for (const categoryId of new Set([...inYnab.keys(), ...figures.keys()])) {
      const c = inYnab.get(categoryId);
      const o = figures.get(categoryId);
      if (c?.goal_type == null && o === undefined) continue;
      compare(month, `target ${categoryId}`, [
        // YNAB publishes the target's stored date in every month, not the month's due date
        // (real plans' reads: 457 of 457 month entries equal the category's), so it is compared
        // with the stored one; the plan read names it goal_target_month (register YR-63).
        [
          "targetDate",
          c?.goal_target_date ?? c?.goal_target_month,
          stored.get(categoryId)?.dueDate,
        ],
        // Before the creation month YNAB publishes null and the engine no figures (US1-AS9).
        // The API's months to budget is YNAB's expected completion: the months left for every
        // kind but an undated balance target, where it is the pace, 0 without one (both real
        // plans, 39 of 39 such cells, T043; the sync payload has no other such field).
        ["monthsToBudget", c?.goal_months_to_budget, o?.expectedCompletion],
        ["overallFunded", c?.goal_overall_funded, o?.overallFunded],
        ["overallLeft", c?.goal_overall_left, o?.overallLeft],
        // The API's underfunded, not the apps' (R3).
        ["underfunded", c?.goal_under_funded, o?.underfunded],
        ["percentageComplete", c?.goal_percentage_complete, o?.percentageComplete],
      ]);
    }
    compare(month, "Age of Money", [["ageOfMoney", m.age_of_money, ages.get(month)]]);
  }

  const schedules = new Map(facts.scheduledTransactions.map((s) => [s.id, s]));
  const liveSchedules = (ynabPlan.scheduled_transactions ?? []).filter((s) => !s.deleted);
  for (const s of liveSchedules) {
    const month = s.date_next.slice(0, 7);
    const subject = `schedule ${s.id}`;
    const o = schedules.get(s.id);
    if (o === undefined) {
      presence(month, subject, true, "schedule");
      continue;
    }
    // YNAB's next date must be one of the engine's dates walked from YNAB's anchor (FR-004):
    // ours is the first of them on or after YNAB's.
    const walked = nextDate(
      { ...o, dateNext: isoDate(s.date_first) },
      addDays(isoDate(s.date_next), -1),
    );
    compare(month, subject, [
      ["accountId", s.account_id, o.accountId],
      ["frequency", s.frequency, o.frequency],
      ["dateFirst", s.date_first, o.dateFirst],
      ["dateNext", s.date_next, walked],
      ["storedDateNext", s.date_next, o.dateNext],
      ["amount", s.amount, o.amount],
      ["payeeId", s.payee_id, o.payeeId],
      ["categoryId", s.category_id, o.categoryId],
      ["transferAccountId", s.transfer_account_id, o.transferAccountId],
      ["memo", s.memo, o.memo],
      ["flagColor", s.flag_color, o.flagColor],
    ]);
  }
  const inYnab = new Set(liveSchedules.map((s) => s.id));
  for (const o of facts.scheduledTransactions) {
    if (!inYnab.has(o.id)) presence(o.dateNext.slice(0, 7), `schedule ${o.id}`, false, "schedule");
  }

  const parts = (ynabPlan.scheduled_subtransactions ?? []).filter((p) => !p.deleted);
  const ourParts = new Map(facts.scheduledSubtransactions.map((p) => [p.id, p]));
  const monthOfSchedule = (id: string) => schedules.get(id)?.dateNext.slice(0, 7) ?? "";
  for (const p of parts) {
    const subject = `schedule part ${p.id}`;
    const o = ourParts.get(p.id);
    if (o === undefined) {
      presence(monthOfSchedule(p.scheduled_transaction_id), subject, true, "schedule part");
      continue;
    }
    compare(monthOfSchedule(p.scheduled_transaction_id), subject, [
      ["scheduledTransactionId", p.scheduled_transaction_id, o.scheduledTransactionId],
      ["amount", p.amount, o.amount],
      ["payeeId", p.payee_id, o.payeeId],
      ["categoryId", p.category_id, o.categoryId],
      ["transferAccountId", p.transfer_account_id, o.transferAccountId],
      ["memo", p.memo, o.memo],
    ]);
  }
  const partsInYnab = new Set(parts.map((p) => p.id));
  for (const o of facts.scheduledSubtransactions) {
    if (!partsInYnab.has(o.id))
      presence(
        monthOfSchedule(o.scheduledTransactionId),
        `schedule part ${o.id}`,
        false,
        "schedule part",
      );
  }
  return differences;
}

/**
 * One import against YNAB's (T016, SC-002): the same rows imported in the Lab plan and in a plan
 * migrated from it just before, paired by import id within the account. Each side makes its own
 * ids for what it creates, so a payee is compared by name, and a match by the entered transaction
 * the import folded into (an id both sides share), else "new".
 */
export function compareImports(
  ours: PlanFacts,
  ynabPlan: PlanDetail,
  accountId: string,
  entered: ReadonlySet<string>,
): Difference[] {
  const plan = withUuidTransactionIds(ynabPlan);
  const { differences, compare, presence } = collector();
  const ourPayee = new Map(ours.payees.map((p) => [p.id, p.name]));
  const ynabPayee = new Map((plan.payees ?? []).map((p) => [p.id, p.name]));
  const matchOf = (id: string) => (entered.has(id) ? id : "new");
  // An import is keyed by its id; an API match, whose live row shows none (L-122), by the entered
  // transaction it folded into.
  const keyOf = (
    accountOf: string,
    importId: string | null | undefined,
    id: string,
    matched: boolean,
  ) =>
    accountOf !== accountId
      ? null
      : importId != null
        ? `import ${accountId} ${importId}`
        : matched && entered.has(id)
          ? `match ${accountId} ${id}`
          : null;
  const ourImports = new Map(
    ours.transactions.flatMap((t) => {
      const key = keyOf(t.accountId, t.importId, t.id, t.matchedTransactionId !== null);
      return key === null ? [] : [[key, t] as const];
    }),
  );
  const ynabImports = (plan.transactions ?? []).flatMap((t) => {
    const key = t.deleted
      ? null
      : keyOf(t.account_id, t.import_id, t.id, t.matched_transaction_id != null);
    return key === null ? [] : [[key, t] as const];
  });
  for (const [subject, t] of ynabImports) {
    const month = t.date.slice(0, 7);
    const o = ourImports.get(subject);
    if (o === undefined) {
      presence(month, subject, true, "import");
      continue;
    }
    compare(month, subject, [
      ["date", t.date, o.date],
      ["amount", t.amount, o.amount],
      [
        "payee",
        t.payee_id == null ? null : ynabPayee.get(t.payee_id),
        o.payeeId === null ? null : ourPayee.get(o.payeeId),
      ],
      ["categoryId", t.category_id, o.categoryId],
      ["memo", t.memo, o.memo],
      ["cleared", t.cleared, o.cleared],
      ["approved", t.approved, o.approved],
      ["flagColor", t.flag_color, o.flagColor],
      ["importPayeeName", t.import_payee_name, o.importPayeeName],
      ["importPayeeNameOriginal", t.import_payee_name_original, o.importPayeeNameOriginal],
      ["match", matchOf(t.id), matchOf(o.id)],
    ]);
  }
  const inYnab = new Set(ynabImports.map(([key]) => key));
  for (const [key, o] of ourImports) {
    if (!inYnab.has(key)) presence(o.date.slice(0, 7), key, false, "import");
  }
  return differences;
}

export type ReportName = "incomeVsExpense" | "spendingBreakdown" | "spendingTrends" | "netWorth";
/** One report YNAB's Reflect exported for a preset range (L-121). */
export interface ReportReading {
  readonly report: ReportName;
  readonly preset: RangePreset;
  readonly csv: string;
}

/**
 * Each report against YNAB's Reflect export of it (T022, SC-003, L-121): the range is resolved from
 * the preset as YNAB resolves it, and every row is paired by its label (Spending reports: group and
 * category) and the order it comes in among equal labels, every column by its header. YNAB shows
 * each figure at the plan's step, so a cell matches when ours, exact, rounds to it; on an exact tie
 * either neighbour matches, as YNAB's display rounds a tie either way (YR-80). A row one side lacks
 * counts as zeros when its figures are all zero, as YNAB leaves out rows it has nothing for; a blank
 * Net Worth cell (an account not yet open that month) reads as zero, since the plan's facts hold no
 * opening date.
 */
export function compareReports(
  facts: PlanFacts,
  readings: readonly ReportReading[],
  today: IsoDate,
): Difference[] {
  const f = facts.plan.currencyFormat;
  const format: AmountFormat = {
    currencySymbol: f.currencySymbol,
    decimalSeparator: f.decimalSeparator,
    groupSeparator: f.groupSeparator,
  };
  const step = BigInt(stepOf(facts.plan.currencyDecimals));
  const differences: Difference[] = [];
  for (const reading of readings) {
    const range = resolveRange({ preset: reading.preset }, facts.plan.firstMonth, today);
    if ("code" in range) throw new Error(`${reading.preset}: ${range.code}`);
    const figure = `${reading.report} ${reading.preset}`;
    const ours = reportRows(facts, reading.report, range, today);
    const [header = [], ...rows] = parseCsv(reading.csv);
    const labels =
      reading.report === "spendingBreakdown" || reading.report === "spendingTrends" ? 2 : 1;
    const heads = header.slice(labels).map((h) => exportMonth(h) ?? h.toLowerCase());
    const theirs = keyed(
      rows.map((row) => ({
        label: row.slice(0, labels).join(" / "),
        cells: row.slice(labels).map((cell) => {
          if (cell.trim() === "") return exact(ZERO);
          const parsed = parseAmount(cell, format);
          if (!parsed.ok) throw new Error(`${figure}: "${cell}" ${parsed.reason}`);
          return exact(parsed.value);
        }),
      })),
    );
    const mine = keyed(ours.rows);
    if (ours.heads.join() !== heads.join()) {
      differences.push({
        month: "",
        subject: "columns",
        figure,
        ynab: heads.join(),
        ours: ours.heads.join(),
      });
      continue;
    }
    for (const key of new Set([...theirs.keys(), ...mine.keys()])) {
      const a = theirs.get(key);
      const b = mine.get(key);
      const label = (a ?? b)?.label ?? key;
      if (a === undefined || b === undefined) {
        if ((a ?? b)?.cells.every((c) => c.num === 0n) !== true)
          differences.push({
            month: "",
            subject: label,
            figure,
            ynab: a ? "present" : "missing",
            ours: b ? "present" : "missing",
          });
        continue;
      }
      heads.forEach((head, i) => {
        const y = a.cells[i] ?? exact(ZERO);
        const o = b.cells[i] ?? exact(ZERO);
        // |ours − shown| ≤ step / 2, in integers: 2·|o.num − y·o.den| ≤ step·o.den.
        const gap = o.num - y.num * o.den;
        if (2n * (gap < 0n ? -gap : gap) > step * o.den)
          differences.push({ month: head, subject: label, figure, ynab: text(y), ours: text(o) });
      });
    }
  }
  return differences;
}

interface Row {
  readonly label: string;
  readonly cells: readonly Rational[];
}

const exact = (m: Money): Rational => ({ num: BigInt(m), den: 1n });

/** Rows by label, the n-th row of a label keyed apart from the first. */
function keyed(rows: readonly Row[]): Map<string, Row> {
  const seen = new Map<string, number>();
  const result = new Map<string, Row>();
  for (const row of rows) {
    const n = seen.get(row.label) ?? 0;
    seen.set(row.label, n + 1);
    result.set(`${row.label}#${String(n)}`, row);
  }
  return result;
}

/** A figure in milliunits as decimal text: exact, or cut at the milliunit and marked "…". */
function text(r: Rational): string {
  const units = r.num < 0n ? -r.num : r.num;
  const whole = units / r.den;
  const digits = `${String(whole / 1000n)}.${String(whole % 1000n).padStart(3, "0")}`;
  return `${r.num < 0n ? "-" : ""}${digits}${units % r.den === 0n ? "" : "…"}`;
}

/** Our report laid out as YNAB's export lays it out: labels, then one cell per column. */
function reportRows(
  facts: PlanFacts,
  report: ReportName,
  range: MonthRange,
  today: IsoDate,
): { heads: string[]; rows: Row[] } {
  const cells = (l: ReportLine) => [...l.months.map(exact), l.average, exact(l.total)];
  const months = (list: readonly string[]) => [...list, "average", "total"];
  const name = (list: readonly { readonly id: string; readonly name: string }[]) => {
    const names = new Map(list.map((x) => [x.id, x.name]));
    return (id: string | null) => (id === null ? "" : (names.get(id) ?? id));
  };
  const category = name(facts.categories);
  const group = name(facts.categoryGroups);
  if (report === "incomeVsExpense") {
    const r = incomeVsExpense(facts, range);
    const payee = name(facts.payees);
    return {
      heads: months(r.months),
      rows: [
        { label: "All Income Sources", cells: cells(r.totalIncome) },
        ...r.income.map((l) => ({
          label: l.id === null ? "[No Payee]" : payee(l.id),
          cells: cells(l),
        })),
        { label: "Total Income", cells: cells(r.totalIncome) },
        { label: "Uncategorized Transactions", cells: cells(r.uncategorized) },
        ...r.expenses.flatMap((g) => [
          { label: group(g.groupId), cells: cells(g.total) },
          ...g.categories.map((l) => ({ label: category(l.id), cells: cells(l) })),
        ]),
        { label: "Total Expenses", cells: cells(r.totalExpenses) },
        { label: "Net Income", cells: cells(r.netIncome) },
      ],
    };
  }
  if (report === "netWorth") {
    const r = netWorth(facts, range, today);
    const account = name(facts.accounts);
    return {
      heads: [...r.months],
      rows: [
        ...r.accounts.map((a) => ({ label: account(a.id), cells: a.balances.map(exact) })),
        { label: "Net Worth", cells: r.net.map(exact) },
      ],
    };
  }
  const spending: {
    months: readonly string[];
    lines: readonly (ReportLine & { groupId: string | null })[];
  } =
    report === "spendingTrends"
      ? (() => {
          const r = spendingTrends(facts, range);
          return {
            months: r.months,
            lines: r.groups.flatMap((g) => g.categories.map((l) => ({ ...l, groupId: g.groupId }))),
          };
        })()
      : (() => {
          const r = spendingBreakdown(facts, range);
          return { months: r.months, lines: [...r.spending, ...r.positiveInflow] };
        })();
  return {
    heads: months(spending.months),
    rows: spending.lines.map((l) => ({
      label: `${group(l.groupId)} / ${category(l.id)}`,
      cells: cells(l),
    })),
  };
}

/**
 * Each match's partner against YNAB's (R13, YR-86): the transactions history holds the import a
 * match folded in, which names its live row as the live row names it. A match whose partner the
 * history lacks is counted unread, not a difference: the migration carried it without one.
 */
export function comparePartners(
  facts: PlanState,
  ynabPlan: PlanDetail,
  history: readonly TransactionSummaryBase[],
): { differences: Difference[]; unread: number } {
  const plan = withUuidTransactionIds(ynabPlan);
  const live = (plan.transactions ?? []).filter((t) => !t.deleted);
  const liveIds = new Set(live.map((t) => t.id));
  const held = new Map(history.map((h) => withUuidIds(h)).map((h) => [h.id, h]));
  const ours = new Map(facts.matchedPartners.map((p) => [p.id, p]));
  const payeeIds = new Set(facts.payees.map((p) => p.id));
  const { differences, compare, presence } = collector();
  const read = new Set<string>();
  let unread = 0;
  for (const t of live) {
    const partnerId = t.matched_transaction_id;
    if (partnerId == null) continue;
    const h = held.get(partnerId);
    if (h === undefined || liveIds.has(partnerId) || h.matched_transaction_id !== t.id) {
      unread += 1;
      continue;
    }
    read.add(partnerId);
    const month = h.date.slice(0, 7);
    const subject = `partner ${partnerId}`;
    const o = ours.get(partnerId);
    if (o === undefined) {
      presence(month, subject, true, "partner");
      continue;
    }
    compare(month, subject, [
      ["transactionId", t.id, o.transactionId],
      ["date", h.date, o.fields.date],
      ["amount", h.amount, o.fields.amount],
      // A payee the plan does not hold is carried as none (YR-86, kept ours).
      [
        "payeeId",
        h.payee_id != null && payeeIds.has(h.payee_id) ? h.payee_id : null,
        o.fields.payeeId,
      ],
      ["categoryId", h.category_id, o.fields.categoryId],
      ["memo", h.memo, o.fields.memo],
      ["cleared", h.cleared, o.fields.cleared],
      ["approved", h.approved, o.fields.approved],
      ["flagColor", h.flag_color, o.fields.flagColor],
      ["importId", h.import_id, o.fields.importId],
      ["importPayeeName", h.import_payee_name, o.fields.importPayeeName],
      ["importPayeeNameOriginal", h.import_payee_name_original, o.fields.importPayeeNameOriginal],
    ]);
  }
  for (const o of facts.matchedPartners)
    if (!read.has(o.id)) presence(o.fields.date.slice(0, 7), `partner ${o.id}`, false, "partner");
  return { differences, unread };
}

/**
 * Re-sends every import id YNAB holds, live and deleted, through the plan's own import as API rows,
 * without applying it (SC-001, US9-AS2): each must come back a duplicate or blocked, as YNAB's API
 * answers 409 `duplicate_import_ids`. Any row the import would create or match is a difference.
 */
export function resendImports(
  state: PlanState,
  ynabPlan: PlanDetail,
  history: readonly TransactionSummaryBase[],
  newId: () => string,
): { sent: number; differences: Difference[] } {
  const plan = withUuidTransactionIds(ynabPlan);
  const byAccount = new Map<string, Map<string, TransactionSummaryBase>>();
  // An account the plan does not hold is one YNAB deleted, which its whole read leaves out and
  // the migration does not carry: it re-sends nothing. A missing live account is reported with
  // the account balances, read from the export.
  const held = new Set(state.accounts.map((a) => a.id));
  for (const t of [...(plan.transactions ?? []), ...history.map((h) => withUuidIds(h))]) {
    if (t.import_id == null || !held.has(t.account_id)) continue;
    const ids = byAccount.get(t.account_id) ?? new Map<string, TransactionSummaryBase>();
    if (!ids.has(t.import_id)) ids.set(t.import_id, t);
    byAccount.set(t.account_id, ids);
  }
  const differences: Difference[] = [];
  let sent = 0;
  for (const [accountId, ids] of byAccount) {
    const sentRows = [...ids.entries()];
    sent += sentRows.length;
    const result = importOutcome(state, {
      accountId,
      includeBeforeReconciled: true,
      rows: sentRows.map(([importId, t]) => ({
        transactionId: newId(),
        payeeId: newId(),
        date: t.date,
        amount: t.amount,
        payeeText: t.import_payee_name ?? "",
        importId,
      })),
    });
    if (!result.ok) {
      differences.push({
        month: "",
        subject: `import ${accountId}`,
        figure: "resent",
        ynab: "duplicate",
        ours: result.error.code,
      });
      continue;
    }
    result.rows.forEach((outcome, i) => {
      const row = sentRows[i];
      if (row === undefined || outcome === "duplicate" || outcome === "blocked") return;
      differences.push({
        month: row[1].date.slice(0, 7),
        subject: `import ${accountId} ${row[0]}`,
        figure: "resent",
        ynab: "duplicate",
        ours: outcome,
      });
    });
  }
  return { sent, differences };
}
