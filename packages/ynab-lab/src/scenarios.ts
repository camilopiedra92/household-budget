import type { Scenario } from "./runner.ts";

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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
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
    expected: "pending",
  },
];
