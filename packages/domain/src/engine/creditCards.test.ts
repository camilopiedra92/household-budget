import { describe, expect, it } from "vitest";
import type { PlanFacts } from "../ontology/objects.ts";
import { isoDate, yearMonth } from "../time/time.ts";
import { cardInterestCharges } from "./creditCards.ts";
import { planFacts, type FactsBuilder } from "./facts-builder.ts";
import { monthFigures } from "./monthFigures.ts";

/**
 * Credit cards and lines of credit (FR-006, FR-011, FR-013; research R8 H2/H3, H4;
 * docs/ynab-reference.md YR-35). Each case is a lab scenario run in YNAB on 2026-12-12: the
 * plan holds 1,000 of income from November, the cards start at 0, and every amount is dated
 * 2026-12-12 unless the scenario names a day.
 */
const today = isoDate("2026-12-12");
const income = 1_000_000;

function plan(): FactsBuilder {
  return planFacts("2026-11")
    .account("checking", "checking")
    .account("A", "creditCard")
    .account("B", "creditCard")
    .account("L", "lineOfCredit")
    .account("tracking", "otherAsset")
    .categoryNamed("P")
    .categoryNamed("Q")
    .categoryNamed("R")
    .categoryNamed("S")
    .categoryNamed("T")
    .categoryNamed("X")
    .transaction("checking", "2026-11-01", income, "rta");
}

/** Both sides of a transfer. */
function transfer(b: FactsBuilder, from: string, to: string, amount: number, date = "2026-12-12") {
  return b
    .transaction(from, date, -amount, null, { transferAccountId: to })
    .transaction(to, date, amount, null, { transferAccountId: from });
}

function read(b: FactsBuilder) {
  const figures = monthFigures(b.build(), today);
  const month = (m: string) => {
    const found = figures.months.find((r) => r.month === m);
    if (found === undefined) throw new Error(`no month ${m}`);
    return found;
  };
  const dec = month("2026-12");
  const cell = (id: string) => {
    const c = dec.categories.get(id);
    if (c === undefined) throw new Error(`no category ${id}`);
    return c;
  };
  return {
    available: (id: string) => cell(id).available,
    cash: (id: string) => cell(id).cashOverspending,
    credit: (id: string) => cell(id).creditOverspending,
    paymentActivity: (card: string) => cell(`pay-${card}`).activity,
    paymentAvailable: (card: string) => cell(`pay-${card}`).available,
    paymentAvailableNext: (card: string) =>
      month("2027-01").categories.get(`pay-${card}`)?.available,
    readyToAssignDelta: dec.readyToAssign - income,
    nextReadyToAssignDelta: month("2027-01").readyToAssign - income,
  };
}

describe("funding and the payment category (US1-AS1, US1-AS2, FR-011)", () => {
  it("moves 80 funded spending into the payment category (US1-AS1)", () => {
    const r = read(
      plan().assign("X", "2026-12", 100_000).transaction("A", "2026-12-12", -80_000, "X"),
    );
    expect(r.paymentActivity("A")).toBe(80_000);
    expect(r.available("X")).toBe(20_000);
  });

  it("moves 20 and leaves 60 as credit overspending that does not lower Ready to Assign (US1-AS2)", () => {
    const r = read(
      plan().assign("X", "2026-12", 20_000).transaction("A", "2026-12-12", -80_000, "X"),
    );
    expect(r.paymentActivity("A")).toBe(20_000);
    expect([r.available("X"), r.cash("X"), r.credit("X")]).toEqual([-60_000, 0, 60_000]);
    expect(r.nextReadyToAssignDelta).toBe(-20_000);
  });

  it("treats a line of credit as a credit card (FR-006)", () => {
    const r = read(
      plan().assign("X", "2026-12", 20_000).transaction("L", "2026-12-12", -80_000, "X"),
    );
    expect(r.paymentActivity("L")).toBe(20_000);
    expect(r.credit("X")).toBe(60_000);
  });

  it("splits 50 cash and 20 credit overspending in one category (US1-AS13)", () => {
    const r = read(
      plan()
        .transaction("checking", "2026-12-12", -50_000, "X")
        .transaction("A", "2026-12-12", -20_000, "X"),
    );
    expect([r.available("X"), r.cash("X"), r.credit("X")]).toEqual([-70_000, 50_000, 20_000]);
    expect(r.nextReadyToAssignDelta).toBe(-50_000);
  });

  it("funds nothing in a category that is already overspent (EC:already overspent)", () => {
    const r = read(
      plan()
        .transaction("checking", "2026-12-12", -10_000, "X")
        .transaction("A", "2026-12-12", -30_000, "X"),
    );
    expect(r.paymentActivity("A")).toBe(0);
    expect(r.credit("X")).toBe(30_000);
  });

  it("lets a refund on a card at 0 fund the other card's purchase, as cash does (L-6)", () => {
    const r = read(
      plan()
        .assign("X", "2026-12", 50_000)
        .transaction("A", "2026-12-12", -80_000, "X")
        .transaction("B", "2026-12-12", 20_000, "X"),
    );
    expect([r.paymentActivity("A"), r.paymentActivity("B"), r.available("X")]).toEqual([
      70_000, 0, -10_000,
    ]);
  });
});

describe("one category short of money for purchases on two cards (YR-4, Lab L-154 to L-173)", () => {
  type Entry = readonly [account: string, day: number, amount: number, category?: string];
  const cases: {
    readonly lab: string;
    readonly assigned: Readonly<Record<string, number>>;
    readonly entries: readonly Entry[];
    /** Card A's and B's payment activity, then next month's Ready to Assign. */
    readonly expected: readonly [a: number, b: number, next: number];
  }[] = [
    {
      lab: "a small last purchase alone goes unfunded (synthetic, as the active real plan showed)",
      assigned: { P: 790_000 },
      entries: [
        ["B", 1, -500_000],
        ["A", 7, -280_000],
        ["B", 11, -15_000],
      ],
      expected: [280_000, 510_000, -790_000],
    },
    {
      lab: "L-154: by date, though the larger is later",
      assigned: { P: 100_000 },
      entries: [
        ["A", 1, -60_000],
        ["B", 5, -80_000],
      ],
      expected: [60_000, 40_000, -100_000],
    },
    {
      lab: "L-155: by date, though entered in the other order",
      assigned: { P: 100_000 },
      entries: [
        ["B", 5, -80_000],
        ["A", 1, -60_000],
      ],
      expected: [60_000, 40_000, -100_000],
    },
    {
      lab: "L-156, L-157: on one date, the largest first",
      assigned: { P: 100_000 },
      entries: [
        ["A", 5, -60_000],
        ["B", 5, -80_000],
      ],
      expected: [20_000, 80_000, -100_000],
    },
    {
      lab: "L-158: by date, not by card",
      assigned: { P: 90_000 },
      entries: [
        ["A", 1, -50_000],
        ["B", 3, -50_000],
        ["A", 5, -50_000],
      ],
      expected: [50_000, 40_000, -90_000],
    },
    {
      lab: "L-161: a refund cancels its own card's earlier purchase",
      assigned: { P: 50_000 },
      entries: [
        ["A", 1, -80_000],
        ["B", 5, -80_000],
        ["B", 9, 30_000],
      ],
      expected: [50_000, 0, -50_000],
    },
    {
      lab: "L-162: cash spending is funded before any card's, whatever its date",
      assigned: { P: 100_000 },
      entries: [
        ["A", 1, -80_000],
        ["checking", 3, -60_000],
        ["B", 5, -40_000],
      ],
      expected: [40_000, 0, -100_000],
    },
    {
      lab: "L-164: a refund before any purchase of its card funds the next purchase",
      assigned: { P: 50_000, Q: 100_000 },
      entries: [
        ["B", 1, -100_000, "Q"],
        ["B", 2, 30_000],
        ["A", 3, -80_000],
        ["B", 5, -80_000],
      ],
      expected: [80_000, 70_000, -150_000],
    },
    {
      lab: "L-165: a refund to cash funds the earliest purchase",
      assigned: { P: 50_000 },
      entries: [
        ["A", 1, -80_000],
        ["B", 5, -80_000],
        ["checking", 9, 30_000],
      ],
      expected: [80_000, 0, -50_000],
    },
    {
      lab: "L-166: a refund cancels the earliest of its card's purchases",
      assigned: { P: 50_000 },
      entries: [
        ["B", 1, -40_000],
        ["A", 3, -40_000],
        ["B", 5, -40_000],
        ["B", 9, 30_000],
      ],
      expected: [40_000, 10_000, -50_000],
    },
    {
      lab: "L-167: as L-166, refunded before the other card's purchase",
      assigned: { P: 50_000 },
      entries: [
        ["B", 1, -40_000],
        ["B", 2, 30_000],
        ["A", 3, -40_000],
        ["B", 5, -40_000],
      ],
      expected: [40_000, 10_000, -50_000],
    },
    {
      lab: "L-169: a refund funds its card's earliest purchase, not the largest",
      assigned: { P: 60_000 },
      entries: [
        ["B", 1, -20_000],
        ["A", 2, -50_000],
        ["B", 3, -60_000],
        ["B", 9, 20_000],
      ],
      expected: [50_000, 10_000, -60_000],
    },
    {
      lab: "L-170: as L-161, the refund on its purchase's date",
      assigned: { P: 50_000 },
      entries: [
        ["A", 3, -80_000],
        ["B", 5, -80_000],
        ["B", 5, 30_000],
      ],
      expected: [50_000, 0, -50_000],
    },
    {
      lab: "L-171: what a refund leaves funds the next purchase",
      assigned: { P: 50_000, Q: 100_000 },
      entries: [
        ["B", 1, -100_000, "Q"],
        ["B", 1, -20_000],
        ["B", 2, 30_000],
        ["A", 3, -80_000],
        ["B", 5, -80_000],
      ],
      expected: [60_000, 90_000, -150_000],
    },
    {
      lab: "L-172: a refund funds its card's purchase though cash took all the money",
      assigned: {},
      entries: [
        ["checking", 1, -50_000],
        ["A", 2, -40_000],
        ["B", 3, -40_000],
        ["B", 9, 30_000],
      ],
      expected: [0, 0, -50_000],
    },
    {
      lab: "L-173: a refund in another category funds nothing here",
      assigned: { P: 50_000 },
      entries: [
        ["A", 1, -80_000],
        ["B", 5, -80_000],
        ["B", 9, 30_000, "Q"],
      ],
      expected: [50_000, -30_000, -80_000],
    },
  ];
  it.each(cases)("$lab", ({ assigned, entries, expected }) => {
    let b = plan();
    for (const [id, amount] of Object.entries(assigned)) b = b.assign(id, "2026-12", amount);
    for (const [account, day, amount, category = "P"] of entries)
      b = b.transaction(account, `2026-12-${String(day).padStart(2, "0")}`, amount, category);
    const r = read(b);
    expect([r.paymentActivity("A"), r.paymentActivity("B"), r.nextReadyToAssignDelta]).toEqual(
      expected,
    );
  });

  it.each([
    ["1", "2", [50_000, 10_000]],
    ["2", "1", [10_000, 50_000]],
  ])("funds the lower id first of equal purchases on a date (L-160, L-168)", (a, b, expected) => {
    const r = read(
      plan()
        .assign("P", "2026-12", 60_000)
        .transaction("A", "2026-12-05", -50_000, "P", { id: a })
        .transaction("B", "2026-12-05", -50_000, "P", { id: b }),
    );
    expect([r.paymentActivity("A"), r.paymentActivity("B")]).toEqual(expected);
  });

  it("leaves the later purchase short when one card spent its credit first (L-163)", () => {
    const r = read(
      transfer(plan().assign("P", "2026-12", 40_000), "checking", "A", 50_000, "2026-12-01")
        .transaction("A", "2026-12-03", -60_000, "P")
        .transaction("A", "2026-12-05", -40_000, "P"),
    );
    expect([r.paymentActivity("A"), r.cash("P"), r.credit("P")]).toEqual([-50_000, 10_000, 50_000]);
    expect(r.nextReadyToAssignDelta).toBe(-50_000);
  });
});

describe("refunds and a card in credit (YR-35, Lab L-1 to L-29)", () => {
  const cases: {
    lab: string;
    build: (b: FactsBuilder) => FactsBuilder;
    expected: Partial<Record<string, number>>;
  }[] = [
    {
      lab: "L-1 (US1-AS15): a refund on a card at 0 covers cash overspending",
      build: (b) =>
        b
          .transaction("checking", "2026-12-12", -50_000, "X")
          .transaction("A", "2026-12-12", 20_000, "X"),
      expected: { X: -30_000, "cash X": 30_000, "pay A": 0, next: -30_000 },
    },
    {
      lab: "L-4: a refund pays down the debt its spending made",
      build: (b) =>
        b
          .assign("Q", "2026-12", 50_000)
          .transaction("B", "2026-12-12", -30_000, "Q")
          .transaction("B", "2026-12-12", 40_000, "Q"),
      expected: { "pay B": 0, Q: 60_000 },
    },
    {
      lab: "L-5: uncategorised card spending is credit overspending",
      build: (b) => b.transaction("A", "2026-12-12", -30_000, null),
      expected: { uncategorized: -30_000, "credit uncategorized": 30_000, "pay A": 0, next: 0 },
    },
    {
      lab: "L-12 (US1-AS16): the refund pays the same day's uncategorised debt",
      build: (b) =>
        b
          .transaction("checking", "2026-12-12", -50_000, "X")
          .transaction("A", "2026-12-12", 20_000, "X")
          .transaction("A", "2026-12-12", -30_000, null),
      // Rerun 2026-12-12 (session 7), inspector: Uncategorized all credit; "cash 20" had been
      // inferred from the totals.
      expected: {
        "pay A": -20_000,
        X: -30_000,
        "cash uncategorized": 0,
        "credit uncategorized": 30_000,
        next: -50_000,
      },
    },
    {
      lab: "L-13: unfunded spending against the same day's refund",
      build: (b) =>
        b.transaction("A", "2026-12-12", 50_000, "P").transaction("A", "2026-12-12", -30_000, "S"),
      expected: { S: -30_000, P: 50_000, "pay A": -30_000, next: -30_000 },
    },
    {
      lab: "L-14: a refund larger than the debt",
      build: (b) =>
        b
          .assign("Q", "2026-12", 40_000)
          .transaction("B", "2026-12-12", -40_000, "Q")
          .transaction("B", "2026-12-12", 60_000, "R"),
      expected: { Q: 0, R: 60_000, "payAvailable B": 0, next: -40_000 },
    },
    {
      lab: "L-15 and L-23: spending beyond the same day's refund",
      build: (b) =>
        b.transaction("A", "2026-12-12", -80_000, "S").transaction("A", "2026-12-12", 50_000, "P"),
      expected: { S: -80_000, "pay A": -50_000, next: -50_000 },
    },
    {
      lab: "L-16: funded spending from a card in credit",
      build: (b) =>
        b
          .assign("S", "2026-12", 30_000)
          .transaction("A", "2026-12-12", 50_000, "P")
          .transaction("A", "2026-12-12", -30_000, "S"),
      expected: { S: 0, "pay A": 0, next: -30_000 },
    },
    {
      lab: "L-24 (US1-AS17): on one date the funded outflow takes the card's credit first",
      build: (b) =>
        b
          .assign("T", "2026-12", 40_000)
          .transaction("A", "2026-12-12", 50_000, "P")
          .transaction("A", "2026-12-12", -30_000, "S")
          .transaction("A", "2026-12-12", -40_000, "T"),
      // S's split read in the inspector on the rerun (session 7): all credit. "Cash 10" had been
      // inferred from next month's −50, which a red payment category deducted whole also gives.
      expected: {
        S: -30_000,
        T: 0,
        "pay A": -10_000,
        "cash S": 0,
        "credit S": 30_000,
        next: -50_000,
      },
    },
    {
      lab: "L-26: funded first, not larger first",
      build: (b) =>
        b
          .assign("T", "2026-12", 20_000)
          .transaction("A", "2026-12-12", 50_000, "P")
          .transaction("A", "2026-12-12", -40_000, "S")
          .transaction("A", "2026-12-12", -20_000, "T"),
      expected: { S: -40_000, T: 0, "pay A": -30_000, next: -50_000 },
    },
    {
      lab: "L-27 (US1-AS18): each date uses the card's balance on that date",
      build: (b) =>
        b
          .assign("T", "2026-12", 40_000)
          .transaction("A", "2026-12-01", 50_000, "P")
          .transaction("A", "2026-12-05", -30_000, "S")
          .transaction("A", "2026-12-10", -40_000, "T"),
      expected: { S: -30_000, T: 0, "pay A": 20_000, next: -70_000 },
    },
    {
      lab: "L-28: a refund on an earlier date pays no later debt",
      build: (b) =>
        b.transaction("A", "2026-12-01", 50_000, "P").transaction("A", "2026-12-05", -30_000, "S"),
      expected: { S: -30_000, "pay A": 0, next: -30_000 },
    },
    {
      lab: "L-29: funded spending within the card's credit",
      build: (b) =>
        b
          .assign("T", "2026-12", 40_000)
          .transaction("A", "2026-12-01", 50_000, "P")
          .transaction("A", "2026-12-10", -40_000, "T"),
      expected: { T: 0, "pay A": 0, next: -40_000 },
    },
  ];

  for (const c of cases) {
    it(c.lab, () => {
      const r = read(c.build(plan()));
      const actual: Record<string, number> = {};
      for (const label of Object.keys(c.expected)) {
        const [kind, id] = label.includes(" ") ? label.split(" ") : ["available", label];
        if (id === undefined) throw new Error(label);
        actual[label] =
          label === "next"
            ? r.nextReadyToAssignDelta
            : kind === "pay"
              ? r.paymentActivity(id)
              : kind === "payAvailable"
                ? r.paymentAvailable(id)
                : kind === "cash"
                  ? r.cash(id)
                  : kind === "credit"
                    ? r.credit(id)
                    : r.available(id);
      }
      expect(actual).toEqual(c.expected);
    });
  }

  it("L-17: a refund this month pays down debt funded last month", () => {
    const r = read(
      plan()
        .assign("Q", "2026-11", 40_000)
        .transaction("B", "2026-11-15", -40_000, "Q")
        .transaction("B", "2026-12-12", 40_000, "Q"),
    );
    expect([r.paymentAvailable("B"), r.paymentActivity("B"), r.available("Q")]).toEqual([
      0, -40_000, 40_000,
    ]);
    expect(r.nextReadyToAssignDelta).toBe(-40_000);
  });
});

describe("payments, transfers and starting debt (H4, YR-5, C-7, C-8)", () => {
  it("a payment lowers the payment category, past zero when it exceeds it (US1-AS9, L-2)", () => {
    const r = read(
      transfer(
        plan().assign("X", "2026-12", 100_000).transaction("A", "2026-12-12", -100_000, "X"),
        "checking",
        "A",
        150_000,
      ),
    );
    expect(r.paymentAvailable("A")).toBe(-50_000);
    expect(r.available("X")).toBe(0);
    // EC:payment beyond available: the 50 beyond the debt reaches Ready to Assign this month,
    // and next month the payment category starts at 0 with its -50 deducted (C-2, L-38).
    expect(r.readyToAssignDelta).toBe(-50_000);
    expect(r.paymentAvailableNext("A")).toBe(0);
    expect(r.nextReadyToAssignDelta).toBe(-100_000);
  });

  it("a payment into a card that owes nothing reaches Ready to Assign until next month (C-2, L-45)", () => {
    const r = read(transfer(plan(), "checking", "A", 50_000, "2026-12-05"));
    expect([r.paymentAvailable("A"), r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([
      -50_000, 50_000, 0,
    ]);
  });

  it("paying unfunded debt leaves a red payment category, deducted next month (C-2, L-39)", () => {
    const r = read(
      transfer(
        plan().transaction("A", "2026-12-01", -50_000, "X"),
        "checking",
        "A",
        50_000,
        "2026-12-05",
      ),
    );
    expect([r.available("X"), r.paymentAvailable("A"), r.cash("pay-A")]).toEqual([
      -50_000, -50_000, 50_000,
    ]);
    expect(r.readyToAssignDelta).toBe(0);
    expect(r.nextReadyToAssignDelta).toBe(-50_000);
  });

  // A payment category made red by a payment from cash and a refund together: YNAB deducted
  // all of it next month, the refund's part included (L-73, observed 2026-12-12).
  it("a payment category red from a payment and a refund is deducted whole next month (C-2, L-73)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", -50_000, "X")
          .assign("S", "2026-12", 15_000)
          .transaction("A", "2026-12-02", -15_000, "S"),
        "checking",
        "A",
        30_000,
        "2026-12-05",
      ).transaction("A", "2026-12-06", 20_000, "R"),
    );
    expect([r.available("X"), r.available("R"), r.available("S")]).toEqual([-50_000, 20_000, 0]);
    expect(r.paymentAvailable("A")).toBe(-35_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-15_000, -50_000]);
  });

  // A refund pays the debt its date began with before the date's own: that part counts like a
  // payment from cash, and the date's new spending stays credit (L-74, L-75, observed
  // 2026-12-12, the split read in the web app's inspector).
  it("a refund paying earlier debt reddens the payment category, deducted next month (C-2, L-74)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", -50_000, "X")
        .transaction("A", "2026-12-06", 20_000, "R"),
    );
    expect([r.available("X"), r.credit("X"), r.available("R")]).toEqual([-50_000, 50_000, 20_000]);
    expect(r.paymentAvailable("A")).toBe(-20_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  it("a refund pays the debt its date began with before the date's own new debt (C-2, L-75)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", -50_000, "X")
        .transaction("A", "2026-12-06", -30_000, "S")
        .transaction("A", "2026-12-06", 20_000, "R"),
    );
    expect([r.credit("X"), r.cash("S"), r.credit("S"), r.available("R")]).toEqual([
      50_000, 0, 30_000, 20_000,
    ]);
    expect(r.paymentAvailable("A")).toBe(-20_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  // Credit a same-date refund gives is not cash: the date's spending stays credit, and the
  // refund's payment of it reddens the payment category, deducted whole (L-76, observed
  // 2026-12-12, the splits read in the web app's inspector).
  it("spending a same-date refund's credit stays credit; the red payment category is deducted whole (C-2, L-76)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", -20_000, "X")
          .assign("T", "2026-12", 15_000)
          .transaction("A", "2026-12-02", -15_000, "T"),
        "checking",
        "A",
        35_000,
        "2026-12-03",
      )
        .transaction("A", "2026-12-06", 50_000, "P")
        .transaction("A", "2026-12-06", -30_000, "S"),
    );
    expect([r.credit("X"), r.available("P"), r.cash("S"), r.credit("S")]).toEqual([
      20_000, 50_000, 0, 30_000,
    ]);
    expect(r.paymentAvailable("A")).toBe(-50_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-15_000, -65_000]);
  });

  it("a payment category red from a negative assignment is deducted whole next month (C-2, L-77)", () => {
    const r = read(plan().assign("pay-A", "2026-12", -50_000));
    expect(r.paymentAvailable("A")).toBe(-50_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([50_000, 0]);
  });

  it("a card that begins the date in credit: that credit is cash, the date's new debt credit (C-2, L-78)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", 20_000, "R")
        .transaction("A", "2026-12-06", -30_000, "S")
        .transaction("A", "2026-12-06", 50_000, "Q"),
    );
    expect([r.available("S"), r.cash("S"), r.credit("S")]).toEqual([-30_000, 20_000, 10_000]);
    expect(r.paymentAvailable("A")).toBe(-10_000);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -30_000]);
  });

  // A payment into a card with no debt puts it in credit: YNAB added the payment to Ready to
  // Assign this month and deducted it next, as a negative assignment (L-79, observed
  // 2026-12-12, lab session 7; the payment as a split part on checking, L-9's split half).
  it("a payment into a card with no debt: Ready to Assign this month gains it (C-2, L-79)", () => {
    const r = read(
      plan()
        .transaction("checking", "2026-12-12", -40_000, null, { id: "split" })
        .split("split", [
          { amount: -25_000, category: "T" },
          { amount: -15_000, category: null, transferAccountId: "A" },
        ])
        .transaction("A", "2026-12-12", 15_000, null, { transferAccountId: "checking" }),
    );
    expect([r.available("T"), r.paymentAvailable("A")]).toEqual([-25_000, -15_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([15_000, -25_000]);
  });

  // A transfer part of a split on a card counts as the whole transfer it would be (L-50, L-51,
  // observed 2026-12-12). The engine ignored such parts before.
  it("counts a cash advance made as a split part like the whole transfer (YR-10, L-50)", () => {
    const r = read(
      plan()
        .assign("X", "2026-12", 30_000)
        .transaction("A", "2026-12-05", -50_000, null, { id: "advance" })
        .split("advance", [
          { amount: -30_000, category: "X" },
          { amount: -20_000, category: null, transferAccountId: "checking" },
        ])
        .transaction("checking", "2026-12-05", 20_000, null, { transferAccountId: "A" }),
    );
    expect([r.available("X"), r.paymentAvailable("A")]).toEqual([0, 30_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-10_000, -10_000]);
  });

  it("counts a payment into a card made as split parts like the whole transfer (YR-10, L-51)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", -50_000, "X")
        .transaction("A", "2026-12-05", 50_000, null, { id: "payment" })
        .split("payment", [
          { amount: 30_000, category: null, transferAccountId: "checking" },
          { amount: 20_000, category: null, transferAccountId: "checking" },
        ])
        .transaction("checking", "2026-12-05", -30_000, null, { transferAccountId: "A" })
        .transaction("checking", "2026-12-05", -20_000, null, { transferAccountId: "A" }),
    );
    expect([r.available("X"), r.paymentAvailable("A")]).toEqual([-50_000, -50_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -50_000]);
  });

  it("counts a date's spending before its payment: the payment adds nothing to Ready to Assign (YR-35, L-52)", () => {
    const r = read(
      transfer(
        plan().assign("X", "2026-12", 100_000).transaction("A", "2026-12-05", -100_000, "X"),
        "checking",
        "A",
        100_000,
        "2026-12-05",
      ),
    );
    expect(r.paymentAvailable("A")).toBe(0);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-100_000, -100_000]);
  });

  // The card's credit at the start of a date is spent by that date's largest outflows first,
  // whatever their order of entry: the rest of the unfunded spending is credit (YR-35, L-57
  // to L-59, read in the web app's category inspector, 2026-12-12).
  it("gives a card's credit to the date's largest unfunded outflows first (YR-35, L-57 to L-59)", () => {
    const day = (outflows: [string, number][]) => {
      let b = transfer(plan(), "checking", "A", 50_000, "2026-12-01");
      for (const [category, amount] of outflows)
        b = b.transaction("A", "2026-12-05", -amount, category);
      return read(b);
    };
    const kinds = (r: ReturnType<typeof read>, ids: string[]) =>
      ids.map((id) => [r.cash(id), r.credit(id)]);
    const l57 = day([
      ["P", 60_000],
      ["Q", 30_000],
    ]);
    expect(kinds(l57, ["P", "Q"])).toEqual([
      [50_000, 10_000],
      [0, 30_000],
    ]);
    const l58 = day([
      ["P", 30_000],
      ["Q", 60_000],
    ]);
    expect(kinds(l58, ["P", "Q"])).toEqual([
      [0, 30_000],
      [50_000, 10_000],
    ]);
    const l59 = day([
      ["P", 10_000],
      ["Q", 45_000],
      ["R", 20_000],
    ]);
    expect(kinds(l59, ["P", "Q", "R"])).toEqual([
      [0, 10_000],
      [45_000, 0],
      [5_000, 15_000],
    ]);
    expect([
      l57.nextReadyToAssignDelta,
      l58.nextReadyToAssignDelta,
      l59.nextReadyToAssignDelta,
    ]).toEqual([-50_000, -50_000, -50_000]);
  });

  // Of equal outflows, the one entered first takes the cash (L-68 P first, L-69 Q first; read in
  // the web app's inspector, 2026-12-12). Ids stand in for entry order: the rows are given in the
  // other order, so the id decides, not where a row sits.
  it("gives equal outflows' cash to the first entered, by id (YR-35, L-68, L-69)", () => {
    const tie = (first: string, second: string) =>
      read(
        transfer(plan(), "checking", "A", 50_000, "2026-12-01")
          .transaction("A", "2026-12-05", -40_000, second, { id: "tie-2" })
          .transaction("A", "2026-12-05", -40_000, first, { id: "tie-1" }),
      );
    const l68 = tie("P", "Q");
    expect([l68.cash("P"), l68.credit("P"), l68.cash("Q"), l68.credit("Q")]).toEqual([
      40_000, 0, 10_000, 30_000,
    ]);
    const l69 = tie("Q", "P");
    expect([l69.cash("Q"), l69.credit("Q"), l69.cash("P"), l69.credit("P")]).toEqual([
      40_000, 0, 10_000, 30_000,
    ]);
    expect([l68.nextReadyToAssignDelta, l69.nextReadyToAssignDelta]).toEqual([-50_000, -50_000]);
  });

  // Equal parts of one split: the part id decides (ours, unobserved; a split is one entry).
  it("gives equal split parts' cash by part id, not by where a part sits (YR-35, ours)", () => {
    const r = read(
      transfer(plan(), "checking", "A", 50_000, "2026-12-01")
        .transaction("A", "2026-12-05", -80_000, null, { id: "s" })
        .split("s", [
          { amount: -40_000, category: "Q", id: "s-2" },
          { amount: -40_000, category: "P", id: "s-1" },
        ]),
    );
    expect([r.cash("P"), r.credit("P"), r.cash("Q"), r.credit("Q")]).toEqual([
      40_000, 0, 10_000, 30_000,
    ]);
  });

  // A whole transaction against a split's part: the transaction id decides before the part id
  // (ours: a split is one entry, so its parts share its place in entry order).
  it("orders a whole transaction and another's split part by transaction id first (YR-35, ours)", () => {
    const r = read(
      transfer(plan(), "checking", "A", 50_000, "2026-12-01")
        .transaction("A", "2026-12-05", -40_000, "Q", { id: "b" })
        .transaction("A", "2026-12-05", -40_000, null, { id: "c" })
        .split("c", [{ amount: -40_000, category: "P", id: "a1" }]),
    );
    expect([r.cash("Q"), r.credit("Q"), r.cash("P"), r.credit("P")]).toEqual([
      40_000, 0, 10_000, 30_000,
    ]);
  });

  // Ids compare by their hex digits, whatever their letter case: a device may send uppercase,
  // the server's uuid column returns lowercase, and both must order alike.
  it("orders ids by hex value whatever their letter case (YR-35, ours)", () => {
    const r = read(
      transfer(plan(), "checking", "A", 50_000, "2026-12-01")
        .transaction("A", "2026-12-05", -40_000, "Q", { id: "0000000B" })
        .transaction("A", "2026-12-05", -40_000, "P", { id: "0000000a" }),
    );
    expect([r.cash("P"), r.credit("P"), r.cash("Q"), r.credit("Q")]).toEqual([
      40_000, 0, 10_000, 30_000,
    ]);
  });

  // Ranked by each whole outflow, not by its unfunded part (L-66) nor by a category's total
  // (L-67); read in the web app's inspector, 2026-12-12.
  it("ranks each whole outflow, not its unfunded part nor its category's total (YR-35, L-66, L-67)", () => {
    const card = (b: FactsBuilder) => transfer(b, "checking", "A", 50_000, "2026-12-01");
    const l66 = read(
      card(plan().assign("P", "2026-12", 45_000))
        .transaction("A", "2026-12-05", -60_000, "P")
        .transaction("A", "2026-12-05", -40_000, "Q"),
    );
    expect([l66.cash("P"), l66.credit("P"), l66.cash("Q"), l66.credit("Q")]).toEqual([
      5_000, 10_000, 0, 40_000,
    ]);
    const l67 = read(
      card(plan())
        .transaction("A", "2026-12-05", -30_000, "P")
        .transaction("A", "2026-12-05", -30_000, "P")
        .transaction("A", "2026-12-05", -40_000, "Q"),
    );
    expect([l67.cash("P"), l67.credit("P"), l67.cash("Q"), l67.credit("Q")]).toEqual([
      10_000, 50_000, 40_000, 0,
    ]);
  });

  it("a refund of 40 on a card that owes it returns 40 from the payment category (US1-AS10)", () => {
    const r = read(
      plan()
        .assign("X", "2026-12", 100_000)
        .transaction("A", "2026-12-01", -100_000, "X")
        .transaction("A", "2026-12-12", 40_000, "X"),
    );
    expect([r.available("X"), r.paymentActivity("A")]).toEqual([40_000, 60_000]);
  });

  it("money leaving a card at 0 into checking or into a card at 0 arrives in Ready to Assign (L-7)", () => {
    const r = read(transfer(transfer(plan(), "A", "checking", 100_000), "A", "B", 50_000));
    expect([r.paymentActivity("A"), r.paymentActivity("B")]).toEqual([0, 0]);
    expect(r.readyToAssignDelta).toBe(150_000);
  });

  it("money out of a card's credit changes nothing; beyond it, it arrives in Ready to Assign (C-7, L-32, L-42)", () => {
    const inCredit = () => plan().transaction("A", "2026-12-01", 50_000, "P");
    const within = read(transfer(inCredit(), "A", "checking", 20_000, "2026-12-05"));
    expect([within.available("P"), within.paymentActivity("A"), within.readyToAssignDelta]).toEqual(
      [50_000, 0, 0],
    );
    expect(within.nextReadyToAssignDelta).toBe(0);
    const beyond = read(transfer(inCredit(), "A", "checking", 80_000, "2026-12-05"));
    expect([beyond.available("P"), beyond.paymentActivity("A")]).toEqual([50_000, 0]);
    expect([beyond.readyToAssignDelta, beyond.nextReadyToAssignDelta]).toEqual([30_000, 30_000]);
  });

  it("debt moved from a card at 0 into a card that owes it touches nothing (C-7, L-33)", () => {
    const r = read(
      transfer(plan().transaction("B", "2026-12-01", -50_000, "X"), "A", "B", 20_000, "2026-12-05"),
    );
    expect([r.available("X"), r.paymentActivity("A"), r.paymentActivity("B")]).toEqual([
      -50_000, 0, 0,
    ]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, 0]);
  });

  /** Card B's purchase of 20 in X, fully assigned, before that date's transfers (L-187 to L-198). */
  const funded = () =>
    plan().assign("X", "2026-12", 20_000).transaction("B", "2026-12-12", -20_000, "X");

  it("a card paying another one covers that date's purchase first (C-7, L-187, L-188)", () => {
    const within = read(transfer(funded(), "A", "B", 7_000));
    expect([within.paymentActivity("A"), within.paymentActivity("B")]).toEqual([0, 20_000]);
    expect(within.readyToAssignDelta).toBe(-20_000);
    const beyond = read(transfer(funded(), "A", "B", 25_000));
    expect([beyond.paymentActivity("A"), beyond.paymentActivity("B")]).toEqual([0, 20_000]);
    expect(beyond.readyToAssignDelta).toBe(-15_000);
  });

  it("what a card sends on a date leaves before what pays it, in either order (C-7, L-193, L-194)", () => {
    const paidFirst = transfer(transfer(funded(), "checking", "A", 10_000), "A", "B", 10_000);
    const sentFirst = transfer(transfer(funded(), "A", "B", 10_000), "checking", "A", 10_000);
    for (const r of [read(paidFirst), read(sentFirst)]) {
      expect([r.paymentActivity("A"), r.paymentActivity("B")]).toEqual([-10_000, 20_000]);
      expect(r.readyToAssignDelta).toBe(-20_000);
    }
  });

  it("a date's payments into a card pay it smallest first, in either order (C-7, L-195 to L-198)", () => {
    const pay = (...payments: [string, number][]) => {
      const r = read(payments.reduce((b, [from, n]) => transfer(b, from, "B", n), funded()));
      return [r.readyToAssignDelta, r.paymentActivity("B")];
    };
    const checkingFirst = [-20_000, 0];
    expect(pay(["tracking", 18_000], ["checking", 12_000])).toEqual(checkingFirst);
    expect(pay(["checking", 12_000], ["tracking", 18_000])).toEqual(checkingFirst);
    const trackingFirst = [-10_000, -10_000];
    expect(pay(["tracking", 12_000], ["checking", 18_000])).toEqual(trackingFirst);
    expect(pay(["checking", 18_000], ["tracking", 12_000])).toEqual(trackingFirst);
  });

  it("what a card sends on a date takes its credit largest first, in either order (C-7, L-199, L-200)", () => {
    const send = (...sent: [string, number][]) => {
      const start = plan()
        .transaction("A", "2026-12-01", 10_000, "P")
        .transaction("B", "2026-12-01", -20_000, "X");
      const r = read(sent.reduce((b, [to, n]) => transfer(b, "A", to, n, "2026-12-05"), start));
      return [r.readyToAssignDelta, r.paymentActivity("B")];
    };
    expect(send(["B", 8_000], ["checking", 12_000])).toEqual([2_000, 0]);
    expect(send(["checking", 12_000], ["B", 8_000])).toEqual([2_000, 0]);
    expect(send(["checking", 8_000], ["B", 12_000])).toEqual([8_000, -10_000]);
    expect(send(["B", 12_000], ["checking", 8_000])).toEqual([8_000, -10_000]);
  });

  // Equal ones follow YNAB's own ids (L-190 ran twice, with two results), so ours do too: the
  // facts' order never decides.
  it("gives equal transfers of one date the same result in any list order (C-7, L-189 to L-192)", () => {
    const facts = transfer(
      transfer(funded(), "tracking", "B", 15_000),
      "checking",
      "B",
      15_000,
    ).build();
    const sent = transfer(
      transfer(plan().transaction("A", "2026-12-01", 10_000, "P"), "A", "B", 10_000, "2026-12-05"),
      "A",
      "checking",
      10_000,
      "2026-12-05",
    ).build();
    // Both payments as parts of one split on the card.
    const parts = funded()
      .transaction("B", "2026-12-12", 30_000, null, { id: "payments" })
      .split("payments", [
        { amount: 15_000, category: null, transferAccountId: "checking" },
        { amount: 15_000, category: null, transferAccountId: "tracking" },
      ])
      .transaction("checking", "2026-12-12", -15_000, null, { transferAccountId: "B" })
      .transaction("tracking", "2026-12-12", -15_000, null, { transferAccountId: "B" })
      .build();
    const reversed = (f: PlanFacts): PlanFacts => ({
      ...f,
      transactions: [...f.transactions].reverse(),
      subtransactions: [...f.subtransactions].reverse(),
    });
    for (const f of [facts, sent, parts])
      expect(
        monthFigures(reversed(f), today).months.map((m) => [
          m.readyToAssign,
          m.categories.get("pay-B")?.activity,
        ]),
      ).toEqual(
        monthFigures(f, today).months.map((m) => [
          m.readyToAssign,
          m.categories.get("pay-B")?.activity,
        ]),
      );
  });

  it("a card's credit sent into a card in debt pays it like cash (C-7, L-43)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", 50_000, "P")
          .transaction("B", "2026-12-01", -50_000, "X"),
        "A",
        "B",
        20_000,
        "2026-12-05",
      ),
    );
    expect([r.available("P"), r.available("X")]).toEqual([50_000, -50_000]);
    expect([r.paymentActivity("A"), r.paymentActivity("B")]).toEqual([0, -20_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  it("a card's starting debt filed under Ready to Assign is not income and funds nothing (L-8, L-31)", () => {
    const r = read(plan().transaction("A", "2026-12-12", -200_000, "rta"));
    expect([r.paymentActivity("A"), r.available("uncategorized"), r.readyToAssignDelta]).toEqual([
      0, 0, 0,
    ]);
  });

  it("an outflow under Ready to Assign within the card's credit counts like cash (YR-35, L-37)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", 50_000, "P")
        .transaction("A", "2026-12-05", -30_000, "rta"),
    );
    expect([r.available("P"), r.paymentActivity("A")]).toEqual([50_000, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-30_000, -30_000]);
  });

  it("income under Ready to Assign onto a card in debt pays the debt and is not income (YR-8, L-36)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-12", -30_000, "S")
        .transaction("A", "2026-12-12", 20_000, "rta"),
    );
    expect([r.available("S"), r.credit("S"), r.paymentActivity("A")]).toEqual([-30_000, 30_000, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, 0]);
  });

  it("income under Ready to Assign onto a card that owes nothing is income (YR-8, L-44)", () => {
    const r = read(plan().transaction("A", "2026-12-05", 20_000, "rta"));
    expect([r.paymentActivity("A"), r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([
      0, 20_000, 20_000,
    ]);
  });

  // L-34 first read 0 here: YNAB had filed the transfer under the payee's last category. Rerun
  // with the runner's guard (2026-12-12), it is Uncategorized spending like any other.
  it("new card debt sent off budget without a category is Uncategorized credit overspending (YR-10, L-34)", () => {
    const r = read(transfer(plan(), "A", "tracking", 20_000, "2026-12-05"));
    expect([
      r.available("uncategorized"),
      r.credit("uncategorized"),
      r.paymentActivity("A"),
    ]).toEqual([-20_000, 20_000, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, 0]);
  });

  it("money from off budget into a card in debt is Uncategorized income that pays it like cash (YR-10, L-35)", () => {
    const r = read(
      transfer(
        plan().transaction("A", "2026-12-01", -50_000, "X"),
        "tracking",
        "A",
        20_000,
        "2026-12-05",
      ),
    );
    expect([r.available("X"), r.available("uncategorized"), r.paymentActivity("A")]).toEqual([
      -50_000, 20_000, -20_000,
    ]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  // The cases the engine refused until the lab observed them (2026-12-12, session 6).
  it("a card's credit and new debt into a card in debt: the credit pays it like cash, the debt moves (C-7, L-60)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", 10_000, "P")
          .transaction("B", "2026-12-01", -50_000, "X"),
        "A",
        "B",
        30_000,
        "2026-12-05",
      ),
    );
    expect([r.available("P"), r.available("X")]).toEqual([10_000, -50_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.paymentActivity("B"), r.paymentAvailable("B")]).toEqual([-10_000, -10_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -10_000]);
  });

  it("credit and new debt into a card that owes less than both: the credit pays, the rest of the debt arrives as income (C-7, L-70)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", 10_000, "P")
          .transaction("B", "2026-12-01", -25_000, "X"),
        "A",
        "B",
        30_000,
        "2026-12-05",
      ),
    );
    expect([r.available("P"), r.available("X")]).toEqual([10_000, -25_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.paymentActivity("B"), r.paymentAvailable("B")]).toEqual([-10_000, -10_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([5_000, -5_000]);
  });

  it("credit beyond the receiving card's debt: the excess arrives as income (C-7, L-71)", () => {
    const r = read(
      transfer(
        plan()
          .transaction("A", "2026-12-01", 50_000, "P")
          .transaction("B", "2026-12-01", -10_000, "X"),
        "A",
        "B",
        30_000,
        "2026-12-05",
      ),
    );
    expect([r.available("P"), r.available("X")]).toEqual([50_000, -10_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.paymentActivity("B"), r.paymentAvailable("B")]).toEqual([-30_000, -30_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([20_000, -10_000]);
  });

  it("debt moved into a card that owes less: its debt moves, the rest arrives as income (C-7, L-61)", () => {
    const r = read(
      transfer(plan().transaction("B", "2026-12-01", -10_000, "X"), "A", "B", 30_000, "2026-12-05"),
    );
    expect(r.available("X")).toBe(-10_000);
    expect([r.paymentActivity("A"), r.paymentActivity("B")]).toEqual([0, 0]);
    expect([r.paymentAvailable("A"), r.paymentAvailable("B")]).toEqual([0, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([20_000, 20_000]);
  });

  it("a card's credit sent off budget is categorised spending, the payment untouched (YR-10, L-62)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", 50_000, "P")
        .transaction("A", "2026-12-05", -20_000, "uncategorized", { transferAccountId: "tracking" })
        .transaction("tracking", "2026-12-05", 20_000, null, { transferAccountId: "A" }),
    );
    expect([r.available("P"), r.available("uncategorized")]).toEqual([50_000, -20_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  it("money from off budget beyond a card's debt pays the debt only (YR-10, L-63)", () => {
    const r = read(
      transfer(
        plan().transaction("A", "2026-12-01", -10_000, "X"),
        "tracking",
        "A",
        20_000,
        "2026-12-05",
      ),
    );
    expect([r.available("X"), r.available("uncategorized")]).toEqual([-10_000, 20_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([-10_000, -10_000]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -10_000]);
  });

  it("an outflow under Ready to Assign beyond the card's credit counts only its credit (YR-35, L-64)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-01", 10_000, "P")
        .transaction("A", "2026-12-05", -30_000, "rta"),
    );
    expect(r.available("P")).toBe(10_000);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([-10_000, -10_000]);
  });

  // YNAB stores such a transfer with no category, as a person may enter it (L-94); L-62 sent it
  // under Uncategorized (2026-12-12).
  it("a card's credit sent off budget with no category is Uncategorized spending, as L-62", () => {
    const r = read(
      transfer(
        plan().transaction("A", "2026-12-01", 50_000, "P"),
        "A",
        "tracking",
        20_000,
        "2026-12-05",
      ),
    );
    expect([r.available("uncategorized"), r.cash("uncategorized")]).toEqual([-20_000, 20_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([0, -20_000]);
  });

  it("income to Ready to Assign beyond the date's card debt pays the debt and the rest is income (YR-8, L-65)", () => {
    const r = read(
      plan()
        .transaction("A", "2026-12-12", 20_000, "rta")
        .transaction("A", "2026-12-12", -5_000, "X"),
    );
    expect([r.available("X"), r.cash("X"), r.credit("X")]).toEqual([-5_000, 0, 5_000]);
    expect([r.paymentActivity("A"), r.paymentAvailable("A")]).toEqual([0, 0]);
    expect([r.readyToAssignDelta, r.nextReadyToAssignDelta]).toEqual([15_000, 15_000]);
  });
});

it("adds up a card's interest charges of the month, split parts included and inflows ignored (feature 004, US7-AS4, YR-97)", () => {
  const built = planFacts("2026-11")
    .account("card", "creditCard")
    .account("other", "creditCard")
    .account("idle", "creditCard")
    .categoryNamed("interest")
    .categoryNamed("food")
    .transaction("card", "2026-12-03", -10_000, "interest")
    .transaction("card", "2026-12-04", -25_000, null, { id: "s" })
    .split("s", [
      { amount: -5_000, category: "interest" },
      { amount: -20_000, category: "food" },
    ])
    .transaction("card", "2026-12-05", 3_000, "interest")
    .transaction("card", "2026-11-30", -7_000, "interest")
    .transaction("other", "2026-12-03", -9_000, "interest")
    .build();
  const facts = {
    ...built,
    categories: built.categories.map((c) =>
      c.id === "interest" ? { ...c, kind: "creditCardInterest" as const } : c,
    ),
  };
  const charges = (account: string) => cardInterestCharges(facts, account, yearMonth("2026-12"));
  expect([charges("card"), charges("other"), charges("idle")]).toEqual([15_000, 9_000, 0]);
  // A plan whose cards never charged any has no such category.
  expect(cardInterestCharges(built, "card", yearMonth("2026-12"))).toBe(0);
});
