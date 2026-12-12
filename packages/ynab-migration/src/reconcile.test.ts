import { isoDate, type PlanFacts } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applySteps } from "./in-memory-plan.ts";
import { planToSteps } from "./map.ts";
import { compareExport, parseCsv, type ExportFiles } from "./reconcile.ts";
import { id, names, richPlan } from "./ynab-fixtures.ts";

/**
 * The reconciliation against YNAB's own export (T045, FR-025, contracts/migration-cli.md). The
 * export below is written the way YNAB wrote the reference export of 2026-12-12: a BOM, quoted
 * text, unquoted amounts with the plan's symbol and no group separator, "Mmm YYYY" months,
 * dates in the plan's date format, and hidden categories under a "Hidden Categories" group.
 */
const currencyFormat = {
  iso_code: "COP",
  example_format: "123,456.78",
  decimal_digits: 2,
  decimal_separator: ".",
  symbol_first: true,
  group_separator: ",",
  currency_symbol: "$",
  display_symbol: true,
};

function facts(): PlanFacts {
  const { p, movements } = richPlan();
  p.currency_format = currencyFormat;
  const steps = planToSteps(
    { plan: p, serverKnowledge: 7, moneyMovements: movements, moneyMovementGroups: [] },
    { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
  );
  return applySteps(steps, `migration:ynab:${id(1)}`, "2026-11-20");
}

const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;

/** YNAB starts each CSV with a byte-order mark. */
const bom = "﻿";

function planCsv(rows: readonly (readonly [string, string, string, string, string, string])[]) {
  const header = [
    "Month",
    "Category Group/Category",
    "Category Group",
    "Category",
    "Assigned",
    "Activity",
    "Available",
  ];
  return `${bom}${[
    header.map(quote).join(","),
    ...rows.map(([m, g, c, a, act, av]) =>
      [quote(m), quote(`${g}: ${c}`), quote(g), quote(c), a, act, av].join(","),
    ),
  ].join("\r\n")}\r\n`;
}

function registerCsv(rows: readonly (readonly [string, string, string, string])[]) {
  const header = ["Account", "Flag", "Date", "Payee", "Category Group/Category", "Category Group"];
  const rest = ["Category", "Memo", "Outflow", "Inflow", "Cleared"];
  return `${bom}${[
    [...header, ...rest].map(quote).join(","),
    ...rows.map(([account, date, outflow, inflow]) =>
      [quote(account), quote(""), quote(date), quote("x"), quote(""), quote(""), quote("")]
        .concat([quote(""), outflow, inflow, quote("Cleared")])
        .join(","),
    ),
  ].join("\r\n")}\r\n`;
}

const card = names.card;
const food = names.food;
type PlanRow = readonly [string, string, string, string, string, string];
const matchingPlan: PlanRow[] = [
  ["Nov 2026", "Credit Card Payments", card, "$10.00", "$30.00", "$40.00"],
  ["Nov 2026", "Hidden Categories", food, "$150.00", "-$110.00", "$40.00"],
  ["Dec 2026", "Credit Card Payments", card, "$0.00", "$0.00", "$40.00"],
  ["Dec 2026", "Hidden Categories", food, "$0.00", "$0.00", "$40.00"],
];
const matchingRegister: (readonly [string, string, string, string])[] = [
  ["Checking", "05/11/2026", "$0.00", "$2000.00"],
  ["Checking", "05/11/2026", "$50.00", "$0.00"],
  ["Checking", "05/11/2026", "$30.00", "$0.00"],
  [card, "05/11/2026", "$80.00", "$0.00"],
  [card, "05/11/2026", "$0.00", "$50.00"],
  // Scheduled: after the export date, so YNAB has not entered it yet.
  ["Checking", "25/11/2026", "$999.00", "$0.00"],
];
const months = [
  { month: "2026-11-01", to_be_budgeted: 1_840_000, deleted: false },
  { month: "2026-12-01", to_be_budgeted: 1_840_000, deleted: false },
];

function files(overrides: Partial<ExportFiles> = {}): ExportFiles {
  return {
    planCsv: planCsv(matchingPlan),
    registerCsv: registerCsv(matchingRegister),
    months,
    currencyFormat,
    exportDate: isoDate("2026-11-20"),
    ...overrides,
  };
}

describe("parsing YNAB's CSV export", () => {
  it("reads quoted fields with commas, doubled quotes and line breaks, a BOM and CRLF", () => {
    expect(parseCsv('﻿"a","b, c"\r\n"say ""hi""",$1.00\r\n"two\nlines",\r\n')).toEqual([
      ["a", "b, c"],
      ['say "hi"', "$1.00"],
      ["two\nlines", ""],
    ]);
  });
});

describe("comparing a migrated plan with YNAB's export (T045, FR-025)", () => {
  it("finds no difference when every figure, balance and Ready to Assign agrees (SC-001)", () => {
    expect(compareExport(facts(), files())).toEqual([]);
  });

  it("lists a seeded difference with both values (US2-AS6)", () => {
    const rows = matchingPlan.map((r, i) =>
      i === 1 ? ([r[0], r[1], r[2], r[3], "-$111.00", r[5]] as const) : r,
    );
    expect(compareExport(facts(), files({ planCsv: planCsv(rows) }))).toEqual([
      {
        month: "2026-11",
        subject: `Hidden Categories: ${food}`,
        figure: "activity",
        ynab: "-$111.00",
        ours: "-$110.00",
      },
    ]);
  });

  it("reports a row whose key matches no category, or several, as a difference", () => {
    const rows: PlanRow[] = [
      ...matchingPlan,
      ["Nov 2026", "Credit Card Payments", "Nowhere", "$0.00", "$0.00", "$0.00"],
    ];
    const twice = facts();
    const original = twice.categories.find((c) => c.name === card);
    if (original === undefined) throw new Error("the fixture has the card's payment category");
    const duplicated = { ...twice, categories: [...twice.categories, { ...original, id: id(99) }] };
    expect(compareExport(facts(), files({ planCsv: planCsv(rows) }))).toEqual([
      expect.objectContaining({
        subject: "Credit Card Payments: Nowhere",
        figure: "category",
        ours: "no category",
      }),
    ]);
    expect(compareExport(duplicated, files())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: `Credit Card Payments: ${card}`,
          figure: "category",
          ours: "2 categories",
        }),
      ]),
    );
  });

  it("reports an amount that does not parse as a difference instead of skipping it", () => {
    const rows = matchingPlan.map((r, i) =>
      i === 0 ? ([r[0], r[1], r[2], "$1O.00", r[4], r[5]] as const) : r,
    );
    expect(compareExport(facts(), files({ planCsv: planCsv(rows) }))).toEqual([
      expect.objectContaining({
        month: "2026-11",
        subject: `Credit Card Payments: ${card}`,
        figure: "assigned",
        ynab: "$1O.00",
      }),
    ]);
  });

  it("sums the Register per account up to the export date, and reports a balance that differs", () => {
    const register = matchingRegister.map((r, i) =>
      i === 3 ? ([r[0], r[1], "$81.00", r[3]] as const) : r,
    );
    expect(compareExport(facts(), files({ registerCsv: registerCsv(register) }))).toEqual([
      { month: "2026-11-20", subject: card, figure: "balance", ynab: "-$31.00", ours: "-$30.00" },
    ]);
  });

  it("compares Ready to Assign with YNAB's month figures", () => {
    const changed = months.map((m) =>
      m.month === "2026-12-01" ? { ...m, to_be_budgeted: 1_000_000 } : m,
    );
    expect(compareExport(facts(), files({ months: changed }))).toEqual([
      {
        month: "2026-12",
        subject: "Ready to Assign",
        figure: "readyToAssign",
        ynab: "$1000.00",
        ours: "$1840.00",
      },
    ]);
  });
});
