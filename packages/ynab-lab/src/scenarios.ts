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
];

// Feature 002's questions (research R12). Amounts are synthetic; categories are created as
// "<id> <name>" in group "Lab scenarios", and every entry carries the memo "lab: <id>".
export const webRecipes: readonly WebRecipe[] = [
  {
    id: "L-80",
    question: "R5: a yearly schedule anchored on 29 February, in a common year",
    steps: [
      "In the Lab plan, create a yearly scheduled outflow of 1.00 from Lab Checking dated 2028-02-29",
      "Enter its occurrence now (Enter Now), then read the schedule's next date",
    ],
    readings: ["next date after entering one occurrence"],
    hypothesis: "2029-02-28: the day is clamped to the month's end (client code)",
    expected: "pending",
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
    expected: "pending",
  },
  {
    id: "L-82",
    question: "R10: a credit card reconciled with a difference",
    steps: [
      "In the Lab plan, enter a cleared outflow of 40.00 on Lab Card A in category K",
      "Reconcile Lab Card A against a bank balance of -50.00 and accept the adjustment",
    ],
    readings: [
      "adjustment's amount and category",
      "Lab Card A payment category available change",
      "Ready to Assign change this month",
    ],
    hypothesis:
      "conflict: no category and no Ready to Assign change (support article) vs Ready to Assign -10.00 (client code)",
    expected: "pending",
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
    expected: "pending",
  },
  {
    id: "L-84",
    question: "R9: a loan's monthly interest estimate and the entries Update Balance writes",
    steps: [
      "In the Lab plan, create a personal loan Lab Loan owing 10,000.00 at 12% from the first day of last month, minimum payment 300.00",
      "Transfer 300.00 from Lab Checking to Lab Loan today",
      "Read the loan view's interest for this month, then Update Balance to the balance it shows",
    ],
    readings: [
      "interest estimate for last month",
      "interest estimate for this month",
      "entries Update Balance wrote: count, amount, date and state",
      "Lab Loan balance after Update Balance",
    ],
    hypothesis:
      "last month 0 (first month), this month 100.00; one interest entry of -100.00 dated this month's first day, reconciled (R9)",
    expected: "pending",
  },
  {
    id: "L-85",
    question: "R2: does editing a target keep its creation month?",
    steps: [
      "In the Lab plan, give category G a monthly 'set aside another' target of 30.00 and read goal_creation_month through the API",
      "Next month, change only its amount to 40.00 and read goal_creation_month again",
      "Then change only its cadence to every 3 months and read it again",
    ],
    readings: [
      "creation month at creation",
      "creation month after the amount edit",
      "creation month after the cadence edit",
    ],
    hypothesis: "the amount edit resets it, the cadence edit resets it too (R2, client code)",
    expected: "pending",
  },
  {
    id: "L-86",
    question: "R6: which dates the web app accepts for a scheduled transaction",
    steps: [
      "In the Lab plan, open a new transaction on Lab Checking and type dates far in the past and future",
    ],
    readings: ["earliest date accepted", "latest date accepted", "what a refused date shows"],
    hypothesis: "2000-01-01 to ten years ahead (client code)",
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
  },
  {
    id: "L-89",
    question: "R9: a loan's rate changed during the month",
    steps: [
      "In the Lab plan, on Lab Loan from L-84, Update Balance with a new rate of 24% from this month",
      "Read the account's debt_interest_rates through the API and the loan view's interest for this month",
    ],
    readings: ["key of the new rate entry", "interest estimate for this month"],
    hypothesis:
      "the new rate takes effect from the month's first day, so this month's estimate uses 24% (client code)",
    expected: "pending",
  },
  {
    id: "L-90",
    question:
      "R7: every auto-assign option, underfunded's order and its partial last entry (SC-006)",
    steps: [
      "In the Lab plan, on a day before the month's 25th: give A a monthly 'set aside another' target of 100.00 due tomorrow and B one of 200.00 due in five days; overspend C by 30.00; schedule a 50.00 outflow in D in three days",
      "Leave 250.00 in Ready to Assign and run Auto-Assign → Underfunded; read every category's assigned",
      "Reset, then on a category with 40.00 assigned and 35.00 spent last month run each other option alone and read the proposal",
    ],
    readings: [
      "underfunded: assigned to A, B, C and D",
      "assigned last month",
      "spent last month",
      "average assigned",
      "average spent",
      "reset available",
      "reset assigned",
    ],
    hypothesis:
      "C 30.00 first (overspent), then by date: A 100.00, D 50.00, then B the remaining 70.00; the other options as R7 states (client code)",
    expected: "pending",
  },
];
