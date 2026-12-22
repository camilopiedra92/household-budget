import { isoDate, money, monthFigures, type PlanFacts, type PlanState } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import { applySteps } from "./in-memory-plan.ts";
import { planToSteps } from "./map.ts";
import type { PlanDetail, TransactionDetail } from "ynab";
import {
  compareExport,
  compareFacts,
  compareImports,
  comparePartners,
  comparePublished,
  compareReports,
  type ReportReading,
  parseCsv,
  resendImports,
  type ExportFiles,
} from "./reconcile.ts";
import { category, id, month, names, part, richPlan, tx } from "./ynab-fixtures.ts";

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
    {
      plan: p,
      serverKnowledge: 7,
      moneyMovements: movements,
      moneyMovementGroups: [],
      transactionHistory: [],
    },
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
          transactionHistory: [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
    expect(compareFacts(ours, read)).toEqual([]);
  });
});

describe("comparePublished: YNAB's own figures against the engine's (T041, FR-024, R11)", () => {
  const today = isoDate("2026-11-20");
  // A monthly savings target of 100 on food, which November funds with 150 (R3): YNAB's API
  // publishes 1 month to budget, 0 underfunded, 150 funded, 0 left and 100%.
  const target = {
    goal_type: "MF",
    goal_target: 100_000,
    goal_cadence: 1,
    goal_cadence_frequency: 1,
    goal_creation_month: "2026-11-01",
    goal_needs_whole_amount: null,
    goal_day: null,
    goal_target_month: null,
    goal_snoozed_at: null,
  };
  const figures = {
    goal_months_to_budget: 1,
    goal_under_funded: 0,
    goal_overall_funded: 150_000,
    goal_overall_left: 0,
    goal_percentage_complete: 100,
  };
  const schedule = {
    id: id(60),
    // Monthly on the 31st: November's falls on the 30th (FR-004).
    date_first: "2026-10-31",
    date_next: "2026-11-30",
    frequency: "monthly",
    amount: -40_000,
    memo: null,
    flag_color: null,
    account_id: id(30),
    payee_id: id(40),
    category_id: id(23),
    transfer_account_id: null,
    deleted: false,
  };
  /**
   * richPlan with a target, a schedule, Age of Money and an open loan of 1,000 at 12%: its 100
   * payment on the 5th brings the month's estimate, 1,000 × 12% / 12 = 10, into YNAB's balance
   * as uncleared (Lab L-84, register YR-47), so YNAB shows -910 with -900 cleared.
   */
  function read(edit: (p: PlanDetail) => void = () => undefined): PlanDetail {
    const { p } = richPlan();
    const food = { ...category(23, id(12), names.food), ...target };
    const balances: Record<string, [number, number]> = {
      [id(30)]: [1_820_000, 1_820_000],
      [id(31)]: [-30_000, -30_000],
      [id(32)]: [-910_000, -900_000],
    };
    const r = {
      ...p,
      categories: (p.categories ?? []).map((c) => (c.id === id(23) ? food : c)),
      months: [
        month("2026-11-01", {
          age_of_money: null,
          // YNAB lists every category each month. November: food 150 assigned, 110 spent, 40
          // available; 100 spent uncategorized; the card's 30 of food spending set aside.
          categories: [
            { ...food, budgeted: 150_000, activity: -110_000, balance: 40_000, ...figures },
            {
              ...category(21, id(10), "Uncategorized", { internal: true }),
              activity: -100_000,
              balance: -100_000,
            },
            { ...category(22, id(11), names.card), activity: 30_000, balance: 30_000 },
          ],
        }),
        // YNAB lists the month after the last it holds (YR-36): December carries food's 40 and
        // the card's 30, Uncategorized's overspending is gone, and the target asks its 100.
        month("2026-12-01", {
          age_of_money: null,
          categories: [
            {
              ...food,
              balance: 40_000,
              goal_months_to_budget: 1,
              goal_under_funded: 100_000,
              goal_overall_funded: 0,
              goal_overall_left: 100_000,
              goal_percentage_complete: 0,
            },
            { ...category(21, id(10), "Uncategorized", { internal: true }) },
            { ...category(22, id(11), names.card), balance: 30_000 },
          ],
        }),
      ],
      transactions: [
        ...(p.transactions ?? []),
        tx(57, 32, -1_000_000, { date: "2026-11-01", payee_id: id(42) }),
        tx(58, 30, -100_000, {
          transfer_account_id: id(32),
          payee_id: id(132),
          transfer_transaction_id: id(59),
        }),
        tx(59, 32, 100_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(58),
          debt_transaction_type: "payment",
        }),
      ],
      payees: [
        ...(p.payees ?? []),
        { id: id(42), name: "Starting Balance", transfer_account_id: null, deleted: false },
      ],
      accounts: (p.accounts ?? []).map((a) => {
        const [balance, cleared] = balances[a.id] ?? [0, 0];
        const rates = a.id === id(32) ? { "2026-11-01": 12_000 } : a.debt_interest_rates;
        return {
          ...a,
          closed: false,
          debt_interest_rates: rates,
          balance,
          cleared_balance: cleared,
        };
      }),
      scheduled_transactions: [schedule],
      scheduled_subtransactions: [],
    } as unknown as PlanDetail;
    edit(r);
    return r;
  }
  const migrated = (p: PlanDetail) =>
    applySteps(
      planToSteps(
        {
          plan: p,
          serverKnowledge: 7,
          moneyMovements: richPlan().movements,
          moneyMovementGroups: [],
          transactionHistory: [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
  const ours = migrated(read());
  /** The engine's November figures for a category, as YNAB's read names them. */
  const cell = (n: number) => {
    const c = monthFigures(ours, today)
      .months.find((m) => m.month === "2026-11")
      ?.categories.get(id(n));
    if (c === undefined) throw new Error(`no figures for ${id(n)}`);
    return { budgeted: c.assigned, activity: c.activity, balance: c.available };
  };
  const monthCategory = (p: PlanDetail) => {
    const found = p.months?.[0]?.categories.find((c) => c.id === id(23));
    if (found === undefined) throw new Error("no food in November");
    return found as unknown as Record<string, unknown>;
  };

  it("reports two categories whose figures YNAB shows the other way round, by id (owner's list 8)", () => {
    // The export names categories, so two of one name in a group are matched by their figures
    // and a swap between them goes unseen; YNAB's read carries ids and settles it.
    const swapped = read((p) => {
      const food = monthCategory(p);
      const card = { ...category(22, id(11), names.card), ...cell(22) };
      const [foodCell, cardCell] = [cell(23), cell(22)];
      Object.assign(food, cardCell);
      p.months?.[0]?.categories.push({ ...card, ...foodCell });
    });
    expect(
      comparePublished(ours, swapped, today)
        .filter((d) => d.subject.startsWith("category"))
        .map((d) => [d.subject, d.figure]),
    ).toEqual([
      [`category ${id(23)}`, "assigned"],
      [`category ${id(23)}`, "activity"],
      [`category ${id(23)}`, "available"],
      [`category ${id(22)}`, "assigned"],
      [`category ${id(22)}`, "activity"],
      [`category ${id(22)}`, "available"],
    ]);
  });

  it("reports a category only one side holds figures for, but not an internal one YNAB keeps to itself", () => {
    // The migration carries Ready to Assign and Uncategorized of YNAB's internal categories, no
    // other (map.ts); a category the engine holds and YNAB's month lacks is a difference.
    const oneSided = read((p) => {
      const months = p.months ?? [];
      const november = months[0];
      if (november === undefined) throw new Error("no November");
      november.categories = november.categories.filter((c) => c.id !== id(22));
      november.categories.push({
        ...category(29, id(10), "Deferred Income SubCategory", { internal: true, hidden: true }),
      });
    });
    expect(
      comparePublished(ours, oneSided, today)
        .filter((d) => d.subject.startsWith("category"))
        .map((d) => [d.subject, d.figure, d.ynab, d.ours]),
    ).toEqual([[`category ${id(22)}`, "category", "missing", "present"]]);
  });

  it("finds no difference in a plan with two Credit Card Interest categories, their figures joined", () => {
    const interest = (n: number, figures: object) => ({
      ...category(n, id(10), "Credit Card Interest", { internal: true }),
      ...figures,
    });
    const none = { budgeted: 0, activity: 0, balance: 0 };
    const charged = (amount: number) => ({ budgeted: 0, activity: amount, balance: amount });
    const twice = read((p) => {
      p.categories?.push(interest(24, none), interest(25, none));
      p.transactions?.push(
        tx(88, 31, -1_000, { category_id: id(24) }) as never,
        tx(89, 31, -2_000, { category_id: id(25) }) as never,
      );
      p.months?.[0]?.categories.push(interest(24, charged(-1_000)), interest(25, charged(-2_000)));
    });
    const facts = applySteps(
      planToSteps(
        {
          plan: twice,
          serverKnowledge: 7,
          moneyMovements: [],
          moneyMovementGroups: [],
          transactionHistory: [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
    const interests = [id(24), id(25)].map((c) => `category ${c}`);
    expect(
      comparePublished(facts, twice, today).filter(
        (d) => interests.includes(d.subject) && d.month === "2026-11",
      ),
    ).toEqual([]);
    expect(compareFacts(facts, twice).filter((d) => d.subject.includes("Interest"))).toEqual([]);
  });

  it("reports once a month YNAB shows that the engine does not cover", () => {
    const later = read((p) => {
      p.months?.push(
        month("2027-06-01", { categories: [{ ...category(23, id(12), names.food) }] }),
      );
    });
    expect(
      comparePublished(ours, later, today)
        .filter((d) => d.month === "2027-06" && !d.subject.startsWith("target"))
        .map((d) => [d.subject, d.figure, d.ynab, d.ours]),
    ).toEqual([["month", "month", "present", "missing"]]);
  });

  it("reports once a month the engine covers that YNAB does not show (review of 40836f6)", () => {
    const fewer = read((p) => {
      p.months = (p.months ?? []).filter((m) => m.month !== "2026-11-01");
    });
    expect(
      comparePublished(ours, fewer, today)
        .filter((d) => d.month === "2026-11" && !d.subject.startsWith("target"))
        .map((d) => [d.subject, d.figure, d.ynab, d.ours]),
    ).toEqual([["month", "month", "missing", "present"]]);
  });

  it("leaves YNAB's Ready to Assign category, a sum of entries, to the entry comparison", () => {
    // Its activity is every entry filed under Ready to Assign, card ones included, where the
    // engine counts card amounts as debt (L-7, L-8, L-31); compareFacts checks those entries.
    const withInflowCategory = read((p) => {
      p.months?.[0]?.categories.push({
        ...category(20, id(10), "Inflow: Ready to Assign", { internal: true }),
        activity: 1,
        balance: 1,
      });
    });
    expect(comparePublished(ours, withInflowCategory, today)).toEqual([]);
  });

  it("finds no difference when YNAB's figures are the engine's (US8-AS1)", () => {
    expect(comparePublished(ours, read(), today)).toEqual([]);
  });

  it("reads months to budget as the expected completion: an undated balance target's pace", () => {
    // 1,000 to hold, 40 held after November's 150 assigned and 110 spent: 960 left at 150 a
    // month is 7 months, where the period's months left would be 1 (both real plans, T043).
    const balance = {
      goal_type: "TB",
      goal_target: 1_000_000,
      goal_cadence: null,
      goal_cadence_frequency: null,
      goal_target_month: null,
      goal_months_to_budget: 7,
    };
    const withBalance = read((p) => {
      const food = p.categories?.find((c) => c.id === id(23));
      if (food === undefined) throw new Error("no food");
      Object.assign(food, balance);
      Object.assign(monthCategory(p), balance);
    });
    const differences = comparePublished(migrated(withBalance), withBalance, today);
    expect(
      differences.filter((d) => d.month === "2026-11" && d.figure === "monthsToBudget"),
    ).toEqual([]);
  });

  it.each([
    ["goal_months_to_budget", 2, "monthsToBudget", "1"],
    ["goal_under_funded", 5_000, "underfunded", "0"],
    ["goal_overall_funded", 140_000, "overallFunded", "150000"],
    ["goal_overall_left", 5_000, "overallLeft", "0"],
    ["goal_percentage_complete", 99, "percentageComplete", "100"],
    ["goal_target_month", "2026-12-01", "targetDate", "none"],
  ])("reports %s per month and category when it differs", (field, value, figure, engine) => {
    const differences = comparePublished(
      ours,
      read((p) => void (monthCategory(p)[field] = value)),
      today,
    );
    expect(differences).toEqual([
      {
        month: "2026-11",
        subject: `target ${id(23)}`,
        figure,
        ynab: String(value),
        ours: engine,
      },
    ]);
  });

  it("agrees where YNAB publishes no figures before the target's creation month (US1-AS9)", () => {
    // A plan from October, which assigns and spends nothing until November.
    const before = read((p) => {
      p.first_month = "2026-10-01";
      p.months = [
        month("2026-10-01", {
          categories: [
            {
              ...monthCategory(p),
              budgeted: 0,
              activity: 0,
              balance: 0,
              goal_months_to_budget: null,
              goal_under_funded: null,
              goal_overall_funded: null,
              goal_overall_left: null,
              goal_percentage_complete: null,
            },
            { ...category(21, id(10), "Uncategorized", { internal: true }) },
            { ...category(22, id(11), names.card) },
          ],
        }),
        ...(p.months ?? []),
      ] as NonNullable<PlanDetail["months"]>;
    });
    expect(comparePublished(migrated(before), before, today)).toEqual([]);
  });

  it("reports a target only one side holds figures for", () => {
    const none = read((p) => {
      const c = monthCategory(p);
      for (const k of Object.keys(c)) if (k.startsWith("goal_")) c[k] = null;
    });
    expect(comparePublished(ours, none, today).map((d) => [d.subject, d.figure, d.ynab])).toEqual([
      [`target ${id(23)}`, "monthsToBudget", "none"],
      [`target ${id(23)}`, "overallFunded", "none"],
      [`target ${id(23)}`, "overallLeft", "none"],
      [`target ${id(23)}`, "underfunded", "none"],
      [`target ${id(23)}`, "percentageComplete", "none"],
    ]);
  });

  it("compares the API's underfunded, which a snooze leaves as it is, not the apps' (R3, L-87)", () => {
    // A target of 200 with 150 assigned: 50 underfunded, snoozed for November.
    const snoozed = read((p) => {
      const raise = (c: object) => ({
        ...c,
        goal_target: 200_000,
        goal_snoozed_at: "2026-11-10T12:00:00.000Z",
      });
      p.categories = (p.categories ?? []).map((c) =>
        c.id === id(23) ? raise(c) : c,
      ) as NonNullable<PlanDetail["categories"]>;
      Object.assign(monthCategory(p), raise({}), {
        goal_under_funded: 50_000,
        goal_overall_left: 50_000,
        goal_percentage_complete: 75,
      });
    });
    // November's figures: December's entry keeps the unsnoozed target's.
    expect(
      comparePublished(migrated(snoozed), snoozed, today).filter((d) => d.month === "2026-11"),
    ).toEqual([]);
  });

  it("reports figures for a target YNAB's month does not list", () => {
    const missing = read((p) => {
      const first = p.months?.[0];
      if (first !== undefined) first.categories = [];
    });
    expect(
      comparePublished(ours, missing, today)
        .filter((d) => d.subject.startsWith("target"))
        .map((d) => [d.subject, d.figure, d.ynab, d.ours]),
    ).toEqual([
      [`target ${id(23)}`, "monthsToBudget", "none", "1"],
      [`target ${id(23)}`, "overallFunded", "none", "150000"],
      [`target ${id(23)}`, "overallLeft", "none", "0"],
      [`target ${id(23)}`, "underfunded", "none", "0"],
      [`target ${id(23)}`, "percentageComplete", "none", "100"],
    ]);
  });

  it("leaves out an account YNAB deleted", () => {
    const deleted = read((p) => {
      p.accounts = [
        ...(p.accounts ?? []),
        { ...(p.accounts ?? [])[0], id: id(33), balance: 5_000, deleted: true },
      ] as NonNullable<PlanDetail["accounts"]>;
    });
    expect(comparePublished(ours, deleted, today)).toEqual([]);
  });

  it("reports a month's Age of Money when it differs", () => {
    const p = read(
      (r) => void ((r.months?.[0] as { age_of_money: number | null }).age_of_money = 12),
    );
    expect(comparePublished(ours, p, today)).toEqual([
      { month: "2026-11", subject: "Age of Money", figure: "ageOfMoney", ynab: "12", ours: "none" },
    ]);
  });

  it("adds a loan's unwritten estimates to its balance, and compares the cleared balance as it stands (R11, L-84)", () => {
    const p = read((r) => {
      r.accounts = (r.accounts ?? []).map((a) =>
        a.id === id(32) ? { ...a, balance: -900_000, cleared_balance: -910_000 } : a,
      );
    });
    expect(comparePublished(ours, p, today)).toEqual([
      {
        month: "2026-11",
        subject: `account ${id(32)}`,
        figure: "balance",
        ynab: "-900000",
        ours: "-910000",
      },
      {
        month: "2026-11",
        subject: `account ${id(32)}`,
        figure: "clearedBalance",
        ynab: "-910000",
        ours: "-900000",
      },
    ]);
  });

  it("counts a past month's unwritten estimate as cleared, this month's as uncleared (T043)", () => {
    // In December, November's estimate of 10 is past: YNAB shows -910 cleared and in all (the
    // active real plan's loan, 2026-12-20, its one past estimate in both).
    const p = read((r) => {
      r.accounts = (r.accounts ?? []).map((a) =>
        a.id === id(32) ? { ...a, balance: -910_000, cleared_balance: -910_000 } : a,
      );
    });
    const differences = comparePublished(ours, p, isoDate("2026-12-05"));
    expect(differences.filter((d) => d.subject === `account ${id(32)}`)).toEqual([]);
  });

  it("reports a cash account whose balance differs", () => {
    const p = read((r) => {
      r.accounts = (r.accounts ?? []).map((a) => (a.id === id(30) ? { ...a, balance: 1 } : a));
    });
    expect(comparePublished(ours, p, today).map((d) => [d.subject, d.figure])).toEqual([
      [`account ${id(30)}`, "balance"],
    ]);
  });

  it("reports a schedule's next date that the engine's dates from its anchor do not reach (FR-004)", () => {
    const p = read((r) => {
      r.scheduled_transactions = [{ ...schedule, date_next: "2026-12-01" }] as NonNullable<
        PlanDetail["scheduled_transactions"]
      >;
    });
    expect(comparePublished(migrated(p), p, today)).toEqual([
      {
        month: "2026-12",
        subject: `schedule ${id(60)}`,
        figure: "dateNext",
        ynab: "2026-12-01",
        ours: "2026-12-31",
      },
    ]);
  });

  it("names a schedule's field YNAB holds otherwise, and a schedule only one side holds", () => {
    const p = read((r) => {
      r.scheduled_transactions = [
        { ...schedule, memo: "rent" },
        { ...schedule, id: id(61) },
      ] as NonNullable<PlanDetail["scheduled_transactions"]>;
    });
    expect(comparePublished(ours, p, today)).toEqual([
      {
        month: "2026-11",
        subject: `schedule ${id(60)}`,
        figure: "memo",
        ynab: "rent",
        ours: "none",
      },
      {
        month: "2026-11",
        subject: `schedule ${id(61)}`,
        figure: "schedule",
        ynab: "present",
        ours: "missing",
      },
    ]);
  });

  it("reports a stored next date YNAB has moved on, though the engine's dates reach it", () => {
    const moved = read((p) => {
      p.scheduled_transactions = [{ ...schedule, date_next: "2026-12-31" }] as NonNullable<
        PlanDetail["scheduled_transactions"]
      >;
    });
    expect(comparePublished(ours, moved, today)).toEqual([
      {
        month: "2026-12",
        subject: `schedule ${id(60)}`,
        figure: "storedDateNext",
        ynab: "2026-12-31",
        ours: "2026-11-30",
      },
    ]);
  });

  it("reports a schedule and a part only we hold, and a part only YNAB holds", () => {
    const gone = read((p) => {
      p.scheduled_transactions = [];
    });
    expect(comparePublished(ours, gone, today)).toEqual([
      {
        month: "2026-11",
        subject: `schedule ${id(60)}`,
        figure: "schedule",
        ynab: "missing",
        ours: "present",
      },
    ]);
    const part = (n: number, amount: number) => ({
      id: id(n),
      scheduled_transaction_id: id(60),
      amount,
      memo: null,
      payee_id: null,
      category_id: id(23),
      transfer_account_id: null,
      deleted: false,
    });
    const split = read((p) => {
      p.scheduled_transactions = [{ ...schedule, category_id: null }] as NonNullable<
        PlanDetail["scheduled_transactions"]
      >;
      p.scheduled_subtransactions = [part(70, -30_000), part(71, -10_000)] as NonNullable<
        PlanDetail["scheduled_subtransactions"]
      >;
    });
    const stored = migrated(split);
    const swapped = {
      ...split,
      scheduled_subtransactions: [part(70, -30_000), part(72, -10_000)],
    } as PlanDetail;
    expect(comparePublished(stored, swapped, today)).toEqual([
      {
        month: "2026-11",
        subject: `schedule part ${id(72)}`,
        figure: "schedule part",
        ynab: "present",
        ours: "missing",
      },
      {
        month: "2026-11",
        subject: `schedule part ${id(71)}`,
        figure: "schedule part",
        ynab: "missing",
        ours: "present",
      },
    ]);
  });

  it("names a schedule part YNAB holds otherwise", () => {
    const split = read((r) => {
      r.scheduled_transactions = [{ ...schedule, category_id: null }] as NonNullable<
        PlanDetail["scheduled_transactions"]
      >;
      r.scheduled_subtransactions = [
        {
          id: id(70),
          scheduled_transaction_id: id(60),
          amount: -30_000,
          memo: null,
          payee_id: null,
          category_id: id(23),
          transfer_account_id: null,
          deleted: false,
        },
        {
          id: id(71),
          scheduled_transaction_id: id(60),
          amount: -10_000,
          memo: null,
          payee_id: null,
          category_id: id(23),
          transfer_account_id: null,
          deleted: false,
        },
      ] as NonNullable<PlanDetail["scheduled_subtransactions"]>;
    });
    const stored = migrated(split);
    const edited = {
      ...split,
      scheduled_subtransactions: (split.scheduled_subtransactions ?? []).map((x) =>
        x.id === id(71) ? { ...x, amount: -9_000 } : x,
      ),
    };
    expect(comparePublished(stored, edited, today)).toEqual([
      {
        month: "2026-11",
        subject: `schedule part ${id(71)}`,
        figure: "amount",
        ynab: "-9000",
        ours: "-10000",
      },
    ]);
  });
});

/**
 * One import compared with YNAB's (T016, SC-002): the same rows imported in the Lab plan and in
 * a plan migrated from it, paired by account and import id. Payees are compared by name, each
 * side creating its own; a match by the entered transaction the import folded into.
 */
describe("compareImports: an import against YNAB's (T016, SC-002)", () => {
  const account = id(31);
  const entered = new Set([id(51)]);
  const ours = (): PlanFacts => {
    const f = facts();
    return {
      ...f,
      payees: [
        ...f.payees,
        {
          id: id(900),
          planId: f.plan.id,
          name: "Kiosk",
          transferAccountId: null,
          hidden: false,
          kind: "standard",
          renameOnImport: true,
          categorization: "history",
          defaultCategoryId: null,
        },
      ],
      transactions: [
        ...f.transactions.map((t) =>
          t.id === id(51)
            ? {
                ...t,
                importId: "bank-1",
                importPayeeName: "Shop",
                importPayeeNameOriginal: "SHOP 1",
                matchedTransactionId: id(901),
              }
            : t,
        ),
        {
          id: id(902),
          planId: f.plan.id,
          accountId: account,
          date: isoDate("2026-11-06"),
          amount: money(-7_000),
          payeeId: id(900),
          categoryId: null,
          transferAccountId: null,
          transferTransactionId: null,
          memo: null,
          cleared: "cleared",
          approved: false,
          debtTransactionType: null,
          flagColor: null,
          importId: "YNAB:-7000:2026-11-06:1",
          importPayeeName: "Kiosk",
          importPayeeNameOriginal: "KIOSK",
          matchedTransactionId: null,
        },
      ],
    };
  };
  const ynab = (
    edit: (t: Record<string, unknown>) => Record<string, unknown> = (t) => t,
  ): PlanDetail => {
    const p = richPlan().p;
    return {
      ...p,
      payees: [
        ...(p.payees ?? []),
        { id: "ynab-payee", name: "Kiosk", transfer_account_id: null, deleted: false },
      ],
      transactions: [
        ...(p.transactions ?? []).map((t) =>
          t.id === id(51)
            ? {
                ...t,
                import_id: "bank-1",
                import_payee_name: "Shop",
                import_payee_name_original: "SHOP 1",
                matched_transaction_id: "ynab-hidden",
              }
            : t,
        ),
        edit(
          tx(903, 31, -7_000, {
            date: "2026-11-06",
            payee_id: "ynab-payee",
            approved: false,
            import_id: "YNAB:-7000:2026-11-06:1",
            import_payee_name: "Kiosk",
            import_payee_name_original: "KIOSK",
          }),
        ),
      ],
    } as PlanDetail;
  };

  it("finds no difference when every imported field and match is YNAB's", () => {
    expect(compareImports(ours(), ynab(), account, entered)).toEqual([]);
  });

  // The Lab plan of 2026-12-22 (L-126): the API lists an undone match beside its live import.
  it("reads a match YNAB undid as undone, its import standing alone (YR-77)", () => {
    const read = ynab();
    read.transactions = [
      ...(read.transactions ?? []),
      tx(66, 31, -5_000, { import_id: "YNAB:-7000:2026-11-06:1", matched_transaction_id: id(903) }),
    ] as NonNullable<PlanDetail["transactions"]>;
    expect(compareImports(ours(), read, account, entered)).toEqual([]);
  });

  it("names a differing field, and an import only one side holds", () => {
    const read = ynab((t) => ({ ...t, approved: true, import_id: "YNAB:-7000:2026-11-06:2" }));
    expect(compareImports(ours(), read, account, entered)).toEqual([
      {
        month: "2026-11",
        subject: `import ${account} YNAB:-7000:2026-11-06:2`,
        figure: "import",
        ynab: "present",
        ours: "missing",
      },
      {
        month: "2026-11",
        subject: `import ${account} YNAB:-7000:2026-11-06:1`,
        figure: "import",
        ynab: "missing",
        ours: "present",
      },
    ]);
    const approved = ynab((t) => ({ ...t, approved: true }));
    expect(compareImports(ours(), approved, account, entered)).toEqual([
      {
        month: "2026-11",
        subject: `import ${account} YNAB:-7000:2026-11-06:1`,
        figure: "approved",
        ynab: "true",
        ours: "false",
      },
    ]);
  });

  it("pairs an API match, whose live row shows no import id, by the entered transaction (L-122)", () => {
    const withoutId = (f: PlanFacts): PlanFacts => ({
      ...f,
      transactions: f.transactions.map((t) => (t.id === id(51) ? { ...t, importId: null } : t)),
    });
    const read = (name: string): PlanDetail => {
      const p = ynab();
      return {
        ...p,
        transactions: (p.transactions ?? []).map((t) =>
          t.id === id(51) ? { ...t, import_id: null, import_payee_name: name } : t,
        ),
      };
    };
    expect(compareImports(withoutId(ours()), read("Shop"), account, entered)).toEqual([]);
    expect(compareImports(withoutId(ours()), read("Other"), account, entered)).toEqual([
      {
        month: "2026-11",
        subject: `match ${account} ${id(51)}`,
        figure: "importPayeeName",
        ynab: "Other",
        ours: "Shop",
      },
    ]);
  });
});

describe("compareReports (T022, SC-003, L-121)", () => {
  // richPlan in November 2026: +2,000.00 from the shop to Ready to Assign on Checking; −80.00 of
  // food on the card; −50.00 from Checking to the card; −30.00 of food split on Checking.
  const today = isoDate("2026-11-20");
  const readings = (): ReportReading[] => [
    {
      report: "incomeVsExpense",
      preset: "thisMonth",
      csv: [
        '"Category","Nov 2026","Average","Total"',
        '"All Income Sources",2000.00,2000.00,2000.00',
        `"${names.shop}",2000.00,2000.00,2000.00`,
        '"Total Income",2000.00,2000.00,2000.00',
        '"Uncategorized Transactions",0.00,0.00,0.00',
        `"${names.group}",-110.00,-110.00,-110.00`,
        `"${names.food}",-110.00,-110.00,-110.00`,
        '"Total Expenses",-110.00,-110.00,-110.00',
        '"Net Income",1890.00,1890.00,1890.00',
      ].join("\r\n"),
    },
    {
      report: "spendingBreakdown",
      preset: "last3",
      csv: [
        '\uFEFF"Category Group","Category","Nov 2026","Average","Total"',
        `"${names.group}","${names.food}",-110.00,-110.00,-110.00`,
        // A row with nothing in it, which YNAB may list and ours leaves out: not a difference.
        '"Other","Idle",0.00,0.00,0.00',
      ].join("\n"),
    },
    {
      report: "spendingTrends",
      preset: "allDates",
      csv: [
        '"Category Group","Category","Nov 2026","Average","Total"',
        `"${names.group}","${names.food}",-110.00,-110.00,-110.00`,
      ].join("\n"),
    },
    {
      report: "netWorth",
      preset: "thisMonth",
      csv: [
        '"Account","Nov 2026"',
        '"Checking",1920.00',
        `"${names.card}",-30.00`,
        '"Home loan",',
        '"Net Worth",1890.00',
      ].join("\n"),
    },
  ];

  it("reports no difference when every report equals its reading (SC-003)", () => {
    expect(compareReports(facts(), readings(), today)).toEqual([]);
  });

  it("reports a differing cell by report, range, row and column, and a row one side lacks", () => {
    const changed = readings().map((r) =>
      r.report === "incomeVsExpense"
        ? { ...r, csv: r.csv.replace('"Net Income",1890.00', '"Net Income",1891.00') }
        : r.report === "netWorth"
          ? { ...r, csv: `${r.csv}\n"Savings",5.00` }
          : r,
    );
    expect(compareReports(facts(), changed, today)).toEqual([
      {
        month: "2026-11",
        subject: "Net Income",
        figure: "incomeVsExpense thisMonth",
        ynab: "1891.000",
        ours: "1890.000",
      },
      {
        month: "",
        subject: "Savings",
        figure: "netWorth thisMonth",
        ynab: "present",
        ours: "missing",
      },
    ]);
  });

  it("matches a cell YNAB shows at the plan's step, a tie either way (YR-80)", () => {
    // −0.005 more food on the card: food −110.005 and net income 1,889.995, each a tie at the cent,
    // which YNAB's display rounds either way (L-121: 1.075 shown 1.07, −1,683.505 shown −1,683.51).
    const base = facts();
    const offStep: PlanFacts = {
      ...base,
      transactions: [
        ...base.transactions,
        ...base.transactions
          .filter((t) => t.amount === -80_000)
          .map((t) => ({ ...t, id: id(99), amount: money(-5) })),
      ],
    };
    const shown = (food: string, net: string): ReportReading[] =>
      readings()
        .filter((r) => r.report === "incomeVsExpense")
        .map((r) => ({ ...r, csv: r.csv.replaceAll("-110.00", food).replaceAll("1890.00", net) }));
    expect(compareReports(offStep, shown("-110.00", "1890.00"), today)).toEqual([]);
    expect(compareReports(offStep, shown("-110.01", "1889.99"), today)).toEqual([]);
    expect(
      compareReports(offStep, shown("-110.02", "1890.00"), today).map((d) => [d.subject, d.month]),
    ).toEqual(
      [names.group, names.food, "Total Expenses"].flatMap((row) => [
        [row, "2026-11"],
        [row, "average"],
        [row, "total"],
      ]),
    );
  });
});

describe("the imports a migration carries (T048, US9, research R13)", () => {
  const importId = "YNAB:-80000:2026-11-05:1";
  const deletedImport = "YNAB:-5000:2026-11-02:1";
  /** The rich plan with its card spending imported and matched, and a deleted import. */
  const ynab = () => {
    const { p, movements } = richPlan();
    p.transactions = (p.transactions ?? []).map((t) =>
      t.id === id(51)
        ? {
            ...t,
            import_id: importId,
            import_payee_name: "SHOP 77",
            matched_transaction_id: id(60),
          }
        : t,
    );
    const history = [
      tx(60, 31, -80_000, {
        date: "2026-11-06",
        cleared: "uncleared",
        approved: false,
        import_id: importId,
        import_payee_name: "SHOP 77",
        matched_transaction_id: id(51),
        deleted: true,
      }),
      tx(61, 30, -5_000, { import_id: deletedImport, deleted: true }),
    ] as unknown as TransactionDetail[];
    return { p, movements, history };
  };
  const migrated = (withHistory = true) => {
    const { p, movements, history } = ynab();
    return applySteps(
      planToSteps(
        {
          plan: p,
          serverKnowledge: 7,
          moneyMovements: movements,
          moneyMovementGroups: [],
          transactionHistory: withHistory ? history : [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
  };

  it("compares every import field, the match included (US9-AS1)", () => {
    const { p } = ynab();
    expect(compareFacts(migrated(), p)).toEqual([]);
    const renamed = {
      ...p,
      transactions: (p.transactions ?? []).map((t) =>
        t.id === id(51) ? { ...t, import_payee_name: "SHOP 78" } : t,
      ),
    } as PlanDetail;
    expect(compareFacts(migrated(), renamed)).toEqual([
      {
        month: "2026-11",
        subject: `transaction ${id(51)}`,
        figure: "importPayeeName",
        ynab: "SHOP 78",
        ours: "SHOP 77",
      },
    ]);
  });

  it("compares each match's partner, and counts the ones YNAB did not return (R13)", () => {
    const { p, history } = ynab();
    expect(comparePartners(migrated(), p, history)).toEqual({ differences: [], unread: 0 });
    const moved = history.map((h) => (h.id === id(60) ? { ...h, date: "2026-11-07" } : h));
    expect(comparePartners(migrated(), p, moved).differences).toEqual([
      {
        month: "2026-11",
        subject: `partner ${id(60)}`,
        figure: "date",
        ynab: "2026-11-07",
        ours: "2026-11-06",
      },
    ]);
    expect(comparePartners(migrated(false), p, history).differences).toEqual([
      {
        month: "2026-11",
        subject: `partner ${id(60)}`,
        figure: "partner",
        ynab: "present",
        ours: "missing",
      },
    ]);
    expect(comparePartners(migrated(false), p, [])).toEqual({ differences: [], unread: 1 });
    // A payee the plan does not hold is carried as none (YR-86, kept ours): no difference.
    const unlisted = history.map((h) => (h.id === id(60) ? { ...h, payee_id: id(199) } : h));
    const { movements } = ynab();
    const carried = applySteps(
      planToSteps(
        {
          plan: p,
          serverKnowledge: 7,
          moneyMovements: movements,
          moneyMovementGroups: [],
          transactionHistory: unlisted,
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
    expect(comparePartners(carried, p, unlisted).differences).toEqual([]);
    // A row that names another transaction is not this match's partner.
    const elsewhere = history.map((h) =>
      h.id === id(60) ? { ...h, matched_transaction_id: id(99) } : h,
    );
    expect(comparePartners(migrated(), p, elsewhere)).toEqual({
      differences: [
        {
          month: "2026-11",
          subject: `partner ${id(60)}`,
          figure: "partner",
          ynab: "missing",
          ours: "present",
        },
      ],
      unread: 1,
    });
  });

  it("finds YNAB's Credit Card Interest category among ours (L-110)", () => {
    const { p } = ynab();
    const listed = {
      ...p,
      categories: [
        ...(p.categories ?? []),
        category(24, id(10), "Credit Card Interest", { internal: true }),
      ],
    } as PlanDetail;
    expect(compareFacts(migrated(), listed)).toEqual([
      {
        month: "",
        subject: "Credit Card Interest",
        figure: "category",
        ynab: "present",
        ours: "missing",
      },
    ]);
  });

  it("compares the Credit Card Interest category's name and hidden state (review of US9)", () => {
    const { p, movements } = ynab();
    const listed = {
      ...p,
      categories: [
        ...(p.categories ?? []),
        category(24, id(10), "Credit Card Interest", { internal: true }),
      ],
    } as PlanDetail;
    const ours = applySteps(
      planToSteps(
        {
          plan: listed,
          serverKnowledge: 7,
          moneyMovements: movements,
          moneyMovementGroups: [],
          transactionHistory: [],
        },
        { ownerId: id(1), timeZone: "America/Bogota", now: "2026-11-20T15:00:00.000Z" },
      ),
      `migration:ynab:${id(1)}`,
      "2026-11-20",
    );
    const hidden = {
      ...listed,
      categories: (listed.categories ?? []).map((c) =>
        c.id === id(24) ? { ...c, name: "Interest", hidden: true } : c,
      ),
    } as PlanDetail;
    expect(compareFacts(ours, hidden)).toEqual([
      {
        month: "",
        subject: "Interest",
        figure: "name",
        ynab: "Interest",
        ours: "Credit Card Interest",
      },
      { month: "", subject: "Interest", figure: "hidden", ynab: "true", ours: "false" },
    ]);
  });

  it("re-sends every import id YNAB holds and creates nothing (US9-AS2, SC-001)", () => {
    const { p, history } = ynab();
    let n = 700;
    const newId = () => id(++n);
    const state = (migratedState: PlanState) => ({ ...migratedState, actor: "person-1" });
    expect(resendImports(state(migrated()), p, history, newId)).toEqual({
      sent: 2,
      differences: [],
    });
    // An account the plan does not hold is one YNAB deleted, which its whole read leaves out
    // and the migration does not carry: nothing of it is re-sent (re-check of US9).
    const stray = [tx(62, 99, -1_000, { import_id: "YNAB:-1000:2026-11-03:1", deleted: true })];
    expect(
      resendImports(state(migrated()), p, stray as unknown as TransactionDetail[], newId),
    ).toEqual({ sent: 1, differences: [] });
    // A deleted import the migration did not block would import again.
    expect(resendImports(state(migrated(false)), p, history, newId)).toEqual({
      sent: 2,
      differences: [
        {
          month: "2026-11",
          subject: `import ${id(30)} ${deletedImport}`,
          figure: "resent",
          ynab: "duplicate",
          ours: "created",
        },
      ],
    });
  });
});
