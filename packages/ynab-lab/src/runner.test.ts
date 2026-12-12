import { describe, expect, it } from "vitest";
import type { LabClient, MonthReading, NewTransaction } from "./client.ts";
import { runScenario, type Scenario } from "./runner.ts";

const lab = "268b2e08-0000-4000-8000-000000000001";

/** An in-memory stand-in for YNAB: it records calls and returns scripted month readings. */
function fakeClient(
  readings: MonthReading[],
  firstMonth = "2026-12-01",
  lastMonth = "2027-01-01",
  /** Files every created transaction under this category, as YNAB's payee memory can (L-62). */
  remembered?: string,
) {
  const calls: string[] = [];
  // Like YNAB, which answers 404 for a month before the plan's first (lab 2026-12-12).
  const exists = (month: string) => {
    if (month < firstMonth) throw new Error(`404 ${month}`);
  };
  type Listed = Awaited<ReturnType<LabClient["listTransactions"]>>[number];
  let transactions: Listed[] = [
    { id: "start", memo: null, accountId: "acc-checking", categoryId: null },
    { id: "old", memo: "lab:L-0", accountId: "acc-checking", categoryId: null },
  ];
  const assigned = new Map<string, number>([["2026-12-01/cat-x", 5000]]);
  let readIndex = 0;
  const client: LabClient = {
    requestCount: () => 0,
    firstMonth: () => Promise.resolve(firstMonth),
    lastMonth: () => Promise.resolve(lastMonth),
    accounts: () =>
      Promise.resolve([
        { id: "acc-checking", name: "Lab Checking", type: "checking", onBudget: true, balance: 0 },
        { id: "acc-a", name: "Lab Card A", type: "creditCard", onBudget: true, balance: 0 },
        { id: "acc-b", name: "Lab Card B", type: "creditCard", onBudget: true, balance: 0 },
        {
          id: "acc-tracking",
          name: "Lab Tracking",
          type: "otherAsset",
          onBudget: false,
          balance: 0,
        },
      ]),
    categories: () =>
      Promise.resolve([
        { id: "cat-x", name: "L-1 X", groupName: "Lab scenarios" },
        { id: "pay-a", name: "Lab Card A", groupName: "Credit Card Payments" },
        { id: "uncategorized", name: "Uncategorized", groupName: "Internal Master Category" },
      ]),
    ensureCategory: (_plan, _group, name) =>
      Promise.resolve(name === "L-1 X" ? "cat-x" : `cat-${name}`),
    month: (_plan, month) => {
      exists(month);
      const reading = readings[readIndex % readings.length];
      readIndex += 1;
      calls.push(`read ${month}`);
      if (reading === undefined) throw new Error("no reading scripted");
      return Promise.resolve(reading);
    },
    listTransactions: () => Promise.resolve(transactions),
    listTransactionIds: () => Promise.resolve(transactions.map((t) => t.id)),
    createTransaction: (_plan, t: NewTransaction) => {
      calls.push(`create ${String(t.amount)}`);
      calls.push(`account ${t.accountId}`);
      calls.push(`category ${t.categoryId ?? "none"}`);
      calls.push(`dated ${t.date}`);
      for (const part of t.subtransactions ?? [])
        calls.push(`part ${String(part.amount)} to ${part.transferAccountId ?? "none"}`);
      // The id it stores is the id it returns, as YNAB's create does.
      const id = `t${String(transactions.length)}`;
      transactions = [
        ...transactions,
        {
          id,
          memo: t.memo ?? null,
          accountId: t.accountId,
          // YNAB lists an Uncategorized transaction with no category id (lab, 2026-12-12).
          categoryId:
            remembered ?? (t.categoryId === "uncategorized" ? null : (t.categoryId ?? null)),
        },
      ];
      return Promise.resolve(id);
    },
    deleteTransaction: (_plan, id) => {
      calls.push(`delete ${id}`);
      transactions = transactions.filter((t) => t.id !== id);
      return Promise.resolve();
    },
    setAssigned: (_plan, month, category, amount) => {
      exists(month);
      calls.push(`assign ${month} ${category} ${String(amount)}`);
      assigned.set(`${month}/${category}`, amount);
      return Promise.resolve();
    },
    assignedCategories: (_plan, month) => {
      exists(month);
      return Promise.resolve(
        [...assigned.entries()]
          .filter(([key, value]) => key.startsWith(month) && value !== 0)
          .map(([key]) => key.split("/")[1] ?? ""),
      );
    },
  };
  return { client, calls };
}

const month = (toBeBudgeted: number, x: { activity: number; balance: number }): MonthReading => ({
  toBeBudgeted,
  categories: { "cat-x": { budgeted: 0, ...x }, "pay-a": { budgeted: 0, activity: 0, balance: 0 } },
});

const scenario = (expected: Scenario["expected"]): Scenario => ({
  id: "L-1",
  question: "test",
  categories: ["X"],
  steps: [{ kind: "transaction", account: "checking", amount: -50_000, category: "X" }],
  readings: [
    { label: "X available", kind: "category", category: "X", month: "this", field: "balance" },
  ],
  expected,
});

const options = { planId: lab, today: "2026-12-12", pauseMs: 0 };

describe("lab scenario runner (T017b)", () => {
  it("cleans the plan first: earlier lab transactions deleted, assignments zeroed, starting balances kept", async () => {
    const { client, calls } = fakeClient([month(0, { activity: -50_000, balance: -50_000 })]);
    await runScenario(client, scenario("pending"), options);
    expect(calls).toContain("delete old");
    expect(calls).not.toContain("delete start");
    expect(calls).toContain("assign 2026-12-01 cat-x 0");
    expect(calls.indexOf("delete old")).toBeLessThan(calls.indexOf("create -50000"));
  });

  it("cleans only the months the plan has: none before its first month", async () => {
    const { client, calls } = fakeClient([month(0, { activity: -50_000, balance: -50_000 })]);
    await expect(runScenario(client, scenario("pending"), options)).resolves.toMatchObject({
      status: "pending",
    });
    expect(calls).toContain("assign 2026-12-01 cat-x 0");
  });

  it("reports a scenario that needs a month before the plan's first as blocked, touching nothing", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    const previous: Scenario = {
      ...scenario("pending"),
      steps: [{ kind: "assign", category: "X", amount: 40_000, month: "previous" }],
    };
    await expect(runScenario(client, previous, options)).resolves.toEqual({
      id: "L-1",
      status: "blocked",
      reason: "needs 2026-11-01, before the plan's first month 2026-12-01",
    });
    expect(calls).toEqual([]);
  });

  it("reports disagreeing readings as unstable, not as a verdict", async () => {
    // The first reading still shows the state before YNAB finished recalculating.
    const { client } = fakeClient([
      month(0, { activity: 0, balance: 0 }),
      month(0, { activity: -50_000, balance: -50_000 }),
    ]);
    const result = await runScenario(client, scenario("pending"), options);
    expect(result.status).toBe("unstable");
  });

  it("fails a recorded verdict that YNAB no longer gives, with both values", async () => {
    const { client } = fakeClient([month(0, { activity: -50_000, balance: -40_000 })]);
    const result = await runScenario(client, scenario({ "X available": -50_000 }), options);
    expect(result).toMatchObject({
      status: "failed",
      mismatches: [{ label: "X available", expected: -50_000, actual: -40_000 }],
    });
  });

  it("prints a pending scenario's readings without failing", async () => {
    const { client } = fakeClient([month(0, { activity: -50_000, balance: -50_000 })]);
    const result = await runScenario(client, scenario("pending"), options);
    expect(result).toMatchObject({ status: "pending", readings: { "X available": -50_000 } });
  });

  it("dates steps and assignments in the previous month when asked, and reads that month", async () => {
    const { client, calls } = fakeClient(
      [month(0, { activity: -50_000, balance: -50_000 })],
      "2026-11-01",
    );
    const result = await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [
          { kind: "assign", category: "X", amount: 10_000, month: "previous" },
          {
            kind: "transaction",
            account: "checking",
            amount: -50_000,
            category: "X",
            month: "previous",
          },
        ],
        readings: [
          {
            label: "X available",
            kind: "category",
            category: "X",
            month: "previous",
            field: "balance",
          },
        ],
      },
      options,
    );
    expect(calls).toContain("assign 2026-11-01 cat-x 10000");
    expect(calls).toContain("read 2026-11-01");
    expect(result.status).toBe("pending");
  });

  it("assigns in next month when asked", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [{ kind: "assign", category: "X", amount: 10_000, month: "next" }],
      },
      options,
    );
    expect(calls).toContain("assign 2027-01-01 cat-x 10000");
  });

  it("assigns to a card's payment category when the step names the card", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    await runScenario(
      client,
      { ...scenario("pending"), steps: [{ kind: "assign", card: "cardA", amount: -50_000 }] },
      options,
    );
    expect(calls).toContain("assign 2026-12-01 pay-a -50000");
  });

  it("reads how many months past this one YNAB's month list reaches", async () => {
    const { client } = fakeClient(
      [month(0, { activity: 0, balance: 0 })],
      "2026-12-01",
      "2027-02-01",
    );
    const result = await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [],
        readings: [{ label: "months ahead", kind: "monthsAhead" }],
      },
      options,
    );
    expect(result).toMatchObject({ status: "pending", readings: { "months ahead": 2 } });
  });

  it("dates a transaction on a given day of its month (two dates in one month, C-10)", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [
          { kind: "transaction", account: "checking", amount: -1_000, category: "X", day: 1 },
          { kind: "transaction", account: "checking", amount: -2_000, category: "X" },
        ],
      },
      options,
    );
    expect(calls).toContain("dated 2026-12-01");
    expect(calls).toContain("dated 2026-12-12");
  });

  it("makes a split part a transfer to the account it names", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [
          {
            kind: "transaction",
            account: "cardA",
            amount: -50_000,
            splits: [
              { amount: -30_000, category: "X" },
              { amount: -20_000, transferTo: "checking" },
            ],
          },
        ],
      },
      options,
    );
    expect(calls).toContain("part -30000 to none");
    expect(calls).toContain("part -20000 to acc-checking");
  });

  // YNAB files a transaction sent without a category under the payee's last category (L-62,
  // 2026-12-12), which mixed an earlier scenario into a later one.
  it("sends Uncategorized for a step on a budget account without a category, none on a transfer between budget accounts", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    const result = await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [
          { kind: "transaction", account: "cardA", amount: -1_000, transferTo: "tracking" },
          { kind: "transaction", account: "checking", amount: -2_000, transferTo: "cardB" },
        ],
      },
      options,
    );
    expect(calls.filter((c) => c.startsWith("category "))).toEqual([
      "category uncategorized",
      "category none",
    ]);
    expect(result.status).toBe("pending");
  });

  it("blocks a run YNAB filed under a category the scenario did not name", async () => {
    const { client } = fakeClient(
      [month(0, { activity: 0, balance: 0 })],
      undefined,
      undefined,
      "cat-L-55 X",
    );
    expect(await runScenario(client, scenario("pending"), options)).toEqual({
      id: "L-1",
      status: "blocked",
      reason:
        "YNAB filed a lab:L-1 transaction under a category the scenario did not name (payee memory, L-62)",
    });
  });

  // Created from the tracking side, the budget side's category cannot be sent, and YNAB's
  // payee memory picks it (L-63, 2026-12-12).
  it("creates a transfer from off budget into a budget account from the budget side, under Uncategorized", async () => {
    const { client, calls } = fakeClient([month(0, { activity: 0, balance: 0 })]);
    await runScenario(
      client,
      {
        ...scenario("pending"),
        steps: [{ kind: "transaction", account: "tracking", amount: -20_000, transferTo: "cardA" }],
      },
      options,
    );
    expect(calls.filter((c) => /^(create|category|account) /.test(c))).toEqual([
      "create 20000",
      "account acc-a",
      "category uncategorized",
    ]);
  });
});
