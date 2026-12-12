import {
  accountBalances,
  add,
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
} from "@ynab-v2/domain";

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
 * that cannot be read, or a row that matches no category or account or several, is a
 * difference: nothing is skipped.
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
    const category = matches.length === 1 ? matches[0] : undefined;
    if (category === undefined) {
      const ours = matches.length === 0 ? "no category" : `${String(matches.length)} categories`;
      differences.push({ month, subject, figure: "category", ynab: "row", ours });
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
