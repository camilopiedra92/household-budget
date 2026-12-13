import { isoDate, type PlanFacts } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applySteps } from "./in-memory-plan.ts";
import { planToSteps } from "./map.ts";
import type { PlanDetail } from "ynab";
import { compareExport, compareFacts, parseCsv, type ExportFiles } from "./reconcile.ts";
import { id, names, part, richPlan, tx } from "./ynab-fixtures.ts";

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

  it("matches the rows of two categories sharing a name in a group as a set, in any order (YR-31, Lab L-18)", () => {
    const plan = facts();
    const original = plan.categories.find((c) => c.name === food);
    if (original === undefined) throw new Error("the fixture has the food category");
    const twin = { ...plan, categories: [...plan.categories, { ...original, id: id(99) }] };
    const rows: PlanRow[] = [
      ...matchingPlan,
      ["Nov 2026", "Hidden Categories", food, "$0.00", "$0.00", "$0.00"],
      // December lists the twin first.
      ["Dec 2026", "Hidden Categories", food, "$0.00", "$0.00", "$0.00"],
    ];
    const reordered = [rows[0], rows[1], rows[2], rows[5], rows[3], rows[4]] as PlanRow[];
    expect(compareExport(twin, files({ planCsv: planCsv(reordered) }))).toEqual([]);
    const wrong = reordered.map((r, i) =>
      i === 3 ? ([r[0], r[1], r[2], r[3], r[4], "$1.00"] as const) : r,
    );
    expect(compareExport(twin, files({ planCsv: planCsv(wrong) }))).toEqual([
      expect.objectContaining({
        month: "2026-12",
        subject: `Hidden Categories: ${food}`,
        figure: "category",
        ynab: "assigned $0.00, activity $0.00, available $1.00",
        ours: "no category with these figures",
      }),
    ]);
    // Each category answers one row: two rows with the food's figures leave the twin unmatched.
    const both = reordered.map((r, i) => (i === 3 ? reordered[4] : r)) as PlanRow[];
    expect(compareExport(twin, files({ planCsv: planCsv(both) }))).toEqual([
      expect.objectContaining({ month: "2026-12", ours: "no category with these figures" }),
    ]);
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

/**
 * Facts against YNAB's own read (research R16): figures alone missed 20 memos and flags and 6
 * debt types a real migration lost (2026-12-12). Every transaction and split part is compared
 * field by field with the plan read at the export's server knowledge.
 */
describe("compareFacts: every transaction and part against YNAB's read (FR-025, R16)", () => {
  const ynab = (edit: (p: PlanDetail) => PlanDetail = (p) => p) => edit(richPlan().p);
  const withTransactions = (
    p: PlanDetail,
    f: (t: NonNullable<PlanDetail["transactions"]>) => object[],
  ) => ({ ...p, transactions: f(p.transactions ?? []) }) as PlanDetail;

  it("finds no difference when every transaction and part is YNAB's", () => {
    expect(compareFacts(facts(), ynab())).toEqual([]);
  });

  it("names the transaction and the field YNAB holds otherwise", () => {
    const read = ynab((p) =>
      withTransactions(p, (ts) =>
        ts.map((t) => (t.id === id(53) ? { ...t, flag_color: "blue" } : t)),
      ),
    );
    expect(compareFacts(facts(), read)).toEqual([
      {
        month: "2026-11",
        subject: `transaction ${id(53)}`,
        figure: "flagColor",
        ynab: "blue",
        ours: "none",
      },
    ]);
  });

  it("reports a transaction only YNAB holds, and one YNAB deleted that we still hold", () => {
    const read = ynab((p) =>
      withTransactions(p, (ts) => [
        ...ts.map((t) => (t.id === id(51) ? { ...t, deleted: true } : t)),
        tx(57, 30, -1_000, { category_id: id(23) }),
      ]),
    );
    expect(compareFacts(facts(), read)).toEqual([
      {
        month: "2026-11",
        subject: `transaction ${id(57)}`,
        figure: "transaction",
        ynab: "present",
        ours: "missing",
      },
      {
        month: "2026-11",
        subject: `transaction ${id(51)}`,
        figure: "transaction",
        ynab: "missing",
        ours: "present",
      },
    ]);
  });

  it("names a split part whose memo YNAB holds otherwise", () => {
    const read = {
      ...ynab(),
      subtransactions: (ynab().subtransactions ?? []).map((s) =>
        s.id === id(56) ? { ...s, memo: "otro" } : s,
      ),
    } as PlanDetail;
    expect(compareFacts(facts(), read)).toEqual([
      {
        month: "2026-11",
        subject: `split part ${id(56)}`,
        figure: "memo",
        ynab: "otro",
        ours: "postre",
      },
    ]);
  });

  // Re-check of T052 (LOW): the two skips hid a wrong link or category of ours, and a part
  // whose parent YNAB deleted had no month.
  it("still reports a wrong link of ours on a part's pair, a category on our split parent, and dates an orphan part", () => {
    const read = {
      ...ynab(),
      transactions: [
        ...(ynab().transactions ?? []),
        tx(81, 31, 40_000, { payee_id: id(130), transfer_account_id: id(30) }),
        tx(80, 30, -100_000, { deleted: true }),
      ],
      subtransactions: [
        ...(ynab().subtransactions ?? []),
        part(83, 80, -40_000, { transfer_account_id: id(31), transfer_transaction_id: id(81) }),
      ],
    } as PlanDetail;
    const ours = facts();
    const side = ours.transactions.find((t) => t.id === id(53));
    if (side === undefined) throw new Error("the fixture has transfer side 53");
    const withPair = {
      ...ours,
      transactions: [
        ...ours.transactions.map((t) => (t.id === id(54) ? { ...t, categoryId: id(23) } : t)),
        {
          ...side,
          id: id(81),
          amount: 40_000,
          transferAccountId: id(32),
          transferTransactionId: null,
          memo: null,
          flagColor: null,
        },
      ],
    } as PlanFacts;
    const found = compareFacts(withPair, read).map((d) => [d.month, d.subject, d.figure]);
    expect(found).toEqual(
      expect.arrayContaining([
        ["2026-11", `transaction ${id(54)}`, "categoryId"],
        ["2026-11", `transaction ${id(81)}`, "transferAccountId"],
        ["2026-11", `split part ${id(83)}`, "split part"],
      ]),
    );
  });

  // YNAB keeps a category on a split's parent (191 in two real plans); the plan gives the parent
  // none, its parts carry them (FR-016). YNAB links a split part's pair back to nothing (12 in a
  // real plan); the plan links it, and the part carries YNAB's link (register YR-37).
  it("does not report the two differences the plan keeps on purpose (YR-37, FR-016)", () => {
    const withSplitTransfer = (p: PlanDetail) =>
      ({
        ...withTransactions(p, (ts) => [
          ...ts.map((t) => (t.id === id(54) ? { ...t, category_id: id(23) } : t)),
          tx(81, 31, 40_000, { payee_id: id(130) }),
          tx(80, 30, -100_000),
        ]),
        subtransactions: [
          ...(p.subtransactions ?? []),
          part(82, 80, -60_000, { category_id: id(23) }),
          part(83, 80, -40_000, {
            transfer_account_id: id(31),
            payee_id: id(131),
            transfer_transaction_id: id(81),
          }),
        ],
      }) as PlanDetail;
    const read = ynab(withSplitTransfer);
    const ours = applySteps(
      planToSteps(
        {
          plan: read,
          serverKnowledge: 7,
          moneyMovements: richPlan().movements,
          moneyMovementGroups: [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
    expect(compareFacts(ours, read)).toEqual([]);
  });
});
