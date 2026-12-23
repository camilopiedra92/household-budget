import type { Scenario } from "./runner.ts";

/**
 * A lab question only YNAB's web app can answer (targets, snooze, reconciliation, a loan's
 * Update Balance, auto-assign, entering a scheduled occurrence): steps and readings as text
 * for a browser session in the Lab plan, verdicts recorded in docs/ynab-reference.md.
 */
export interface WebRecipe {
  readonly id: string;
  /** The question, naming the research row it settles. */
  readonly question: string;
  readonly steps: readonly string[];
  readonly readings: readonly string[];
  /** What the evidence below YNAB's own figures predicts, and its source. */
  readonly hypothesis: string;
  /** What was read, per reading, once observed; until then pending. */
  readonly expected: "pending" | Readonly<Record<string, string>>;
  /**
   * Why this recipe runs only with the owner's explicit approval at the moment it runs: it
   * changes the Lab plan in a way that cannot be undone by deleting what it created.
   */
  readonly ownerApproval?: string;
}

/**
 * The lab scenarios of docs/ynab-reference.md, "Lab scenarios", as data. Amounts in
 * milliunits (1 unit = 1000). An `expected` value is recorded only after a clean, isolated
 * run; everything else stays `pending` until T017c records it.
 *
 * Not automated, recorded as observations in the register: L-8 (a card's starting debt) and
 * L-11 (how a payment category links to its card).
 */
const RTA = { special: "readyToAssign" } as const;

/** What each card's payment category received, when one category is spent on both (YR-4). */
const twoCardReadings: Scenario["readings"] = [
  { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
  {
    label: "Card A payment activity",
    kind: "paymentCategory",
    card: "cardA",
    month: "this",
    field: "activity",
  },
  {
    label: "Card B payment activity",
    kind: "paymentCategory",
    card: "cardB",
    month: "this",
    field: "activity",
  },
];

export const scenarios: readonly Scenario[] = [
  {
    id: "L-1",
    question: "C-1: a card refund in a cash-overspent category",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: 20_000, category: "X" },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, first scenario run in a clean plan.
    expected: {
      "X available": -30_000,
      "Card A payment activity": 0,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-2",
    question: "C-2: paying a card more than its payment category holds",
    categories: ["Y"],
    steps: [
      { kind: "assign", category: "Y", amount: 100_000 },
      { kind: "transaction", account: "cardB", amount: -100_000, category: "Y" },
      { kind: "transaction", account: "checking", amount: -150_000, transferTo: "cardB" },
    ],
    readings: [
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: { "Card B payment available": -50_000, "next Ready to Assign delta": -100_000 },
  },
  {
    id: "L-3",
    question: "C-3: income through a split part, and a negative amount to Ready to Assign",
    categories: ["Z"],
    steps: [
      {
        kind: "transaction",
        account: "checking",
        amount: 100_000,
        splits: [
          { amount: 60_000, category: RTA },
          { amount: 40_000, category: "Z" },
        ],
      },
      { kind: "transaction", account: "checking", amount: -10_000, category: RTA },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "Z activity", kind: "category", category: "Z", month: "this", field: "activity" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: { "Ready to Assign delta": 50_000, "Z activity": 40_000 },
  },
  {
    id: "L-4",
    question: "C-4: a net card refund in a category with money",
    categories: ["W"],
    steps: [
      { kind: "assign", category: "W", amount: 50_000 },
      { kind: "transaction", account: "cardB", amount: -30_000, category: "W" },
      { kind: "transaction", account: "cardB", amount: 40_000, category: "W" },
    ],
    readings: [
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "W available", kind: "category", category: "W", month: "this", field: "balance" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: { "Card B payment activity": 0, "W available": 60_000 },
  },
  {
    id: "L-5",
    question: "C-5: uncategorised spending on a card",
    categories: [],
    steps: [{ kind: "transaction", account: "cardA", amount: -30_000, category: null }],
    readings: [
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12 with the spending alone on a card (Card C at the time).
    expected: {
      "Uncategorized available": -30_000,
      "Card A payment activity": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-6",
    question: "C-6: two cards, one spending and one refunding, with a binding cap",
    categories: ["V"],
    steps: [
      { kind: "assign", category: "V", amount: 50_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "V" },
      { kind: "transaction", account: "cardB", amount: 20_000, category: "V" },
    ],
    readings: [
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "V available", kind: "category", category: "V", month: "this", field: "balance" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: {
      "Card A payment activity": 70_000,
      "Card B payment activity": 0,
      "V available": -10_000,
    },
  },
  {
    id: "L-7",
    question: "C-7: a cash advance and a balance transfer",
    categories: [],
    steps: [
      { kind: "transaction", account: "cardA", amount: -100_000, transferTo: "checking" },
      { kind: "transaction", account: "cardA", amount: -50_000, transferTo: "cardB" },
    ],
    readings: [
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: {
      "Card A payment activity": 0,
      "Card B payment activity": 0,
      "Ready to Assign delta": 150_000,
    },
  },
  {
    id: "L-9",
    question: "YR-10: a categorised transfer to a tracking account",
    categories: ["U"],
    steps: [
      {
        kind: "transaction",
        account: "checking",
        amount: -30_000,
        transferTo: "tracking",
        category: "U",
      },
    ],
    readings: [
      { label: "U activity", kind: "category", category: "U", month: "this", field: "activity" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: { "U activity": -30_000, "next Ready to Assign delta": -30_000 },
  },
  {
    id: "L-10",
    question: "R8: does an unapproved transaction count?",
    categories: ["T"],
    steps: [
      { kind: "transaction", account: "checking", amount: -25_000, category: "T", approved: false },
    ],
    readings: [
      { label: "T activity", kind: "category", category: "T", month: "this", field: "activity" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: { "T activity": -25_000 },
  },
  {
    id: "L-12",
    question:
      "C-9: a refund in a cash-overspent category plus uncategorised spending on the same card",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: 20_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: -30_000, category: null },
    ],
    readings: [
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: {
      "Card A payment available": -20_000,
      "X available": -30_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-13",
    question: "H7: does a card's positive balance behave as cash?",
    categories: ["P", "S"],
    steps: [
      // A refund leaves Card A in credit by 50; then 30 is spent on it in an unfunded category.
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, isolated run, two agreeing readings.
    expected: {
      "S available": -30_000,
      "P available": 50_000,
      "Card A payment activity": -30_000,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-14",
    question: "C-10: a card in debt crosses into credit through a refund",
    categories: ["Q", "R"],
    steps: [
      { kind: "assign", category: "Q", amount: 40_000 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "Q" },
      { kind: "transaction", account: "cardB", amount: 60_000, category: "R" },
    ],
    readings: [
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "R available", kind: "category", category: "R", month: "this", field: "balance" },
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 2, two agreeing readings.
    expected: {
      "Q available": 0,
      "R available": 60_000,
      "Card B payment available": 0,
      "next Ready to Assign delta": -40_000,
    },
  },
  {
    id: "L-15",
    question: "C-10: a card in credit crosses into debt through spending",
    categories: ["P", "S"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "S" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 2, two agreeing readings.
    expected: {
      "S available": -80_000,
      "Card A payment activity": -50_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-16",
    question: "C-10: spending from a card's positive balance in a funded category",
    categories: ["P", "S"],
    steps: [
      { kind: "assign", category: "S", amount: 30_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 2, two agreeing readings.
    expected: {
      "S available": 0,
      "Card A payment activity": 0,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-17",
    question: "C-10: spending funded last month, refunded this month",
    categories: ["M"],
    steps: [
      { kind: "assign", category: "M", amount: 40_000, month: "previous" },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "M", month: "previous" },
      { kind: "transaction", account: "cardB", amount: 40_000, category: "M" },
    ],
    readings: [
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "M available", kind: "category", category: "M", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 2, two agreeing readings.
    expected: {
      "Card B payment available": 0,
      "Card B payment activity": -40_000,
      "M available": 40_000,
      "next Ready to Assign delta": -40_000,
    },
  },
  {
    id: "L-23",
    question: "C-10: on one date, is the running balance taken in entry order or inflows first?",
    categories: ["P", "S"],
    steps: [
      // Card A starts at 0; the spending is entered before the refund, both dated today.
      { kind: "transaction", account: "cardA", amount: -80_000, category: "S" },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -80_000,
      "Card A payment activity": -50_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-24",
    question:
      "C-10: two outflows on one date share a card's positive balance: unfunded S entered first",
    categories: ["P", "S", "T"],
    steps: [
      // T is funded, S is not; Card A holds +50 before both outflows, all dated today.
      { kind: "assign", category: "T", amount: 40_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S" },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "T" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -30_000,
      "T available": 0,
      "Card A payment activity": -10_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-25",
    question:
      "C-10: two outflows on one date share a card's positive balance: funded T entered first",
    categories: ["P", "S", "T"],
    steps: [
      // T is funded, S is not; Card A holds +50 before both outflows, all dated today.
      { kind: "assign", category: "T", amount: 40_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "T" },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -30_000,
      "T available": 0,
      "Card A payment activity": -10_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-26",
    question: "C-10: funded first or larger first, when the funded outflow is the smaller one",
    categories: ["P", "S", "T"],
    steps: [
      // T funded 20, S unfunded 40; Card A holds +50 before both outflows, all dated today.
      { kind: "assign", category: "T", amount: 20_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P" },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "S" },
      { kind: "transaction", account: "cardA", amount: -20_000, category: "T" },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -40_000,
      "T available": 0,
      "Card A payment activity": -30_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-27",
    question: "C-10: is funded-first per day or across the month? Unfunded S days before funded T",
    categories: ["P", "S", "T"],
    steps: [
      { kind: "assign", category: "T", amount: 40_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 5 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "T", day: 10 },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -30_000,
      "T available": 0,
      "Card A payment activity": 20_000,
      "next Ready to Assign delta": -70_000,
    },
  },
  {
    id: "L-28",
    question: "C-10, L-27 in parts: refund on day 1, unfunded S on day 5",
    categories: ["P", "S", "T"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 5 },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": -30_000,
      "T available": 0,
      "Card A payment activity": 0,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-29",
    question: "C-10, L-27 in parts: refund on day 1, funded T on day 10",
    categories: ["P", "S", "T"],
    steps: [
      { kind: "assign", category: "T", amount: 40_000 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "T", day: 10 },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "T available", kind: "category", category: "T", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 3.
    expected: {
      "S available": 0,
      "T available": 0,
      "Card A payment activity": 0,
      "next Ready to Assign delta": -40_000,
    },
  },
  {
    id: "L-32",
    question: "C-7: money moved out of a card in credit into checking",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -20_000, transferTo: "checking", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    expected: {
      "P available": 50_000,
      "Card A payment activity": 0,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-33",
    question: "C-7: a balance transfer from a card at 0 into a card in debt",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardB", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -20_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    expected: {
      "X available": -50_000,
      "Card A payment activity": 0,
      "Card B payment activity": 0,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-34",
    question: "C-7: an uncategorised transfer from a card at 0 to a tracking account",
    categories: [],
    steps: [
      { kind: "transaction", account: "cardA", amount: -20_000, transferTo: "tracking", day: 5 },
    ],
    readings: [
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    // Rerun 2026-12-12 under the runner's payee-memory guard: the first reading was filed
    // under the payee's last category.
    expected: {
      "Uncategorized available": -20_000,
      "Card A payment activity": 0,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-35",
    question: "C-7: a transfer from a tracking account into a card in debt",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "tracking", amount: -20_000, transferTo: "cardA", day: 5 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    expected: {
      "X available": -50_000,
      "Uncategorized available": 20_000,
      "Card A payment activity": -20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-36",
    question: "YR-8: income to Ready to Assign on a card, on the date of unfunded spending",
    categories: ["S"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 5 },
      { kind: "transaction", account: "cardA", amount: 20_000, category: RTA, day: 5 },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    expected: {
      "S available": -30_000,
      "Card A payment activity": 0,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-37",
    question: "YR-35: an outflow filed under Ready to Assign on a card in credit",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: RTA, day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 4.
    expected: {
      "P available": 50_000,
      "Card A payment activity": 0,
      "Ready to Assign delta": -30_000,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-38",
    question:
      "C-2 again: L-2 with this month's Ready to Assign: does an overpayment's credit reach it?",
    categories: ["Y"],
    steps: [
      { kind: "assign", category: "Y", amount: 100_000 },
      { kind: "transaction", account: "cardB", amount: -100_000, category: "Y", day: 1 },
      { kind: "transaction", account: "checking", amount: -150_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): payment available -50, Ready to Assign this month -50 (the 100 assigned, plus the card's 50 credit), next month -100
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "Card B payment available": -50_000,
      "Ready to Assign delta": -50_000,
      "next Ready to Assign delta": -100_000,
    },
  },
  {
    id: "L-39",
    question: "C-2: paying unfunded card debt from checking",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 5 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): X -50, payment available -50, this month 0, next month -50 (a red payment category is cash overspending)
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "X available": -50_000,
      "Card A payment available": -50_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-40",
    question: "YR-10: an uncategorised transfer from a tracking account into checking",
    categories: [],
    steps: [
      { kind: "transaction", account: "tracking", amount: -20_000, transferTo: "checking", day: 5 },
    ],
    readings: [
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): Uncategorized +20, Ready to Assign unchanged (as L-35 on a card)
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "Uncategorized available": 20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-41",
    question: "YR-10: an uncategorised transfer from checking to a tracking account",
    categories: [],
    steps: [
      { kind: "transaction", account: "checking", amount: -20_000, transferTo: "tracking", day: 5 },
    ],
    readings: [
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): no prediction: L-34 (from a card's new debt) moved nothing; cash leaving the plan may be Uncategorized -20
    // Observed 2026-12-12, lab session 4b: Uncategorized available 0, yet next month's Ready to Assign is 20 lower.
    // Rerun 2026-12-12 under the runner's payee-memory guard: the first reading was filed
    // under the payee's last category.
    expected: {
      "Uncategorized available": -20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-42",
    question: "C-7: money out of a card in credit, crossing into debt",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -80_000, transferTo: "checking", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): P 50, payment activity 0, Ready to Assign +30 this month and next (the new debt arrives as cash)
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "P available": 50_000,
      "Card A payment activity": 0,
      "Ready to Assign delta": 30_000,
      "next Ready to Assign delta": 30_000,
    },
  },
  {
    id: "L-43",
    question: "C-7: a transfer from a card in credit into a card in debt",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -20_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): Card B payment activity -20, Card A 0, this month 0, next month -20
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "P available": 50_000,
      "X available": -50_000,
      "Card A payment activity": 0,
      "Card B payment activity": -20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-44",
    question: "YR-8: income to Ready to Assign on a card at 0, alone on its date",
    categories: [],
    steps: [{ kind: "transaction", account: "cardA", amount: 20_000, category: RTA, day: 5 }],
    readings: [
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4): Ready to Assign +20 this month and next, payment activity 0
    // Observed 2026-12-12, lab session 4b: as predicted.
    expected: {
      "Card A payment activity": 0,
      "Ready to Assign delta": 20_000,
      "next Ready to Assign delta": 20_000,
    },
  },
  {
    id: "L-45",
    question: "C-2: a payment into a card that owes nothing",
    categories: [],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 5 },
    ],
    readings: [
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12, lab session 4c): payment available -50, Ready to Assign +50 this month (L-38 with no debt), next month 0
    // Observed 2026-12-12, lab session 4c: as predicted.
    expected: {
      "Card A payment available": -50_000,
      "Ready to Assign delta": 50_000,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-46",
    question: "R8: how far past this month does YNAB's month list reach?",
    categories: [],
    steps: [],
    readings: [{ label: "months ahead", kind: "monthsAhead" }],
    // Predicted before the run (2026-12-12): 1, the month after today (R8).
    // Observed 2026-12-12, lab session 4d: the web app's month arrow stops at the month after
    // today, and assigning three months ahead through the API is refused with 404.2.
    expected: { "months ahead": 1 },
  },
  {
    id: "L-47",
    question: "R8: does assigning in a month enable the month after it?",
    categories: ["X"],
    steps: [{ kind: "assign", category: "X", amount: 10_000, month: "next" }],
    readings: [{ label: "months ahead", kind: "monthsAhead" }],
    // Predicted before the run (2026-12-12, from the owner): 2, the month after next is enabled.
    // Observed 2026-12-12, lab session 4d: 2; the API's last_month became that month.
    expected: { "months ahead": 2 },
  },
  {
    id: "L-48",
    question: "R8: does a month enabled by an assignment stay once that assignment is cleared?",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 10_000, month: "next" },
      { kind: "assign", category: "X", amount: 0, month: "next" },
    ],
    readings: [{ label: "months ahead", kind: "monthsAhead" }],
    // Predicted before the run (2026-12-12): 2, it stays (the 2026-02-09 export listed months
    // past its last assignment).
    // Observed 2026-12-12, lab session 4d: 2, as predicted.
    expected: { "months ahead": 2 },
  },
  {
    id: "L-50",
    question: "YR-10: a cash advance as a split part on a card",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 30_000 },
      {
        kind: "transaction",
        account: "cardA",
        amount: -50_000,
        day: 5,
        splits: [
          { amount: -30_000, category: "X" },
          { amount: -20_000, transferTo: "checking" },
        ],
      },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12): as the unsplit L-7 shape, X 0, payment +30, Ready to Assign -10 this month and next
    // Observed 2026-12-12, lab session 5: as predicted.
    expected: {
      "X available": 0,
      "Card A payment available": 30000,
      "Ready to Assign delta": -10000,
      "next Ready to Assign delta": -10000,
    },
  },
  {
    id: "L-51",
    question: "YR-10: a payment into a card in debt as split parts on the card",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      {
        kind: "transaction",
        account: "cardA",
        amount: 50_000,
        day: 5,
        splits: [
          { amount: 30_000, transferTo: "checking" },
          { amount: 20_000, transferTo: "checking" },
        ],
      },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12): as L-39 unsplit, X -50, payment -50, Ready to Assign 0 this month, -50 next
    // Observed 2026-12-12, lab session 5: as predicted.
    expected: {
      "X available": -50000,
      "Card A payment available": -50000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -50000,
    },
  },
  {
    id: "L-52",
    question: "YR-35: funded card spending and a payment from checking on the same date",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 100_000 },
      { kind: "transaction", account: "cardA", amount: -100_000, category: "X", day: 5 },
      { kind: "transaction", account: "checking", amount: -100_000, transferTo: "cardA", day: 5 },
    ],
    readings: [
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12), the engine's order (categorised amounts before transfers): payment 0, Ready to Assign -100 this month and next. Payment first would give 0 and 0.
    // Observed 2026-12-12, lab session 5: as predicted.
    expected: {
      "Card A payment available": 0,
      "Ready to Assign delta": -100000,
      "next Ready to Assign delta": -100000,
    },
  },
  {
    id: "L-56",
    question: "YR-35: income to Ready to Assign on a card in debt",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -100_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: 40_000, category: RTA, day: 5 },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6: as L-36, the income pays the debt and is not income.
    expected: {
      "Ready to Assign delta": 0,
      "P available": -100_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-57",
    question:
      "YR-35: two categories' unfunded outflows on one card and day, beyond the debt it adds",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "Q", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. The web app's inspector: P cash 50 and credit 10,
    // Q credit 30 (the API carries no cash/credit split).
    expected: {
      "P available": -60_000,
      "Q available": -30_000,
      "Card A payment available": -50_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-58",
    question: "YR-35, L-57 reordered: which outflow of a date takes the card's credit first",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "Q", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. Inspector: P credit 30; Q cash 50 and credit 10.
    expected: {
      "P available": -30_000,
      "Q available": -60_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-59",
    question: "YR-35, L-58's hypothesis: a date's largest outflow takes the card's credit first",
    categories: ["P", "Q", "R"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -10_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -45_000, category: "Q", day: 5 },
      { kind: "transaction", account: "cardA", amount: -20_000, category: "R", day: 5 },
    ],
    readings: [{ label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" }],
    // Observed 2026-12-12, lab session 6, as predicted. Inspector: P credit 10; Q cash 45;
    // R cash 5 and credit 15.
    expected: { "next Ready to Assign delta": -50_000 },
  },
  {
    id: "L-60",
    question: "C-7: a card's credit and new debt together into a card in debt",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 10_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6.
    expected: {
      "P available": 10_000,
      "X available": -50_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Card B payment activity": -10_000,
      "Card B payment available": -10_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -10_000,
    },
  },
  {
    id: "L-61",
    question: "C-7: debt moved into a card that owes less than it",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardB", amount: -10_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6.
    expected: {
      "X available": -10_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Card B payment activity": 0,
      "Card B payment available": 0,
      "Ready to Assign delta": 20_000,
      "next Ready to Assign delta": 20_000,
    },
  },
  {
    id: "L-62",
    question: "YR-10: a card's credit sent off budget",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -20_000, transferTo: "tracking", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6 (rerun after the runner's payee-memory guard).
    expected: {
      "P available": 50_000,
      "Uncategorized available": -20_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-63",
    question: "YR-10: money from off budget into a card beyond its debt",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -10_000, category: "X", day: 1 },
      { kind: "transaction", account: "tracking", amount: -20_000, transferTo: "cardA", day: 5 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "Uncategorized available", kind: "uncategorized", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6.
    expected: {
      "X available": -10_000,
      "Uncategorized available": 20_000,
      "Card A payment activity": -10_000,
      "Card A payment available": -10_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -10_000,
    },
  },
  {
    id: "L-64",
    question: "YR-35: an outflow under Ready to Assign beyond the card's credit",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 10_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: RTA, day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6.
    expected: {
      "P available": 10_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Ready to Assign delta": -10_000,
      "next Ready to Assign delta": -10_000,
    },
  },
  {
    id: "L-65",
    question: "YR-8: income to Ready to Assign beyond the card's debt, on the same date",
    categories: ["X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 20_000, category: RTA, day: 12 },
      { kind: "transaction", account: "cardA", amount: -5_000, category: "X", day: 12 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6.
    expected: {
      "X available": -5_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Ready to Assign delta": 15_000,
      "next Ready to Assign delta": 15_000,
    },
  },
  {
    id: "L-66",
    question: "YR-35, review of L-57 to L-59: ranked by the whole outflow or by its unfunded part",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "assign", category: "P", amount: 45_000 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "Q", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. Inspector: P cash 5 and credit 10 (cash spending 50, credit 10), Q credit 40.
    expected: {
      "P available": -15_000,
      "Q available": -40_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-67",
    question: "YR-35, review of L-57 to L-59: ranked per transaction or per category total",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "Q", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. Inspector: P cash 10 and credit 50, Q cash 40.
    expected: {
      "P available": -60_000,
      "Q available": -40_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-68",
    question: "YR-35, review of L-57 to L-59: two equal outflows, P entered first",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "Q", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. Inspector: P cash 40; Q cash 10 and credit 30.
    expected: {
      "P available": -40_000,
      "Q available": -40_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-69",
    question: "YR-35, review of L-57 to L-59: two equal outflows, Q entered first",
    categories: ["P", "Q"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "Q", day: 5 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "Q available", kind: "category", category: "Q", month: "this", field: "balance" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6. Inspector: Q cash 40; P cash 10 and credit 30.
    expected: {
      "P available": -40_000,
      "Q available": -40_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-70",
    question: "C-7, L-60 again: credit and new debt into a card that owes less than both",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 10_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -25_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6, through the API.
    expected: {
      "P available": 10_000,
      "X available": -25_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Card B payment activity": -10_000,
      "Card B payment available": -10_000,
      "Ready to Assign delta": 5_000,
      "next Ready to Assign delta": -5_000,
    },
  },
  {
    id: "L-71",
    question: "C-7: a card's credit into a card that owes less than it",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -10_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment available",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 6, through the API.
    expected: {
      "P available": 50_000,
      "X available": -10_000,
      "Card A payment activity": 0,
      "Card A payment available": 0,
      "Card B payment activity": -30_000,
      "Card B payment available": -30_000,
      "Ready to Assign delta": 20_000,
      "next Ready to Assign delta": -10_000,
    },
  },
  {
    id: "L-73",
    question:
      "C-2, monthFigures: a payment category made negative by both a payment from cash and a refund: which counts first as cash overspending",
    categories: ["X", "Y", "Z"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      { kind: "assign", category: "Z", amount: 15_000 },
      { kind: "transaction", account: "cardA", amount: -15_000, category: "Z", day: 2 },
      { kind: "transaction", account: "checking", amount: -30_000, transferTo: "cardA", day: 5 },
      { kind: "transaction", account: "cardA", amount: 20_000, category: "Y", day: 6 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "Y available", kind: "category", category: "Y", month: "this", field: "balance" },
      { label: "Z available", kind: "category", category: "Z", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7.
    expected: {
      "X available": -50_000,
      "Y available": 20_000,
      "Z available": 0,
      "Card A payment available": -35_000,
      "Ready to Assign delta": -15_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-74",
    question:
      "C-2, after L-73: a payment category made negative only by a refund on a later date than the unfunded spending",
    categories: ["X", "R"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: 20_000, category: "R", day: 6 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "R available", kind: "category", category: "R", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7.
    expected: {
      "X available": -50_000,
      "R available": 20_000,
      "Card A payment available": -20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-75",
    question:
      "C-2, after L-74: a refund on a date that also adds unfunded debt: does it pay the older debt or the date's own first",
    categories: ["X", "S", "R"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -50_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 6 },
      { kind: "transaction", account: "cardA", amount: 20_000, category: "R", day: 6 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "R available", kind: "category", category: "R", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7, S's split in the web app's inspector: credit 30, cash 0.
    expected: {
      "X available": -50_000,
      "S available": -30_000,
      "R available": 20_000,
      "Card A payment available": -20_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -20_000,
    },
  },
  {
    id: "L-76",
    question:
      "C-2, after L-75: a red payment category from a payment from cash and from a refund on a date that began with no debt: which counts first",
    categories: ["X", "P", "S", "Z"],
    steps: [
      { kind: "transaction", account: "cardA", amount: -20_000, category: "X", day: 1 },
      { kind: "assign", category: "Z", amount: 15_000 },
      { kind: "transaction", account: "cardA", amount: -15_000, category: "Z", day: 2 },
      { kind: "transaction", account: "checking", amount: -35_000, transferTo: "cardA", day: 3 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "P", day: 6 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 6 },
    ],
    readings: [
      { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
      { label: "P available", kind: "category", category: "P", month: "this", field: "balance" },
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      { label: "Z available", kind: "category", category: "Z", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7. Inspector: X credit 20, S credit 30 (cash 0).
    expected: {
      "X available": -20_000,
      "P available": 50_000,
      "S available": -30_000,
      "Z available": 0,
      "Card A payment available": -50_000,
      "Ready to Assign delta": -15_000,
      "next Ready to Assign delta": -65_000,
    },
  },
  {
    id: "L-77",
    question:
      "C-2, review of the refund rule: a payment category made red by a negative assignment, no card activity",
    categories: [],
    steps: [{ kind: "assign", card: "cardA", amount: -50_000 }],
    readings: [
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7: deducted whole, as the engine since 39f30af.
    expected: {
      "Card A payment available": -50_000,
      "Ready to Assign delta": 50_000,
      "next Ready to Assign delta": 0,
    },
  },
  {
    id: "L-78",
    question:
      "C-2, review of the refund rule: on a card that begins the date 20 in credit, unfunded spending of 30 and a refund of 50 on that date",
    categories: ["R", "S", "Q"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 20_000, category: "R", day: 1 },
      { kind: "transaction", account: "cardA", amount: -30_000, category: "S", day: 6 },
      { kind: "transaction", account: "cardA", amount: 50_000, category: "Q", day: 6 },
    ],
    readings: [
      { label: "S available", kind: "category", category: "S", month: "this", field: "balance" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-12, lab session 7. Inspector: S cash 20, credit 10.
    expected: {
      "S available": -30_000,
      "Card A payment available": -10_000,
      "Ready to Assign delta": 0,
      "next Ready to Assign delta": -30_000,
    },
  },
  {
    id: "L-79",
    question: "YR-10, L-9's split half: a split on checking with a part transferred to a card",
    categories: ["U"],
    steps: [
      {
        kind: "transaction",
        account: "checking",
        amount: -40_000,
        splits: [
          { amount: -25_000, category: "U" },
          { amount: -15_000, transferTo: "cardA" },
        ],
      },
    ],
    readings: [
      { label: "U activity", kind: "category", category: "U", month: "this", field: "activity" },
      {
        label: "Card A payment available",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "balance",
      },
      { label: "Uncategorized activity", kind: "uncategorized", month: "this", field: "activity" },
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Predicted before the run (2026-12-12): U -25, Card A payment -15, Uncategorized 0, Ready
    // to Assign 0 this month and -40 next (as L-39's payment of unfunded debt).
    // Observed 2026-12-12, lab session 7: Ready to Assign +15 this month and -25 next, the rest
    // as predicted. A payment into a card with no debt counts as L-77's negative assignment.
    expected: {
      "U activity": -25_000,
      "Card A payment available": -15_000,
      "Uncategorized activity": 0,
      "Ready to Assign delta": 15_000,
      "next Ready to Assign delta": -25_000,
    },
  },
  {
    id: "L-154",
    question: "YR-4: two cards short of money, the smaller purchase dated first",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 100_000 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
    ],
    readings: twoCardReadings,
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 60_000,
      "Card B payment activity": 40_000,
    },
  },
  {
    id: "L-155",
    question: "YR-4: as L-154, entered in the other order",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 100_000 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 1 },
    ],
    readings: twoCardReadings,
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 60_000,
      "Card B payment activity": 40_000,
    },
  },
  {
    id: "L-156",
    question: "YR-4: two cards on one date, the smaller purchase entered first",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 100_000 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
    ],
    readings: twoCardReadings,
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 20_000,
      "Card B payment activity": 80_000,
    },
  },
  {
    id: "L-157",
    question: "YR-4: two cards on one date, the larger purchase entered first",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 100_000 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 5 },
    ],
    readings: twoCardReadings,
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 20_000,
      "Card B payment activity": 80_000,
    },
  },
  {
    id: "L-158",
    question: "YR-4: one card's purchases on both sides of the other's",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 90_000 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 5 },
    ],
    readings: twoCardReadings,
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -60_000,
      "Card A payment activity": 50_000,
      "Card B payment activity": 40_000,
    },
  },
  {
    id: "L-159",
    question: "YR-4: equal purchases on one date, Card A's entered first",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 60_000 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // No fixed verdict: the lower YNAB id is funded first, and those are random (register L-159).
    expected: "pending",
  },
  {
    id: "L-160",
    question: "YR-4: equal purchases on one date, Card B's entered first",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 60_000 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // No fixed verdict: the lower YNAB id is funded first, and those are random (register L-159).
    expected: "pending",
  },
  {
    id: "L-161",
    question: "YR-4: a refund later than both purchases",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -80_000,
      "Card A payment activity": 50_000,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-162",
    question: "YR-4: cash spending dated between the cards' purchases",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 100_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 1 },
      { kind: "transaction", account: "checking", amount: -60_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -80_000,
      "Card A payment activity": 40_000,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -100_000,
    },
  },
  {
    id: "L-163",
    question: "YR-4: one card in credit, short of money on two dates",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, transferTo: "cardA", day: 1 },
      { kind: "assign", category: "P", amount: 40_000 },
      { kind: "transaction", account: "cardA", amount: -60_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -60_000,
      "Card A payment activity": -50_000,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-164",
    question: "YR-4: a refund dated before the other card's purchase",
    categories: ["P", "Q"],
    steps: [
      { kind: "assign", category: "Q", amount: 100_000 },
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardB", amount: -100_000, category: "Q", day: 1 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 2 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -80_000,
      "Card A payment activity": 80_000,
      "Card B payment activity": 70_000,
      "next Ready to Assign delta": -150_000,
    },
  },
  {
    id: "L-165",
    question: "YR-4: a refund to cash later than both purchases",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "checking", amount: 30_000, category: "P", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -80_000,
      "Card A payment activity": 80_000,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-166",
    question: "YR-4: a refund on the card whose purchases stand on both sides of the other's",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 40_000,
      "Card B payment activity": 10_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-167",
    question: "YR-4: as L-166, the refund dated after the card's first purchase",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 2 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -40_000,
      "Card A payment activity": 40_000,
      "Card B payment activity": 10_000,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-168",
    question: "YR-4: three equal purchases on one date, entered A, B, A",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 70_000 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: -50_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // No fixed verdict, as L-159.
    expected: "pending",
  },
  {
    id: "L-169",
    question: "YR-4: a refund cancels its card's earliest purchase, not the largest",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 60_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -50_000, category: "P", day: 2 },
      { kind: "transaction", account: "cardB", amount: -60_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: 20_000, category: "P", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings; predicted before it ran.
    expected: {
      "P available": -50_000,
      "Card A payment activity": 50_000,
      "Card B payment activity": 10_000,
      "next Ready to Assign delta": -60_000,
    },
  },
  {
    id: "L-170",
    question: "YR-4: a refund on the date of its card's purchase, after the other card's",
    categories: ["P"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings; predicted before it ran.
    expected: {
      "P available": -80_000,
      "Card A payment activity": 50_000,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-171",
    question: "YR-4: a refund larger than its card's earlier purchase in the category",
    categories: ["P", "Q"],
    steps: [
      { kind: "assign", category: "Q", amount: 100_000 },
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardB", amount: -100_000, category: "Q", day: 1 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 2 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings; predicted before it ran.
    expected: {
      "P available": -100_000,
      "Card A payment activity": 60_000,
      "Card B payment activity": 90_000,
      "next Ready to Assign delta": -150_000,
    },
  },
  {
    id: "L-172",
    question: "YR-4: a refund where cash spending took all the money",
    categories: ["P"],
    steps: [
      { kind: "transaction", account: "checking", amount: -50_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardA", amount: -40_000, category: "P", day: 2 },
      { kind: "transaction", account: "cardB", amount: -40_000, category: "P", day: 3 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "P", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -100_000,
      "Card A payment activity": 0,
      "Card B payment activity": 0,
      "next Ready to Assign delta": -50_000,
    },
  },
  {
    id: "L-173",
    question: "YR-4: a refund in another category",
    categories: ["P", "Q"],
    steps: [
      { kind: "assign", category: "P", amount: 50_000 },
      { kind: "transaction", account: "cardA", amount: -80_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -80_000, category: "P", day: 5 },
      { kind: "transaction", account: "cardB", amount: 30_000, category: "Q", day: 9 },
    ],
    readings: [
      ...twoCardReadings,
      { label: "next Ready to Assign delta", kind: "readyToAssignDelta", month: "next" },
    ],
    // Observed 2026-12-22, isolated run, two agreeing readings.
    expected: {
      "P available": -110_000,
      "Card A payment activity": 50_000,
      "Card B payment activity": -30_000,
      "next Ready to Assign delta": -80_000,
    },
  },
  {
    id: "L-187",
    question: "C-7: a card pays another card on the date of its purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: -7_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: {
      "Ready to Assign delta": -20_000,
      "Card A payment activity": 0,
      "Card B payment activity": 20_000,
    },
  },
  {
    id: "L-188",
    question: "C-7: a card pays another card beyond that date's purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: -25_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: {
      "Ready to Assign delta": -15_000,
      "Card A payment activity": 0,
      "Card B payment activity": 20_000,
    },
  },
  {
    id: "L-189",
    question: "C-7: tracking then checking pay a card beyond one date's purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "tracking", amount: -15_000, transferTo: "cardB" },
      { kind: "transaction", account: "checking", amount: -15_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Equal payments follow YNAB's ids, so a rerun can differ, as L-190's did (register C-7).
    expected: "pending",
  },
  {
    id: "L-190",
    question: "C-7: checking then tracking pay a card beyond one date's purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "checking", amount: -15_000, transferTo: "cardB" },
      { kind: "transaction", account: "tracking", amount: -15_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Equal payments follow YNAB's ids, so a rerun can differ, as L-190's did (register C-7).
    expected: "pending",
  },
  {
    id: "L-191",
    question: "C-7: tracking then another card pay a card beyond one date's purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "tracking", amount: -15_000, transferTo: "cardB" },
      { kind: "transaction", account: "cardA", amount: -15_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Equal payments follow YNAB's ids, so a rerun can differ, as L-190's did (register C-7).
    expected: "pending",
  },
  {
    id: "L-192",
    question: "C-7: another card then tracking pay a card beyond one date's purchase",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: -15_000, transferTo: "cardB" },
      { kind: "transaction", account: "tracking", amount: -15_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Equal payments follow YNAB's ids, so a rerun can differ, as L-190's did (register C-7).
    expected: "pending",
  },
  {
    id: "L-193",
    question: "C-7: a card is paid, then pays another card, on one date",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "checking", amount: -10_000, transferTo: "cardA" },
      { kind: "transaction", account: "cardA", amount: -10_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: {
      "Ready to Assign delta": -20_000,
      "Card A payment activity": -10_000,
      "Card B payment activity": 20_000,
    },
  },
  {
    id: "L-194",
    question: "C-7: a card pays another card, then is paid, on one date",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "cardA", amount: -10_000, transferTo: "cardB" },
      { kind: "transaction", account: "checking", amount: -10_000, transferTo: "cardA" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card A payment activity",
        kind: "paymentCategory",
        card: "cardA",
        month: "this",
        field: "activity",
      },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: {
      "Ready to Assign delta": -20_000,
      "Card A payment activity": -10_000,
      "Card B payment activity": 20_000,
    },
  },
  {
    id: "L-195",
    question: "C-7: tracking 18 then checking 12 on the date of a purchase of 20",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "tracking", amount: -18_000, transferTo: "cardB" },
      { kind: "transaction", account: "checking", amount: -12_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": -20_000, "Card B payment activity": 0 },
  },
  {
    id: "L-196",
    question: "C-7: checking 12 then tracking 18 on the date of a purchase of 20",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "checking", amount: -12_000, transferTo: "cardB" },
      { kind: "transaction", account: "tracking", amount: -18_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": -20_000, "Card B payment activity": 0 },
  },
  {
    id: "L-197",
    question: "C-7: tracking 12 then checking 18 on the date of a purchase of 20",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "tracking", amount: -12_000, transferTo: "cardB" },
      { kind: "transaction", account: "checking", amount: -18_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": -10_000, "Card B payment activity": -10_000 },
  },
  {
    id: "L-198",
    question: "C-7: checking 18 then tracking 12 on the date of a purchase of 20",
    categories: ["X"],
    steps: [
      { kind: "assign", category: "X", amount: 20_000 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X" },
      { kind: "transaction", account: "checking", amount: -18_000, transferTo: "cardB" },
      { kind: "transaction", account: "tracking", amount: -12_000, transferTo: "cardB" },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": -10_000, "Card B payment activity": -10_000 },
  },
  {
    id: "L-199",
    question: "C-7: a card with 10 of credit sends 8 to a card and 12 to checking on one date",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 10_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -8_000, transferTo: "cardB", day: 5 },
      { kind: "transaction", account: "cardA", amount: -12_000, transferTo: "checking", day: 5 },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": 2_000, "Card B payment activity": 0 },
  },
  {
    id: "L-200",
    question: "C-7: a card with 10 of credit sends 12 to a card and 8 to checking on one date",
    categories: ["P", "X"],
    steps: [
      { kind: "transaction", account: "cardA", amount: 10_000, category: "P", day: 1 },
      { kind: "transaction", account: "cardB", amount: -20_000, category: "X", day: 1 },
      { kind: "transaction", account: "cardA", amount: -8_000, transferTo: "checking", day: 5 },
      { kind: "transaction", account: "cardA", amount: -12_000, transferTo: "cardB", day: 5 },
    ],
    readings: [
      { label: "Ready to Assign delta", kind: "readyToAssignDelta", month: "this" },
      {
        label: "Card B payment activity",
        kind: "paymentCategory",
        card: "cardB",
        month: "this",
        field: "activity",
      },
    ],
    // Observed 2026-12-22, one run.
    expected: { "Ready to Assign delta": 8_000, "Card B payment activity": -10_000 },
  },
];

// Feature 002's questions (research R12). Amounts are synthetic; categories are created as
// "<id> <name>" in group "Lab scenarios", and every entry carries the memo "lab: <id>".
export const webRecipes: readonly WebRecipe[] = [
  {
    id: "L-80",
    question: "R5: a yearly schedule anchored on 29 February, and a monthly one on the 31st",
    steps: [
      "In the Lab plan, create a yearly scheduled outflow of 1.00 from Lab Checking dated 2028-02-29 and a monthly one dated 2027-01-31",
      "Enter the yearly one now (Enter Now) four times and the monthly one twice, reading the next date after each",
    ],
    readings: [
      "yearly next dates",
      "monthly next dates",
      "entered transaction's date, state and approval",
    ],
    hypothesis:
      "every step clamps the anchor day to the month's end: yearly 2029-02-28, 2030-02-28, 2031-02-28, 2032-02-29; monthly 2027-02-28, 2027-03-31; Enter Now dates today, approved (client code, R5, R6)",
    expected: {
      "yearly next dates": "2029-02-28, 2030-02-28, 2031-02-28, 2032-02-28",
      "monthly next dates": "2027-02-28, 2027-03-31",
      "entered transaction's date, state and approval": "today, uncleared, approved",
    },
  },
  {
    id: "L-81",
    question: "R6: does an occurrence YNAB enters on its date count while awaiting approval?",
    steps: [
      "In the Lab plan, assign 50.00 to category T",
      "Create a scheduled outflow of 25.00 from Lab Checking in T, monthly, dated today",
      "Wait until YNAB enters it, without approving it",
    ],
    readings: [
      "entered transaction's approval state",
      "T activity this month",
      "T available this month",
    ],
    hypothesis: "awaiting approval, and it counts: activity -25.00, available 25.00 (L-10)",
    expected: {
      "entered transaction's approval state": "awaiting approval, uncleared",
      "T activity this month": "-25.00",
      "T available this month": "25.00",
    },
  },
  {
    id: "L-82",
    question: "R10: a credit card reconciled with a difference",
    steps: [
      "In the Lab plan, assign 40.00 to category K and enter a cleared outflow of 40.00 on Lab Card A in K",
      "Reconcile Lab Card A against a bank balance of -50.00 and accept the adjustment",
      "Reconcile Lab Card B, which holds only a zero starting balance dated today, against -5.00, then against 0",
    ],
    readings: [
      "adjustment's amount and category",
      "Lab Card A payment category available change",
      "Ready to Assign change this month",
      "Lab Card B entries",
      "Ready to Assign change after Lab Card B",
    ],
    hypothesis:
      "conflict: no category and no Ready to Assign change (support article) vs Ready to Assign -10.00 (client code)",
    expected: {
      "adjustment's amount and category": "-10.00, Ready to Assign",
      "Lab Card A payment category available change": "0",
      "Ready to Assign change this month": "0",
      "Lab Card B entries":
        "the starting balance amended to -5.00, then a +5.00 adjustment to Ready to Assign",
      "Ready to Assign change after Lab Card B": "0 this month and next",
    },
  },
  {
    id: "L-83",
    question: "R10: reconciling twice in a day, uncleared entries, and the adjustment's payee",
    steps: [
      "In the Lab plan, enter a cleared inflow of 20.00 and an uncleared outflow of 3.00 on Lab Checking",
      "Reconcile Lab Checking against its cleared balance plus 5.00 and accept the adjustment",
      "Reconcile it again the same day against the same bank balance",
    ],
    readings: [
      "adjustments after the second run",
      "the uncleared outflow's state",
      "the adjustment's payee name",
    ],
    hypothesis:
      "one adjustment of 5.00; the outflow stays uncleared; payee 'Reconciliation Balance Adjustment' (client code)",
    expected: {
      "adjustments after the second run": "one, +5.00 to Ready to Assign, reconciled",
      "the uncleared outflow's state": "uncleared",
      "the adjustment's payee name":
        "Reconciliation Balance Adjustment, memo 'Entered automatically by YNAB'",
    },
  },
  {
    id: "L-84",
    question: "R9: a loan's monthly interest and escrow estimates and what Update Balance writes",
    steps: [
      "In the Lab plan, create a personal loan Lab Loan 84 today owing 10,000.00 at 12%, minimum payment 300.00",
      "Read its balance through the API, transfer 300.00 to it from Lab Checking, read the loan view's interest and the API's balances, then transfer 200.00 and read again",
      "Update Balance and answer that the balance shown is right",
      "On Lab Mortgage (1,000.00 owed) set 6% and an escrow of 20.00, then transfer 100.00 to it and read the view",
    ],
    readings: [
      "interest estimate before a payment",
      "interest estimate after each payment",
      "API balance and cleared balance after the first payment",
      "entries Update Balance wrote: count, amount, date and state",
      "mortgage interest and escrow after its payment",
      "payoff months shown",
    ],
    hypothesis:
      "none in the loan's first month (support article); 100.00 a month on 10,000.00 at 12%; Update Balance writes one interest entry of -100.00, reconciled (R9)",
    expected: {
      "interest estimate before a payment": "none",
      "interest estimate after each payment": "100.00, then 100.00",
      "API balance and cleared balance after the first payment": "-9,800.00 and -10,000.00",
      "entries Update Balance wrote: count, amount, date and state":
        "every entry reconciled; the view shows -100.00 interest reconciled; only the API's full-plan read returns it, not its lists (C-12, L-204)",
      "mortgage interest and escrow after its payment": "5.00 and 20.00; API balance -925.00",
      "payoff months shown": "40 at 9,800.00, 39 at 9,600.00; mortgage 13",
    },
  },
  {
    id: "L-85",
    question: "R2: does editing a target keep its creation month?",
    steps: [
      "In the Lab plan, give category R a monthly 'refill up to' target of 100.00 this month and read goal_creation_month through the API",
      "Next month, change only its amount to 120.00 and read goal_creation_month, and this month's goal_under_funded",
      "The month after, change only its day to the 15th and read goal_creation_month again",
    ],
    readings: [
      "creation month at creation",
      "creation month after the amount edit",
      "this month's underfunded after the amount edit",
      "creation month after the day edit",
    ],
    hypothesis:
      "the amount edit resets it to the viewed month; a day-only edit keeps it (R2, client code)",
    expected: {
      "creation month at creation": "this month",
      "creation month after the amount edit": "next month",
      "this month's underfunded after the amount edit":
        "none (not valid before its creation month)",
      "creation month after the day edit": "next month (kept)",
    },
  },
  {
    id: "L-86",
    question: "R6: which dates the web app accepts for a scheduled transaction",
    steps: [
      "In the Lab plan, open a new transaction on Lab Checking and type dates far in the past and future",
      "Create schedules through the API a week and a day back, a week back, five years ahead and a day beyond",
    ],
    readings: [
      "earliest date accepted",
      "latest date accepted",
      "what a refused date shows",
      "API range",
    ],
    hypothesis: "2000-01-01 to ten years ahead (client code)",
    expected: {
      "earliest date accepted": "2000-01-01 (an earlier date resets to today)",
      "latest date accepted": "ten years after today",
      "what a refused date shows": "nothing: a later date is saved as a transaction dated today",
      "API range": "one week back to five years ahead; outside, 400 with its reason",
    },
  },
  {
    id: "L-87",
    question: "R4: a snoozed target's underfunded figure",
    steps: [
      "In the Lab plan, give category S a monthly 'refill up to' target of 100.00 and overspend it by 20.00",
      "Snooze the target for this month, then read the category through the API",
    ],
    readings: [
      "goal_under_funded",
      "month's underfunded total offered by auto-assign",
      "S available",
    ],
    hypothesis:
      "goal_under_funded 0 for the target part; underfunded offers 20.00 for the overspending (client)",
    expected: {
      goal_under_funded: "100.00 (the API keeps the target part)",
      "month's underfunded total offered by auto-assign": "20.00 for S",
      "S available": "-20.00",
    },
  },
  {
    id: "L-88",
    question: "R3: a refill target on an overspent category",
    steps: [
      "In the Lab plan, give category R a monthly 'refill up to' target of 100.00 and overspend it by 30.00",
      "Read the category through the API and the target's need in the web app",
    ],
    readings: ["goal_under_funded", "need shown in the web app"],
    hypothesis: "100.00: a negative available is not carried into the need (level A)",
    expected: {
      goal_under_funded: "100.00",
      "need shown in the web app": "100.00",
    },
  },
  {
    id: "L-89",
    question: "R9: a loan's rate changed during the month",
    steps: [
      "In the Lab plan, on Lab Loan 84 from L-84, Update Balance, answer that the balance is wrong, give 9,650.00 and a new rate of 24% kept going forward",
      "Read the account's debt_interest_rates and transactions through the API and the loan view's interest for this month",
    ],
    readings: [
      "key of the new rate entry",
      "interest for this month",
      "adjustment written",
      "balance after the update",
    ],
    hypothesis:
      "the new rate takes effect from the month's first day, so this month's estimate uses 24% (client code)",
    expected: {
      "key of the new rate entry": "the month's first day, replacing that month's rate",
      "interest for this month": "100.00, already reconciled at 12%",
      "adjustment written": "+50.00, balance adjustment, no category, reconciled",
      "balance after the update": "-9,550.00, not the -9,650.00 typed",
    },
  },
  {
    id: "L-90",
    question:
      "R7: every auto-assign option, underfunded's order and its partial last entry (SC-006)",
    steps: [
      "In the Lab plan, on a day before the month's 25th: give A a monthly 'set aside another' target of 100.00 due tomorrow and B one of 200.00 due in five days; schedule a 50.00 outflow in D in three days; keep L-87's S, L-88's R and L-9's U overspent",
      "Assign to a holding category until 400.00 is left in Ready to Assign, run Auto-Assign → Underfunded for the whole month and read every category's assigned",
      "Next month, select K (40.00 assigned and spent this month) and T (50.00 assigned, 28.00 spent, a 25.00 schedule) and read each option's amount",
    ],
    readings: [
      "underfunded: assigned to A, B, D, S, R, U and the cards",
      "assigned last month",
      "spent last month",
      "average assigned",
      "average spent",
      "reset available",
      "reset assigned",
    ],
    hypothesis:
      "S, R and U first (overspent), then by date A 100.00, D 50.00 and B the remaining 170.00; the cards last, so nothing; the other options as R7 states (client code)",
    expected: {
      "underfunded: assigned to A, B, D, S, R, U and the cards":
        "A 100.00, B 170.00, D 50.00, S 20.00, R 30.00, U 30.00, cards 0",
      "assigned last month": "K 40.00, T 50.00",
      "spent last month": "K 40.00, T 28.00",
      "average assigned": "K 40.00, T 50.00",
      "average spent": "K 40.00, T 28.00",
      "reset available":
        "the button shows the resulting available, 0; applied on T it set assigned to -22.00, available 0 (undone)",
      "reset assigned": "0 for both",
    },
  },
  {
    id: "L-91",
    question:
      "R2, R3: a weekly target's creation date and the weekdays its creation month counts (US1-AS3, YR-44)",
    steps: [
      "In the Lab plan, on a Saturday mid-month, give W a weekly 'set aside another' target of 10.00 every Monday in the current month",
      "Read W's need in the web app, and goal_under_funded and goal_creation_month through the API for this month and next",
    ],
    readings: ["need this month", "underfunded next month", "goal_creation_month"],
    hypothesis:
      "client code (calculateGoalWeeksInMonth, determineNewGoalCreatedOn): only the Mondays from the creation date on, and the creation date is today",
    expected: {
      "need this month": "30.00 on 2026-12-12: Mondays 14, 21 and 28, not the 7th",
      "underfunded next month": "40.00, four Mondays",
      goal_creation_month: "2026-12-12; monthly targets created the same month read 2026-12-01",
    },
  },
  {
    id: "L-92",
    question:
      "R3: a card's monthly amount and its pay-off by a date, and the target a card's pay-off uses (US1-AS7)",
    steps: [
      "In the Lab plan, give Lab Card C (owing 200.00, its payment category holding nothing) a 'Pay Off Balance by Date' target for April next year",
      "Give Lab Card A (owing 50.00, its payment category holding 40.00, nothing assigned) a 'Pay Specific Amount Monthly' target of 30.00",
      "Read both in the web app, and their goal fields through the API for this month and next",
    ],
    readings: ["Card C's pay-off", "Card A's monthly amount"],
    hypothesis:
      "R3: the pay-off targets the card's debt (200.00 over five months, 40.00); the monthly amount counts only what is assigned, whatever the card holds",
    expected: {
      "Card C's pay-off":
        "goal_target 0; December: months 5, underfunded 40.00, left 200.00, funded 0, 0%; January: months 4, underfunded 50.00",
      "Card A's monthly amount":
        "MF 30.00: underfunded 30.00, left 30.00, funded 0, 0%, though the category holds 40.00",
    },
  },
  {
    id: "L-93",
    question:
      "R3: whether a dated 'set aside another' target carries its funding within a period, and the frequency a target that does not repeat is stored with (US1 open items)",
    steps: [
      "In the Lab plan, give L-93 Y a yearly 'set aside another' 600 target due next November and assign 50 to it this month",
      "Give L-93 N a custom 'set aside' 120 target due the first of next month, not repeating, nothing assigned",
      "Read both through the API for this month and the next two",
    ],
    readings: ["L-93 Y's set aside", "L-93 N's no repeat"],
    hypothesis:
      "goals.py: set aside another carries nothing, so January asks 54.55 of the 600; a target that does not repeat has frequency 1",
    expected: {
      "L-93 Y's set aside":
        "December: 12 months, funded 50, left 550, 8%, underfunded 0; January: 11 months, funded 50, left 550, underfunded 50.00; February: 10 months, underfunded 55.00; the web app's January asks 50.00 to stay on track",
      "L-93 N's no repeat": "cadence 0, frequency null, 2 months, underfunded 60.00",
    },
  },
  {
    id: "L-94",
    question:
      "R3's re-check: whether a person may enter a transfer from a budget account to a tracking account without a category (feature 001's FR-015 refused it)",
    steps: [
      "In the Lab plan's checking register, add a 1.00 outflow to the tracking account with the category left empty, memo 'lab: L-94 no category'",
      "If the payee's last category fills in, clear it and save again",
      "Read both sides through the API",
    ],
    readings: ["the uncategorised transfer"],
    hypothesis: "feature 001's FR-015: the web app refuses it without a category",
    expected: {
      "the uncategorised transfer":
        "saved, shown 'This needs a category', both sides stored with no category (Uncategorized)",
    },
  },
  {
    id: "L-95",
    question:
      "R3: whether a first period longer than one cadence step spreads over all its months, whether a new period starts from nothing, and what a target asks past its due date",
    steps: [
      "In the Lab plan, give L-95 A a custom 'set aside' 100 target every 2 months due the last day of this month, and assign 100 to it this month",
      "Give L-95 B a custom 'set aside' 100 target every 2 months due the last day of the third month ahead, nothing assigned",
      "Read both through the API for this month and the next; read L-93 N in the web app the month after its due date",
    ],
    readings: ["L-95 A's new period", "L-95 B's first period", "L-93 N past due"],
    hypothesis:
      "R3: a first period runs from creation to the first due date; a new period starts from nothing; past the due date a target asks nothing",
    expected: {
      "L-95 A's new period":
        "this month: 1 month, funded 100, 100%; next month: 2 months, underfunded 50.00, funded 0, left 100.00, 0%",
      "L-95 B's first period":
        "this month: 4 months, underfunded 25.00; next month: 3 months, underfunded 33.34, funded 0, left 100.00",
      "L-93 N past due":
        "no amount needed; target 120.00, assigned so far 0, to go 120.00, 0%; the API serves no month past next month",
    },
  },
  {
    id: "L-96",
    question:
      "R4: whether the month's total of targets ('Cost to Be Me') matches YNAB's for the whole Lab plan, this month and next",
    steps: [
      "In the Lab plan, read the web app's Cost to Be Me in the plan summary for the current month, with its note on next month",
      "Compute ours from the migrated Lab plan with each category's target as the API publishes it",
    ],
    readings: ["this month's total", "next month's total"],
    hypothesis:
      "R4: a weekly target counts its amount once for each of its weekdays in the month, any other its need this month",
    expected: {
      "this month's total":
        "745.00 in the web app; ours 735.00 counting a weekly target only from its creation day (10 every Monday, created on the 12th: 30), 745.00 counting all four Mondays",
      "next month's total": "893.34 in both",
    },
  },
  {
    id: "L-97",
    question:
      "R10: what a reconciliation adjustment does on a card in credit (L-82 tested only cards in debt)",
    steps: [
      "In the Lab plan, add a cleared 20.00 inflow to Ready to Assign on Lab Card B, which owes nothing, memo 'lab: L-97 card in credit'",
      "Reconcile Lab Card B in the web app: answer No, enter 25 as the bank balance, and create the adjustment",
      "Read the adjustment and Ready to Assign this month and next through the API, before and after",
    ],
    readings: ["the bank figure", "the adjustment", "Ready to Assign"],
    hypothesis:
      "R10: the adjustment goes to Ready to Assign and moves it by YR-8's rules, so on a card in credit it is income",
    expected: {
      "the bank figure":
        "25 read as 25 in credit: 'cleared balance in YNAB is 5.00 lower than your actual account'",
      "the adjustment":
        "+5.00 'Reconciliation Balance Adjustment', category Ready to Assign, reconciled, memo 'Entered automatically by YNAB'",
      "Ready to Assign":
        "this month 20.00 to 25.00, next month −589.00 to −584.00; ours, from the migrated plan, 25.00 and −584.00",
    },
  },
  {
    id: "L-98",
    question:
      "R5: what an edit does to a schedule's anchor (`date_first`) once the schedule has advanced",
    steps: [
      "In the Lab plan, create through the API a monthly 1.00 outflow on Lab Checking dated the 31st of next month, memo 'lab: L-98 probe'",
      "In the web app, Enter Now once, then edit only its memo; read date_first and date_next",
      "Edit only its date to the 10th of the month after next; read again",
      "Enter Now once more, then change only Repeat to Every other month; read again",
      "Enter Now once more, then change only its outflow to 3.00; read again; delete the schedule and its entered transactions",
    ],
    readings: ["memo edit", "date edit", "frequency edit", "amount edit"],
    hypothesis:
      "the analysis's model: YNAB stores one `date`, the anchor, and every edit resends it",
    expected: {
      "memo edit": "first 2027-01-31, next 2027-02-28: the anchor kept",
      "date edit": "first and next 2027-02-10: the new date becomes the anchor",
      "frequency edit": "first 2027-02-10, next 2027-03-10 became first and next 2027-03-10",
      "amount edit": "first 2027-03-10, next 2027-05-10: the anchor kept",
    },
  },
  {
    id: "L-99",
    question: "R5: the days of a twice-a-month schedule anchored after the 15th",
    steps: [
      "In the Lab plan, create through the API two twice-a-month 1.00 outflows on Lab Checking, dated the 20th (A) and the 31st (B) of this month, memos 'lab: L-99 probe A' and 'lab: L-99 probe B'",
      "In the web app, Enter Now each once; read each date_next; delete both schedules and their entries",
    ],
    readings: ["A next", "B next"],
    hypothesis:
      "YNAB's client: an anchor after the 15th runs 15 days before it and on it, the later day clamped",
    expected: {
      "A next": "the 5th of next month (the analysis's anchor + 15 gives this month's 31st)",
      "B next": "the 16th of next month (the analysis's gives next month's 31st)",
    },
  },
  {
    id: "L-100",
    question:
      "R5, R6: upcoming for a one-off, a hidden category and a closed account; an entry's state",
    steps: [
      "In the Lab plan, create through the API a cash account and a checking account, and categories L-100 U, H, C and E in Lab scenarios",
      "Create schedules: U1 one-off -1.00 next week in U, U2 monthly -2.00 next week in H, U3 monthly -3.00 next week in C on the checking account; memos 'lab: L-100 U1' and so on",
      "In the web app, hide H; give the checking account a net-zero cleared pair and close it; read each category's upcoming in its inspector",
      "Create monthly -1.00 schedules dated today: E1 in the cash account in E, E2 on Lab Loan, E3 in H, E4 on the closed account; reload the web app and read the entries through the API",
    ],
    readings: ["U1", "U2", "U3", "E1", "E2", "E3", "E4"],
    hypothesis:
      "Upcoming reads the schedule, so all three count; the client code gives each entry's state",
    expected: {
      U1: "-1.00 upcoming (C-13 settled: counts)",
      U2: "-2.00 upcoming while hidden (C-14 settled: counts)",
      U3: "-3.00 upcoming before the close, none after (C-14 settled: does not count)",
      E1: "cleared, awaiting approval, category kept",
      E2: "uncleared, approved",
      E3: "uncleared, awaiting approval, uncategorized",
      E4: "refused by the API: account is invalid",
    },
  },
  {
    id: "L-101",
    question: "R13: the web app's breakdown lines against ours, card income and payments included",
    steps: [
      "In the Lab plan, migrate it and compute December's Ready to Assign breakdown and the available breakdowns of L-82 K and Lab Card A's payment category",
      "In the web app, open December's Ready to Assign breakdown and the inspectors of L-82 K and Lab Card A",
      "Through the API, add +10.00 filed to Ready to Assign on Lab Card C (in debt) and on Lab Loan, memo 'lab: L-101 probe'; reload and read the breakdown; delete both",
    ],
    readings: ["R", "K", "A", "P"],
    hypothesis:
      "Income through a card is its own line, inflow from debt accounts; a payment category shows its activity as one line",
    expected: {
      R: "Ready to Assign inflows 1,050.00 (card income included), assigned -1,025.00, total 25.00; no debt-account line",
      K: "cash left over 0.00, assigned 40.00, cash spending 0.00, credit spending -40.00",
      A: "cash left over 0.00, assigned 0.00, funded spending 40.00, payments made 0.00",
      P: "neither probe changes Ready to Assign or any line",
    },
  },
  {
    id: "L-102",
    question:
      "R7, R8: which auto-assign options the web app offers, and their amounts with a history, overfunding and card payment categories",
    steps: [
      "In the Lab plan, read December's auto-assign options for the month, for L-90 B alone and for L-90 Hold alone",
      "Through the API, create L-102 P in Lab scenarios and assign it 30.00 in December (November is refused for it); assign L-90 Hold 60.00 in November, L-95 A 120.00 in December and Lab Card B's payment category 10.00 in December; add a -20.01 outflow on 2026-11-10 in Lab Checking to L-90 Hold and a 5.00 transfer on 2026-11-20 from Lab Checking to Lab Card A, memos 'lab: L-102 ...'",
      "In the web app, read December's options for the month, L-95 A and Lab Card A's payment category, and January's for L-90 Hold and Lab Card B's payment category",
    ],
    readings: ["M", "S", "O", "A", "H", "B", "N"],
    hypothesis:
      "Every option in client code shows, Upcoming untested; a card payment category's assigned figures are zero; averages round half away from zero",
    expected: {
      M: "December, the month: Underfunded 215.00, Assigned Last Month 60.00, Spent Last Month 20.01, Average Assigned 60.00, Average Spent 20.01, Reduce Overfunding 30.00, Reset Available Amounts 0.00, Reset Assigned Amounts 0.00; before the writes the same list without Reduce Overfunding",
      S: "L-90 B alone, with a target: Underfunded 30.00 and no Goal Target option; L-90 Hold alone, no target: no Underfunded",
      O: "L-95 A, 120.00 assigned against a target asking 100.00: Reduce Overfunding 20.00",
      A: "Lab Card A's payment category, December: Underfunded 30.00, Assigned Last Month 0.00, Paid Last Month 5.00, Average Assigned 0.00, Average Paid 5.00, no spent options",
      H: "L-90 Hold, January: Assigned Last Month 385.00, Spent Last Month 0.00, Average Assigned 222.50, Average Spent 10.01 (half away from zero; Math.round would give 10.00)",
      B: "Lab Card B's payment category, January: Assigned Last Month 10.00, Paid Last Month 0.00, Average Assigned 10.00, Average Paid 0.00, Reduce Overfunding 10.00",
      N: "the API refuses (404) an assignment in November to a category created on 2026-12-15",
    },
  },
  {
    id: "L-103",
    question:
      "R9: a loan estimate's basis (the month's opening balance or the balance before its first payment) and its rounding (half up or floor, at the currency's step or the milliunit)",
    steps: [
      "In the Lab plan's web app, add an unlinked Auto Loan 'Lab Loan R9': balance 10,000.50, rate 12%, monthly payment 500.00, no paired category",
      "Through the API, redate its Starting Balance entry to 2026-11-15; add a -1,000.00 entry on 2026-12-10 in Lab Loan R9 and a 500.00 transfer on 2026-12-15 from Lab Checking, memos 'lab: R9 ...'",
      "Through the API, read the loan's balance and its entries",
    ],
    readings: ["E", "D"],
    hypothesis:
      "The balance before the month's first payment, rounded half up to the currency's step (the active real plan's November estimate allows either basis and either rounding)",
    expected: {
      E: "the balance less the entries' sum, December's estimate: -100.01, the opening balance 10,000.50 x 12% / 12 = 100.005 rounded half up to the cent; the balance before the payment would give 110.01, floor 100.00",
      D: "the Starting Balance entry's debt type is charge",
    },
  },
  {
    id: "L-104",
    question:
      "R7: what a selection's Spent Last Month does to card payment categories, one of which paid last month (feature 002 owner's list)",
    steps: [
      "In the Lab plan, in December, with Lab Card A paid 5.00 in November and nothing assigned, and Lab Card B 10.00 assigned and nothing paid, read the month's Spent Last Month and Lab Card A's own options",
      "Select the Credit Card Payments group's three categories, apply Auto-Assign → Spent Last Month, read each assigned, then undo",
    ],
    readings: [
      "each card payment category's assigned",
      "the month's Spent Last Month",
      "Lab Card A's options",
    ],
    hypothesis:
      "R7: the client's HK sets every category in scope to its spent figure, zero for a card payment category",
    expected: {
      "each card payment category's assigned":
        "Card B 10.00 → 0.00, Card A 0.00 (not 5.00), Card C 0.00",
      "the month's Spent Last Month": "20.01, L-90 Hold's alone",
      "Lab Card A's options": "Paid Last Month 5.00 and Average Paid 5.00, no Spent Last Month",
    },
  },
  {
    id: "L-105",
    question:
      "R4: whether Cost to Be Me counts a visible category in a hidden group, which auto-assign skips (feature 002 owner's list)",
    steps: [
      "In the Lab plan, in December, read Cost to Be Me, its note on next month and the month's Underfunded",
      "Hide the group Lab scenarios, read the three again, then unhide it",
    ],
    readings: ["Cost to Be Me", "next month's total", "the month's Underfunded"],
    hypothesis:
      "R4: Cost to Be Me skips hidden categories only, so a hidden group's categories still count; auto-assign skips them",
    expected: {
      "Cost to Be Me": "745.00 shown and hidden",
      "next month's total": "893.34 shown and hidden",
      "the month's Underfunded": "215.00 shown, 70.00 hidden",
    },
  },
  {
    id: "L-106",
    question:
      "R4: the matching window, a tie between candidates, a split and a reconciled transaction",
    steps: [
      "In the Lab plan, enter by hand in Lab Checking, approved, memos 'lab: L-106 ...': A -10.06 dated today minus 10 days; B -11.06 dated today minus 11 days; C1 -12.06 dated today minus 3 days and C2 -12.06 dated today minus 1 day; S a split of -13.06 (two parts) dated today; R -14.06 dated today minus 2 days, then reconcile Lab Checking so R is reconciled",
      "Through the API, create imports dated today with import ids 'lab-L106-A' -10.06, 'lab-L106-B' -11.06, 'lab-L106-C' -12.06, 'lab-L106-S' -13.06 and 'lab-L106-R' -14.06",
      "Read each import through the API (matched_transaction_id) and in the register",
    ],
    readings: ["A", "B", "C", "S", "R"],
    hypothesis:
      "FR-004: within 10 days inclusive matches (A), 11 days does not (B); a tie goes to the closest date (C2); a split matches by its total (S); a reconciled transaction is no candidate (R)",
    // Observed 2026-12-20 through the API; every matched live row became cleared and awaited approval.
    expected: {
      A: "matched (10 days apart)",
      B: "not matched (11 days apart)",
      C: "matched C2, the closer date",
      S: "matched by its total",
      R: "matched, and stayed reconciled",
    },
  },
  {
    id: "L-107",
    question: "R4: what a match changes on the live row, and what unmatching restores",
    steps: [
      "In the Lab plan, enter by hand in Lab Checking, uncleared and approved, M1 -20.07 and M2 -21.07 dated today, memos 'lab: L-107 ...'",
      "Through the API, import 'lab-L107-1' -20.17 and 'lab-L107-2' -21.07 dated today; match the first by hand in the web app (different amounts)",
      "Read both live rows: amount, cleared, approved, import id",
      "Edit M1's memo; unmatch both in the web app; read every row again, the re-created imports included",
      "Import 'lab-L107-3' -22.07, approve it, enter M3 -22.07 by hand, match them by hand, unmatch and read",
    ],
    readings: ["match cleared", "unmatch live", "unmatch import", "after edit", "approved import"],
    hypothesis:
      "FR-005: the live row takes the bank's amount and cleared state; unmatching keeps it approved, restores its amount and cleared state unless edited, and re-creates the import as it was when matched",
    // Observed 2026-12-20; the imports went through the API, the match and unmatch in the web app.
    expected: {
      "match cleared":
        "a hand match keeps the entered row's cleared state and approval and takes the bank's amount; an API auto-match leaves it cleared and awaiting approval",
      "unmatch live": "the entered rows get back their prior amount, cleared state and approval",
      "unmatch import":
        "each import comes back as when matched: uncleared, its own amount and import id, awaiting approval",
      "after edit": "a cleared state edited after the match is reverted; a memo edit stays",
      "approved import": "an import approved before the hand match comes back approved",
    },
  },
  {
    id: "L-108",
    question: "R5, R15: IS against CONTAINS, rules after combining payees, case and accents",
    steps: [
      "In the Lab plan, create payees 'L-108 Alpha' with rule IS 'LAB108 SHOP' and 'L-108 Beta' with rule CONTAINS 'lab108', in Manage Payees",
      "Through the API, import 'LAB108 SHOP' and 'lab108 SHOP' (different import ids, -1.08 each) into Lab Checking; read their payees",
      "Combine L-108 Beta into L-108 Alpha; import 'xx LAB108 yy'; read its payee and the rules Manage Payees shows",
      "Add a rule CONTAINS 'café108' on Alpha; import 'CAFÉ108', 'cafe108' and 'cafe\u0301108' (decomposed); read their payees; import 'L-108 ALPHA' and read its payee",
    ],
    readings: ["IS vs CONTAINS", "after combine", "case", "accents", "decomposed", "name match"],
    hypothesis:
      "R5: the most recent matching rule wins; combining moves rules; matching folds case (NFC, lower-case) with accents significant; a payee's own name matches the same way",
    expected: {
      "IS vs CONTAINS":
        "an IS rule wins over any CONTAINS rule; of different CONTAINS operands, the first in folded order; of identical ones, the rule of the payee created most recently",
      "after combine":
        "the kept payee holds its own rules and the combined payee's, duplicates included",
      case: "case-insensitive, accented capitals included: 'CAFÉ108' matches 'café108'",
      accents: "significant: 'cafe108' does not match 'café108'",
      decomposed:
        "no normalisation: a decomposed 'café108' does not match, and its new payee keeps the decomposed name",
      "name match": "'L-108 ALPHA' resolves to the payee L-108 Alpha",
    },
  },
  {
    id: "L-109",
    question: "R6: what choosing a payee fills in, and which categories it suggests",
    steps: [
      "In the Lab plan, enter for payee 'L-109 Shop' in Lab Checking: -1.09 in L-90 B today minus 5 days; a split -2.09 (L-90 B and L-90 Hold) today minus 4 days; a transfer to Lab Savings with payee left as is today minus 3 days; +3.09 to Ready to Assign today minus 2 days; -4.09 uncategorised today minus 1 day; and, entered last, -5.09 in L-95 A dated today minus 10 days",
      "Start a new transaction in the web app and choose 'L-109 Shop'; read the amount, memo and category filled in, and the recent categories the category menu lists",
    ],
    readings: ["amount", "memo", "category", "recent list"],
    hypothesis:
      "FR-013: no amount or memo; the most recent category by date then entry order; Ready to Assign counted, uncategorised and transfers not, split parts counted; five distinct at most",
    expected: {
      amount: "not filled in; the web app offers no amount or memo auto-fill",
      memo: "not filled in",
      category:
        "the payee's stored default: the category of its transaction last entered or edited, whatever its date; Ready to Assign sets it, a split or an uncategorised entry does not; Manage Payees can fix it ('Always use my choice') or turn it off; a transaction created without a category through the API takes it",
      "recent list":
        "up to five other distinct categories used with the payee, Ready to Assign included, uncategorised left out; order open (date order once, frequency once)",
    },
  },
  {
    id: "L-110",
    question:
      "R7, R15: report averages over a partial month, Trends' inflow categories, the Credit Card Interest category",
    steps: [
      "In the Lab plan, open Reflect, Income v Expense, Last 3 Months; read a category's total and average",
      "Open Spending Trends for the same range; read the average and whether a category with more inflow than outflow is listed apart",
      "Through the API, enter interest charges of -1.10 on Lab Card A and Lab Card B, categorised in the web app to the Credit Card Interest category it offers; read whether one category or one per card exists, and list categories through the API",
    ],
    readings: [
      "IvE average",
      "Trends average",
      "Trends inflows",
      "interest categories",
      "API lists",
    ],
    hypothesis:
      "R7: average = total ÷ months in the range, the current month included, half away from zero; Trends lists no inflow categories apart; one hidden Credit Card Interest category per plan",
    expected: {
      "IvE average":
        "total ÷ the 3 months, the unfinished one included, to the cent (−35.00 → −11.67); uncategorised is a row of its own",
      "Trends average": "total ÷ 3 (250.62 → 83.54); uncategorised left out",
      "Trends inflows": "not listed apart: a month nets to −5.00",
      "interest categories":
        "one per plan, in the internal group, created on first use and shared by both cards; balance −2.20, not covered by the payment categories; left out of every report and the plan screen",
      "API lists": "nothing before the first charge; the category afterwards",
    },
  },
  {
    id: "L-111",
    question: "R7: Net Worth with a future-dated transaction and a closed account",
    steps: [
      "In the Lab plan, enter -1.11 in Lab Cash 100 dated next month, memo 'lab: L-111'; read Net Worth for this month and next",
      "Create account 'L-111 Closed' with 50.00, close it; read Net Worth for this month and for months before the close",
    ],
    readings: ["future", "closed"],
    hypothesis:
      "R7: a month counts the transactions dated in or before it; a closed account counts in the months it held a balance",
    // Observed 2026-12-20. The recipe first named Lab Savings, which the Lab plan lacks.
    expected: {
      future:
        "cannot exist: the API refuses a future date; the web app makes a future-dated entry a scheduled transaction",
      closed:
        "counted with its balance, zero once closed: closing recorded a −40.00 Manual Balance Adjustment to Ready to Assign, and net worth fell by 50.00; each account counts by its balance's sign",
    },
  },
  {
    id: "L-112",
    question: "R8: closing accounts that hold a balance",
    steps: [
      "In the Lab plan, create 'L-112 Checking' with 100.00, 'L-112 Card' with -40.00, 'L-112 Loan' (auto loan) with -500.00 and 'L-112 Asset' (tracking) with 70.00",
      "Close each in the web app; read through the API the adjustment it records: payee, category, debt type, cleared, amount, date; read Ready to Assign before and after",
    ],
    readings: ["checking", "card", "loan", "tracking", "Ready to Assign"],
    hypothesis:
      "R8: an adjustment of minus the balance, dated today, cleared, payee Manual Balance Adjustment; Ready to Assign on budget accounts of either sign; no category on loan or tracking, a loan's debt type balance adjustment",
    // Observed 2026-12-20. The API cannot create a loan, so L-112 Loan was added in the web app; each
    // account got a −1.00 outflow first, as the web app offers Close only then (L-111).
    expected: {
      checking:
        "−99.00, Manual Balance Adjustment, memo 'Closed Account', Ready to Assign, cleared, today",
      card: "+41.00, the same, Ready to Assign",
      loan: "+501.00, the same, no category, debt type balanceAdjustment",
      tracking: "−69.00, the same, no category",
      "Ready to Assign":
        "−37.16 → −136.16: the checking's −99.00; the card's +41.00 left it unchanged",
    },
  },
  {
    id: "L-113",
    question: "R8: replacing a liability tracking account with a loan account",
    steps: [
      "In the Lab plan, create tracking account 'L-113 Debt' (other liability) with -300.00",
      "Use the web app's option to replace it with a loan account; read the old account's name, state and balance, and the new account",
    ],
    readings: ["old name", "old state", "new account"],
    hypothesis: "R8: the old account is zeroed, closed and renamed with ' (Original)' appended",
    // Observed 2026-12-20.
    expected: {
      "old name": "L-113 Debt (Original)",
      "old state":
        "closed, zeroed by a +300.00 Manual Balance Adjustment, memo 'Closed Account', no category",
      "new account":
        "L-113 Debt, other debt, starting balance −300.00 dated today, paired with a category the step requires",
    },
  },
  {
    id: "L-114",
    question: "R9, R8: duplicating and moving transactions",
    steps: [
      "In the Lab plan, import 'lab-L114-1' -1.14 into Lab Checking, approve it, flag it red, reconcile it; duplicate it in the web app; read the copy",
      "Duplicate a transfer Lab Checking → Lab Cash 100 of 2.14, and a Lab Loan payment with its debt type; read the copies",
      "Move a reconciled transaction to Lab Cash 100; move the Lab Checking side of one transfer Lab Checking → Lab Cash 100 to Lab Card B, and of another into Lab Tracking; move a matched transaction; read each result or refusal",
    ],
    readings: [
      "imported copy",
      "transfer copy",
      "loan copy",
      "reconciled move",
      "transfer to third",
      "transfer into tracking",
      "matched move",
    ],
    hypothesis:
      "FR-015, FR-017: copies keep date, amount, payee, category, memo, flag, parts and debt type, start uncleared, approved, not imported; a reconciled move is refused; the other side is re-pointed; into tracking the other side needs a category; a matched one moves with its partner",
    expected: {
      "imported copy":
        "same date, amount, payee, category, memo and red flag; cleared (the original was reconciled), approved, no import id",
      "transfer copy":
        "a new transfer with both sides; the copied side keeps its cleared state, the other side in the cash account starts cleared",
      "loan copy": "a new transfer; the loan side keeps debt type payment, uncleared",
      "reconciled move": "moved, no refusal; still reconciled, import id kept",
      "transfer to third":
        "moved to the card; the other side re-pointed to it, cleared in the cash account",
      "transfer into tracking":
        "moved; the other side re-pointed, cleared, left uncategorised; nothing asked",
      "matched move":
        "moved with its partner, still matched; the menu offers no loan or closed account",
    },
  },
  {
    id: "L-115",
    question: "R10: undoing a manual assignment",
    steps: [
      "In the Lab plan, assign 11.50 to L-90 B in the web app, then undo it (Ctrl+Z or the undo button)",
      "Read Recent Moves for the month and L-90 B's assigned",
    ],
    readings: ["recent moves", "assigned"],
    hypothesis: "R10: the undo records a reversing move, so Recent Moves shows both",
    expected: {
      "recent moves":
        "the assignment's entry is gone after the undo, no reversing entry; redo lists it again",
      assigned: "back to its amount before, Ready to Assign with it",
    },
  },
  {
    id: "L-116",
    question: "R11: Fresh Start on the Lab plan, what is archived and what is carried",
    steps: [
      "In the Lab plan, with the owner's approval given at that moment, read its accounts (open and closed), hidden categories, targets, schedules, notes, payees, renaming rules and members",
      "Run Fresh Start in the web app",
      "Read the archived plan's name and the new plan's contents against the list above",
    ],
    readings: ["archive name", "accounts", "categories", "notes", "rules", "members"],
    hypothesis:
      "FR-019: the old plan renamed '<name> Archived on YYYY MM DD'; the new plan carries open accounts at 0.00, categories with their hidden state, targets, schedules, account and category notes, payees, rules and members; closed accounts not carried",
    expected: {
      "archive name":
        "the old plan, same id, renamed 'YNAB_V2 Lab (Archived on 2026-12-21)'; the new plan's name is typed by the person",
      accounts:
        "all 22 carried with new ids, the 7 closed still closed; 15 Starting Balance entries of 0.00, cleared, approved, dated today, one per open account, budget ones to Ready to Assign; loan terms kept",
      categories:
        "141 categories in 7 groups, new ids; L-120 W still hidden; targets and the category note kept; nothing assigned",
      notes: "Lab Checking's account note and Lab Card A's category note carried",
      rules:
        "renaming rules carried (L-108 Alpha IS 'LAB108 SHOP'); payees carried with no transactions behind them; the 4 schedules carried, Lab Closed 100's included",
      members: "not observed: the Lab plan has no members",
    },
    ownerApproval:
      "Fresh Start archives the Lab plan and creates a new one: the plan every other recipe uses changes for good",
  },
  {
    id: "L-117",
    question:
      "R3, R15: how an import arrives, a zero amount, a closed account, the cut-offs on the API path",
    steps: [
      "In the Lab plan, import through the API 'lab-L117-1' -1.17 into Lab Checking without cleared or approved; read both",
      "In the web app, import a synthetic OFX file with a 0.00 row; read whether it is created",
      "Through the API, import 'lab-L117-2' into a closed account; read the response",
      "Reconcile Lab Checking; import 'lab-L117-3' dated 10 days before the last reconciled transaction and 'lab-L117-4' dated before the starting balance; read whether each is created",
    ],
    readings: ["arrival", "zero row", "closed account", "before reconciled", "before start"],
    hypothesis:
      "FR-003, FR-006: cleared and awaiting approval; a zero row imported; a closed account refused; the API path applies neither cut-off",
    // Observed 2026-12-20: the API steps through the API, the file through the web app's File Import.
    expected: {
      arrival:
        "a file row: cleared, awaiting approval, title-cased payee; an API row without values: uncleared, awaiting approval",
      "zero row": "imported",
      "closed account": "created; the account stays closed",
      "before reconciled": "created (API path)",
      "before start": "created (API path)",
    },
  },
  {
    id: "L-118",
    question:
      "C-16 (R12): what fills the Ready to Assign breakdown's inflow from debt accounts line",
    steps: [
      "In the Lab plan, through the API, enter +1.18 to Ready to Assign on Lab Card C (in debt) and on Lab Loan, memos 'lab: L-118'",
      "Read the month's Ready to Assign breakdown in the web app; delete both",
      "Then, one at a time, a cash advance Lab Card C → Lab Checking, an overpayment of Lab Card B, and a draw from Lab Loan into Lab Checking filed to Ready to Assign; read the breakdown after each",
      "Pay Lab Card C from Lab Tracking, then from Lab Card A, then from Lab Checking; read its payment category's inspector after each; delete all",
    ],
    readings: ["card", "loan", "funded spending"],
    hypothesis: "C-16: income onto a debt account is shown on its own line",
    expected: {
      card: "income to Ready to Assign onto a card in debt changes no line and not Ready to Assign; a cash advance and a payment beyond what the card owes fill the Inflow from Debt Account line",
      loan: "income onto a loan is uncategorised and changes nothing; a draw from the loan into checking filed to Ready to Assign is on the inflows line",
      "funded spending":
        "activity less payments from non-card budget accounts; Payments Made counts every budget-account transfer in, another card's included; a tracking account's payment is in neither",
    },
  },
  {
    id: "L-119",
    question: "C-18 (R12): a weekly target repeating every 2 weeks",
    steps: [
      "In the Lab plan, give L-119 T a 50.00 weekly target repeating every 2 weeks on today's weekday",
      "Read its underfunded this month and next, and the auto-assign Underfunded preview",
    ],
    readings: ["this month", "next month", "preview"],
    hypothesis: "C-18: the target asks 50.00 once per two weeks, counted on its weekday",
    expected: {
      "this month":
        "cannot be read: the web app's weekly target takes only a weekday, its custom target repeats by months or years, and the API's weekly frequency takes no interval",
      "next month": "the same",
      preview: "the same",
    },
  },
  {
    id: "L-120",
    question: "C-19 (R12): a weekly target's partial week that does not divide on the step",
    steps: [
      "In the Lab plan, give L-120 W a 10.00 weekly target created mid-week, so its first week is partial",
      "Read its needed amount and underfunded",
    ],
    readings: ["needed", "underfunded"],
    hypothesis: "C-19: the partial amount rounds up to the currency's step",
    expected: {
      needed:
        "cannot arise: a partly covered week needs a weekly target every 2 or more weeks, which YNAB no longer lets anyone make (L-119)",
      underfunded: "the same",
    },
  },
  {
    id: "L-121",
    question: "SC-003 (R7): the four reports' figures in Reflect, for every preset range",
    steps: [
      "In the Lab plan, open Reflect; for each preset (this month, last 3, 6 and 12 months, year to date, last year, all dates) read Income v Expense, Spending Breakdown, Spending Trends and Net Worth",
      "Record each figure per category, group and month as the reconcile comparison reads it",
    ],
    readings: ["income v expense", "spending breakdown", "spending trends", "net worth"],
    hypothesis: "SC-003: ours equal YNAB's to the milliunit",
    expected: {
      "income v expense": "exported 2026-12-21 for the seven presets; T022 compares ours with them",
      "spending breakdown":
        "the same; its export adds the range's transactions and includes Uncategorized",
      "spending trends": "the same; its default selection leaves Uncategorized out (L-110)",
      "net worth": "the same, one row per account, closed and tracking accounts included",
    },
  },
  {
    id: "L-122",
    question:
      "SC-002 (R3, R4, T016): the same synthetic bank file and API batch imported in the Lab plan and in a plan migrated from it, field by field",
    steps: [
      "In the Lab plan, through the API, a checking account (1,000.00) with four entered outflows dated before today, one reconciled",
      "Read the plan; send an API batch of four rows with import ids, one matching an entered outflow, one flagged and categorised, one with no cleared or approved, one dated before the starting balance",
      "In the web app, File Import of a six-row OFX dated today: one matching within 10 days, one 11 days from its twin entry, two equal rows, one matching the reconciled entry, one dated before the starting balance",
      "Read the plan; migrate the first read, import the same rows with ours, compare with compareImports",
      "Re-send the matched API row; then File Import a second OFX with rows 4 and 3 days before the reconciled entry",
    ],
    readings: [
      "fields and matches",
      "api match",
      "starting date",
      "reconciled cut-off",
      "payee text",
    ],
    hypothesis:
      "SC-002: every imported field and match equal; the import id on the live row of every match (R4); file rows before the starting balance left out ([FBI])",
    expected: {
      "fields and matches":
        "date, amount, category, memo, cleared, approved, flag, import id, original text and match equal for every row",
      "api match":
        "the live row shows no import id, the partner keeps it: the re-send came back as a duplicate (YR-77)",
      "starting date": "a file row dated before the starting balance was imported (YR-77)",
      "reconciled cut-off": "4 days before the reconciled entry skipped, 3 days before imported",
      "payee text":
        'YNAB drops some letter-and-digit words from file rows\' text ("T016 FILE GROCER" → "File Grocer"); ours keeps them (C-22)',
    },
  },
  {
    id: "L-123",
    question:
      "R4 (T017 review): an occurrence after today, rejecting a pending match, and a minus-signed CSV outflow",
    steps: [
      "In the Lab plan, through the API, a monthly schedule of −7.77 next 5 days ahead in T016 Import; an API row of −7.77 dated today with an import id",
      "In the web app, File Import of a one-row OFX of −7.77 dated today",
      "Reject an API row's pending match from its match menu; re-send the row through the API",
      "File Import a CSV with Outflow and Inflow columns, one outflow written −4.44; read the preview, then cancel",
    ],
    readings: ["future occurrence", "reject a match", "signed outflow"],
    hypothesis:
      "the imports match the occurrence (R4); rejecting deletes the matched transaction; a signed outflow is an outflow",
    expected: {
      "future occurrence": "neither import matched it; the schedule stayed (YR-78)",
      "reject a match":
        "the import deleted and its id blocked, the entered transaction restored as before the match (YR-78)",
      "signed outflow":
        "an outflow of −4.44 previewed as an inflow of +4.44, as ours reads it (YR-78)",
    },
  },
  {
    id: "L-124",
    question:
      "R8 and R9 (owner's list of US4 and US5): schedules on and into a closed account, duplicating both sides of one transfer, and whether a person can rename the Starting Balance payee",
    steps: [
      "In the Lab plan, through the API, checking accounts L-124 Target and L-124 Own (0.00); a monthly schedule of −1.24 from Lab Checking into L-124 Target and one of −2.24 to a payee in L-124 Own, both next on the 28th; a −3.24 transfer from Lab Checking to L-124 Own dated today",
      "In the web app, close L-124 Target; Enter Now on Lab Checking's schedule into it",
      "In All Accounts, select both sides of the −3.24 transfer and Duplicate; then duplicate the Lab Checking side alone",
      "Close L-124 Own (holding 9.72); Enter Now on its own schedule",
      "Open Manage Payees from a payee picker and search for Starting Balance, then for Shop as a control",
    ],
    readings: [
      "schedule into a closed account",
      "closed account's schedule",
      "both sides",
      "starting balance payee",
    ],
    hypothesis:
      "[CLOSE]: a closed account's schedules wait and Enter Now still works; our duplicate gives each selected side a transfer of its own (YR-71, kept ours); the Starting Balance payee follows its role (FR-012)",
    expected: {
      "schedule into a closed account":
        "kept after the close; Enter Now entered the transfer today, its other side in the closed account, and moved the schedule to the next month",
      "closed account's schedule":
        "kept after the close (with its −9.72 Manual Balance Adjustment); Enter Now entered it today",
      "both sides":
        "one new transfer, not two; each copy's other side uncleared in a checking account, as a new entry there",
      "starting balance payee":
        "absent from Manage Payees (no row in any group, where Shop found nine): a person cannot rename, hide or combine it",
    },
  },
];

/**
 * What `pnpm ynab-lab [L-n ...]` runs: every API scenario, or those named. A web recipe or an
 * unknown id refuses the whole run, so that naming one never passes with nothing checked.
 */
export function selectScenarios(
  ids: readonly string[],
): { ok: true; scenarios: readonly Scenario[] } | { ok: false; refused: readonly string[] } {
  const known = new Set(scenarios.map((s) => s.id));
  const recipes = new Set(webRecipes.map((r) => r.id));
  const refused = ids
    .filter((id) => !known.has(id))
    .map((id) =>
      recipes.has(id)
        ? `${id} is a web-app recipe: it is done by hand in YNAB's web app, in the Lab plan`
        : `${id} is no lab scenario`,
    );
  if (refused.length > 0) return { ok: false, refused };
  const wanted = new Set(ids);
  return { ok: true, scenarios: scenarios.filter((s) => wanted.size === 0 || wanted.has(s.id)) };
}
