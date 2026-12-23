import { f } from "@ynab-v2/domain";
import { describe, expect, it } from "vitest";
import type { PlanDetail } from "ynab";
import { applySteps } from "./in-memory-plan.ts";
import { MigrationRefused, planToSteps } from "./map.ts";
import { compareFacts } from "./reconcile.ts";
import { account, category, id, month, names, part, plan, richPlan, tx } from "./ynab-fixtures.ts";

const owner = id(1);
const now = "2026-12-12T15:00:00.000Z";
const options = { ownerId: owner, timeZone: "America/Bogota", now };
/** A full YNAB read: the plan and what the reader fetches beside it. */
const read = (p: PlanDetail, extra: object = {}) => ({
  plan: p,
  serverKnowledge: 7,
  moneyMovements: [],
  moneyMovementGroups: [],
  transactionHistory: [],
  ...extra,
});

const inputOf = (steps: ReturnType<typeof planToSteps>, action: string, n = 0) =>
  steps.filter((s) => s.action.name === action)[n]?.input as Record<string, unknown>;

describe("mapping a YNAB plan to Actions, structure (T041 slice 1, FR-022)", () => {
  it("turns each entity into exactly one Action of the right kind, keeping YNAB's ids (US2-AS1)", () => {
    const steps = planToSteps(read(plan()), options);
    expect(
      steps.map((s) => {
        const input = s.input as Record<string, string>;
        return [
          s.action.name,
          input["planId"] ??
            input["categoryId"] ??
            input["accountId"] ??
            input["payeeId"] ??
            input["groupId"] ??
            input["ynabPlanId"],
        ];
      }),
    ).toEqual([
      ["createPlan", id(2)],
      ["createCategoryGroup", id(12)],
      ["createCategory", id(23)],
      ["createAccount", id(30)],
      ["createAccount", id(31)],
      ["createAccount", id(32)],
      ["upsertPayee", id(40)],
      ["recordMigrationRun", id(2)],
    ]);
  });

  it("creates the plan with YNAB's internal ids, settings and first month", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createPlan")).toEqual({
      planId: id(2),
      ownerId: owner,
      name: names.plan,
      currency: "COP",
      currencyDecimals: 2,
      currencyFormat: {
        isoCode: "COP",
        decimalSeparator: ",",
        groupSeparator: ".",
        currencySymbol: "$",
        symbolFirst: true,
        displaySymbol: true,
      },
      dateFormat: "DD/MM/YYYY",
      timeZone: "America/Bogota",
      firstMonth: "2026-11",
      internalGroupId: id(10),
      readyToAssignCategoryId: id(20),
      uncategorizedCategoryId: id(21),
    });
  });

  it("keeps names with emoji, accents, dashes and trailing spaces byte for byte (EC:names)", () => {
    const steps = planToSteps(read(plan()), options);
    expect(inputOf(steps, "createCategoryGroup")).toMatchObject({
      name: names.group,
      hidden: true,
    });
    expect(inputOf(steps, "createCategory")).toMatchObject({ name: names.food, note: "weekly" });
    expect(inputOf(steps, "upsertPayee")).toEqual({
      payeeId: id(40),
      name: names.shop,
      hidden: false,
      kind: "standard",
    });
  });

  it("gives a card its payment category by group and name (register L-11)", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createAccount", 1)).toEqual({
      accountId: id(31),
      name: names.card,
      type: "creditCard",
      transferPayeeId: id(131),
      paymentCategoryId: id(22),
      paymentGroupId: id(11),
    });
  });

  it("keeps a user group YNAB marks internal, with its categories (observed 2026-12-12)", () => {
    const flagged = plan();
    flagged.category_groups = [
      ...(flagged.category_groups ?? []),
      { id: id(14), name: "Ocio", hidden: false, internal: true, deleted: false },
    ];
    flagged.categories = [...(flagged.categories ?? []), category(25, id(14), "Cine")];
    const steps = planToSteps(read(flagged), options);
    expect(inputOf(steps, "createCategoryGroup", 1)).toMatchObject({
      groupId: id(14),
      name: "Ocio",
    });
    expect(inputOf(steps, "createCategory", 1)).toMatchObject({
      categoryId: id(25),
      groupId: id(14),
    });
  });

  it("refuses categories inside YNAB's Hidden Categories group, which the API has never shown", () => {
    const odd = plan();
    odd.categories = [...(odd.categories ?? []), category(26, id(13), "Old")];
    expect(() => planToSteps(read(odd), options)).toThrow(/Hidden Categories group/);
  });

  it("refuses a card whose payment category matches none, or several (register L-11)", () => {
    const renamed = plan();
    renamed.categories = (renamed.categories ?? []).map((c) =>
      c.id === id(22) ? { ...c, name: "Visa" } : c,
    );
    expect(() => planToSteps(read(renamed), options)).toThrow(MigrationRefused);
    const twice = plan();
    twice.categories = [...(twice.categories ?? []), category(24, id(11), names.card)];
    expect(() => planToSteps(read(twice), options)).toThrow(MigrationRefused);
  });

  it("carries loan details and notes (FR-005, FR-017a)", () => {
    expect(inputOf(planToSteps(read(plan()), options), "createAccount", 2)).toEqual({
      accountId: id(32),
      name: "Home loan",
      type: "mortgage",
      transferPayeeId: id(132),
      loanDetails: {
        interestRates: { "2026-11-01": 12_500 },
        minimumPayments: { "2026-11-01": 900_000 },
        escrowAmounts: {},
      },
    });
  });
});

describe("mapping a YNAB plan to Actions, transactions (T041 slice 2)", () => {
  const withTransactions = (transactions: object[], subtransactions: object[] = []) =>
    planToSteps(
      read(plan({ transactions, subtransactions } as Partial<PlanDetail>)),
      options,
    ).filter((s) =>
      ["recordTransaction", "updateTransaction", "updatePlanSettings"].includes(s.action.name),
    );

  it("records a transaction with every field YNAB carries, and leaves deleted ones out", () => {
    const steps = withTransactions([
      tx(50, 30, -12_340, {
        payee_id: id(40),
        category_id: id(23),
        memo: "pan",
        cleared: "reconciled",
        approved: false,
        flag_color: "red",
        flag_name: "Revisar",
      }),
      tx(51, 30, -1_000, { deleted: true }),
      tx(52, 32, 5_000, { debt_transaction_type: "interest" }),
    ]);
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(50),
          accountId: id(30),
          date: "2026-11-05",
          amount: -12_340,
          payeeId: id(40),
          categoryId: id(23),
          memo: "pan",
          cleared: "reconciled",
          approved: false,
          debtTransactionType: null,
          flagColor: "red",
        },
      ],
      [
        "recordTransaction",
        {
          transactionId: id(52),
          accountId: id(32),
          date: "2026-11-05",
          amount: 5_000,
          categoryId: null,
          cleared: "cleared",
          approved: true,
          debtTransactionType: "interest",
        },
      ],
      ["updatePlanSettings", { flagNames: { red: "Revisar" } }],
    ]);
  });

  it("pairs a transfer with a side entered from a scheduled transaction under the same derived id", () => {
    const scheduled = `${id(64)}_2026-11-05`;
    const steps = withTransactions([
      tx(65, 30, -5_000, {
        transfer_account_id: id(31),
        payee_id: id(131),
        transfer_transaction_id: scheduled,
      }),
      {
        ...tx(0, 31, 5_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(65),
        }),
        id: scheduled,
      },
    ]);
    const input = inputOf(steps, "recordTransaction", 0) as { transferTransactionId: string };
    expect(input.transferTransactionId).not.toBe(scheduled);
    expect(input.transferTransactionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(steps.filter((s) => s.action.name === "recordTransaction")).toHaveLength(1);
  });

  it("refuses a transfer whose payee is not the other account's transfer payee, never seen in YNAB", () => {
    const run = () =>
      withTransactions([
        tx(62, 30, -5_000, {
          transfer_account_id: id(31),
          payee_id: id(40),
          transfer_transaction_id: id(63),
        }),
        tx(63, 31, 5_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(62),
        }),
      ]);
    expect(run).toThrow(/payee other than its account's transfer payee/);
  });

  it("records a transfer once, from the first side met, and sets the pair's own state", () => {
    const steps = withTransactions([
      tx(60, 32, 700_000, {
        transfer_account_id: id(30),
        payee_id: id(130),
        transfer_transaction_id: id(61),
        cleared: "uncleared",
      }),
      tx(61, 30, -700_000, {
        transfer_account_id: id(32),
        payee_id: id(132),
        transfer_transaction_id: id(60),
        category_id: id(23),
        memo: "cuota",
        approved: false,
      }),
    ]);
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(60),
          accountId: id(32),
          date: "2026-11-05",
          amount: 700_000,
          categoryId: id(23),
          transferAccountId: id(30),
          transferTransactionId: id(61),
          cleared: "uncleared",
          approved: true,
          debtTransactionType: null,
        },
      ],
      [
        "updateTransaction",
        {
          transactionId: id(61),
          memo: "cuota",
          cleared: "cleared",
          approved: false,
          debtTransactionType: null,
          flagColor: null,
          sideOnly: true,
        },
      ],
    ]);
  });

  it("records a split with its parts, the parent without category, and a part's pair after it", () => {
    const steps = withTransactions(
      [
        tx(71, 31, 100_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          cleared: "uncleared",
        }),
        tx(70, 30, -300_000, { category_id: id(99) }),
      ],
      [
        part(72, 70, -200_000, { category_id: id(23), memo: "groceries" }),
        part(73, 70, -100_000, {
          transfer_account_id: id(31),
          payee_id: id(131),
          transfer_transaction_id: id(71),
        }),
        part(74, 70, -5_000, { deleted: true }),
      ],
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      [
        "recordTransaction",
        {
          transactionId: id(70),
          accountId: id(30),
          date: "2026-11-05",
          amount: -300_000,
          categoryId: null,
          cleared: "cleared",
          approved: true,
          debtTransactionType: null,
          subtransactions: [
            { subtransactionId: id(72), amount: -200_000, categoryId: id(23), memo: "groceries" },
            {
              subtransactionId: id(73),
              amount: -100_000,
              transferAccountId: id(31),
              transferTransactionId: id(71),
            },
          ],
        },
      ],
      [
        "updateTransaction",
        {
          transactionId: id(71),
          memo: null,
          cleared: "uncleared",
          approved: true,
          debtTransactionType: null,
          flagColor: null,
          sideOnly: true,
        },
      ],
    ]);
  });

  it("refuses two names for one flag colour (YR-28)", () => {
    expect(() =>
      withTransactions([
        tx(80, 30, -1_000, { flag_color: "blue", flag_name: "Viaje" }),
        tx(81, 30, -1_000, { flag_color: "blue", flag_name: "Trabajo" }),
      ]),
    ).toThrow(MigrationRefused);
  });
});

describe("mapping a YNAB plan to Actions, months and history (T041 slice 3)", () => {
  const months = [
    month("2026-11-01", {
      note: "aguinaldo",
      categories: [
        { ...category(23, id(12), names.food), budgeted: 150_000 },
        { ...category(22, id(11), names.card), budgeted: 0 },
      ],
    }),
    month("2026-12-01", {
      categories: [{ ...category(23, id(12), names.food), budgeted: -20_000 }],
    }),
  ];
  const later = (steps: ReturnType<typeof planToSteps>) =>
    steps
      .filter(
        (s) =>
          ![
            "createPlan",
            "createCategoryGroup",
            "createCategory",
            "createAccount",
            "upsertPayee",
          ].includes(s.action.name),
      )
      .map((s) => [s.action.name, s.input]);

  it("assigns each non-zero amount, then YNAB's movements, month notes and account state, and records the run last", () => {
    const p = plan({ months });
    p.accounts = (p.accounts ?? []).map((a) =>
      a.id === id(30) ? { ...a, closed: true, last_reconciled_at: "2026-11-30T12:00:00.000Z" } : a,
    );
    const steps = planToSteps(
      read(p, {
        serverKnowledge: 99,
        moneyMovementGroups: [
          {
            id: id(90),
            group_created_at: "2026-11-02T10:00:00.000Z",
            month: "2026-11-01",
            note: "plan",
            performed_by_user_id: id(1),
          },
        ],
        moneyMovements: [
          {
            id: id(91),
            month: "2026-11-01",
            moved_at: "2026-11-02T10:00:00.000Z",
            note: null,
            money_movement_group_id: id(90),
            performed_by_user_id: id(1),
            from_category_id: null,
            to_category_id: id(23),
            amount: 150_000,
          },
        ],
      }),
      options,
    );
    const assigns = later(steps).filter(([name]) => name === "assign");
    expect(assigns).toHaveLength(2);
    expect(assigns[0]?.[1]).toMatchObject({
      categoryId: id(23),
      month: "2026-11",
      amount: 150_000,
      movedAt: now,
    });
    expect(assigns[1]?.[1]).toMatchObject({
      categoryId: id(23),
      month: "2026-12",
      amount: -20_000,
    });
    expect(later(steps).filter(([name]) => name !== "assign")).toEqual([
      [
        "recordMoneyMovementGroup",
        {
          groupId: id(90),
          month: "2026-11",
          note: "plan",
          createdAt: "2026-11-02T10:00:00.000Z",
          performedBy: id(1),
        },
      ],
      [
        "recordMoneyMovement",
        {
          movementId: id(91),
          month: "2026-11",
          fromCategoryId: null,
          toCategoryId: id(23),
          amount: 150_000,
          movedAt: "2026-11-02T10:00:00.000Z",
          source: "migration",
          groupId: id(90),
          performedBy: id(1),
        },
      ],
      ["setMonthNote", { month: "2026-11", note: "aguinaldo" }],
      [
        "updateAccount",
        { accountId: id(30), closed: true, lastReconciledAt: "2026-11-30T12:00:00.000Z" },
      ],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 99, ranAt: now }],
    ]);
  });

  it("gives an assignment the same history id on every run, so a re-run maps identically", () => {
    const steps = () => later(planToSteps(read(plan({ months })), options));
    const ids = (s: ReturnType<typeof steps>) =>
      s
        .filter(([name]) => name === "assign")
        .map(([, input]) => (input as { movementId: string }).movementId);
    expect(ids(steps())).toEqual(ids(steps()));
    expect(new Set(ids(steps())).size).toBe(2);
    for (const movementId of ids(steps()))
      expect(f.id().schema.safeParse(movementId).success).toBe(true);
  });

  // Feature 001 left schedules out (its Clarifications, 2026-12-12); 002's FR-023 carries them,
  // as schedules: one never becomes a transaction before its date.
  it("carries a schedule as a schedule, never as a transaction (FR-023)", () => {
    const p = plan({
      scheduled_transactions: [
        {
          id: id(95),
          date_first: "2026-12-20",
          date_next: "2026-12-20",
          frequency: "monthly",
          amount: -1_000,
          account_id: id(30),
          category_id: id(23),
          deleted: false,
        },
      ],
    } as Partial<PlanDetail>);
    const names = planToSteps(read(p), options).map((s) => s.action.name);
    expect(names).not.toContain("recordTransaction");
    expect(names).toContain("createScheduledTransaction");
  });
});

describe("a mapped plan through the real Actions (T041, US2-AS1)", () => {
  const actor = `migration:ynab:${owner}`;

  it("applies with no refusal, ending with YNAB's facts and no extra history", () => {
    const { p, movements } = richPlan();
    const state = applySteps(
      planToSteps(read(p, { moneyMovements: movements }), options),
      actor,
      "2026-12-12",
    );
    expect(state.transactions.map((t) => t.id).sort()).toEqual(
      [id(50), id(51), id(52), id(53), id(54)].sort(),
    );
    expect(state.subtransactions.map((s) => s.id)).toEqual([id(55), id(56)]);
    expect(state.assignments.map((a) => [a.categoryId, a.month, a.amount])).toEqual([
      [id(23), "2026-11", 150_000],
      [id(22), "2026-11", 10_000],
    ]);
    expect(state.moneyMovements.map((m) => [m.id, m.source])).toEqual([[id(91), "migration"]]);
    expect(state.monthNotes).toMatchObject([{ month: "2026-11", note: "inicio" }]);
    expect(state.accounts.find((a) => a.id === id(32))).toMatchObject({
      closed: true,
      lastReconciledAt: "2026-11-30T12:00:00.000Z",
    });
    expect(state.plan.flagNames).toEqual({ red: "Revisar" });
    expect(state.migrationSource).toMatchObject({ ynabPlanId: id(2), serverKnowledge: 7 });

    // Re-running on the same plan changes nothing (US2-AS3, SC-004).
    const again = planToSteps(read(p, { moneyMovements: movements }), options, state);
    expect(again.map((s) => [s.action.name, s.input])).toEqual([
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 7, ranAt: now }],
    ]);
  });

  it("keeps an uncategorised transaction uncategorised, whatever its payee's default (R6)", () => {
    const { p, movements } = richPlan();
    p.transactions = [
      ...(p.transactions ?? []),
      tx(57, 30, -1_000, { payee_id: id(40) }),
    ] as NonNullable<PlanDetail["transactions"]>;
    const state = applySteps(
      planToSteps(read(p, { moneyMovements: movements }), options),
      actor,
      "2026-12-12",
    );
    expect(state.transactions.find((t) => t.id === id(57))?.categoryId).toBeNull();
  });

  const migrated = () => {
    const { p, movements } = richPlan();
    return applySteps(
      planToSteps(read(p, { moneyMovements: movements }), options),
      actor,
      "2026-12-12",
    );
  };
  const deltaOf = (transactions: object[]) =>
    read({ id: id(2), transactions } as unknown as PlanDetail, { serverKnowledge: 8 });

  it("keeps a split's transfer part when YNAB's other side carries only the transfer payee, on every run", () => {
    // The real shape (11 of 12 split transfer parts, observed 2026-12-12): the other side has
    // the split account's transfer payee and neither transfer field; only the part links it.
    const { p, movements } = richPlan();
    const farSide = tx(81, 31, 40_000, { payee_id: id(130), cleared: "uncleared" });
    const withSplit = {
      ...p,
      transactions: [
        ...(p.transactions ?? []),
        farSide,
        tx(80, 30, -100_000, { category_id: null }),
      ],
      subtransactions: [
        ...(p.subtransactions ?? []),
        part(82, 80, -60_000, { category_id: id(23) }),
        part(83, 80, -40_000, {
          transfer_account_id: id(31),
          payee_id: id(131),
          transfer_transaction_id: id(81),
        }),
      ],
    } as PlanDetail;
    const full = read(withSplit, { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    expect(state.transactions.find((t) => t.id === id(81))).toMatchObject({
      transferAccountId: id(30),
      cleared: "uncleared",
    });
    const run = (k: number) => [
      "recordMigrationRun",
      { ynabPlanId: id(2), serverKnowledge: k, ranAt: now },
    ];
    expect(planToSteps(full, options, state).map((s) => [s.action.name, s.input])).toEqual([
      run(7),
    ]);
    const delta = read(
      { id: id(2), transactions: [{ ...farSide, cleared: "cleared" }] } as unknown as PlanDetail,
      {
        serverKnowledge: 8,
      },
    );
    expect(planToSteps(delta, options, state).map((s) => [s.action.name, s.input])).toEqual([
      ["updateTransaction", { transactionId: id(81), cleared: "cleared", sideOnly: true }],
      run(8),
    ]);
  });

  // YNAB stores memo and flag per side (YR-32, YR-33, lab L-53): a real plan held 14 transfer
  // pairs whose flags differ and 6 split parts whose memo differs from their pair's (2026-12-12).
  it("keeps each side's own flag and memo, as YNAB holds them, on every run (FR-022, L-53)", () => {
    const { p, movements } = richPlan();
    const farSide = tx(81, 31, 40_000, { payee_id: id(130), memo: "far side" });
    const sides = {
      ...p,
      transactions: [
        ...(p.transactions ?? []).map((t) =>
          t.id === id(52)
            ? { ...t, flag_color: "red" }
            : t.id === id(53)
              ? { ...t, flag_color: "blue" }
              : t,
        ),
        farSide,
        tx(80, 30, -100_000, { category_id: null }),
      ],
      subtransactions: [
        ...(p.subtransactions ?? []),
        part(82, 80, -60_000, { category_id: id(23) }),
        part(83, 80, -40_000, {
          transfer_account_id: id(31),
          payee_id: id(131),
          transfer_transaction_id: id(81),
          memo: "part",
        }),
      ],
    } as PlanDetail;
    const full = read(sides, { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    const flag = (n: number) => state.transactions.find((t) => t.id === id(n))?.flagColor;
    expect([flag(52), flag(53)]).toEqual(["red", "blue"]);
    expect(state.transactions.find((t) => t.id === id(81))?.memo).toBe("far side");
    expect(state.subtransactions.find((t) => t.id === id(83))?.memo).toBe("part");
    expect(planToSteps(full, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);

    // A delta carrying one side's new flag leaves the other side's (an API edit, L-53).
    const delta = read(
      {
        id: id(2),
        transactions: [
          { ...(sides.transactions ?? []).find((t) => t.id === id(53)), flag_color: "purple" },
        ],
      } as unknown as PlanDetail,
      { serverKnowledge: 8 },
    );
    const after = applySteps(planToSteps(delta, options, state), actor, "2026-12-12", state);
    const flagAfter = (n: number) => after.transactions.find((t) => t.id === id(n))?.flagColor;
    expect([flagAfter(52), flagAfter(53)]).toEqual(["red", "purple"]);
  });

  // Whole-branch review of T051 (F1, F2): an edit of one side that writes neither memo nor flag
  // left the other side's taken over, and an empty memo took the other side's.
  it("keeps each side's own memo and flag through a later edit of other fields, and an empty memo empty (US2-AS3, US2-AS4)", () => {
    const { p, movements } = richPlan();
    const sides = (amount: number) =>
      ({
        ...p,
        transactions: (p.transactions ?? []).map((t) =>
          t.id === id(52)
            ? { ...t, amount: -amount, memo: "only here", flag_color: "red" }
            : t.id === id(53)
              ? { ...t, amount, memo: null, flag_color: "blue" }
              : t,
        ),
      }) as PlanDetail;
    const full = read(sides(50_000), { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    const view = (s: typeof state, n: number) => {
      const t = s.transactions.find((x) => x.id === id(n));
      return [t?.memo, t?.flagColor, t?.amount];
    };
    expect(view(state, 53)).toEqual([null, "blue", 50_000]);
    expect(planToSteps(full, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);

    const edited = sides(60_000).transactions ?? [];
    const delta = read(
      {
        id: id(2),
        transactions: edited.filter((t) => [id(52), id(53)].includes(t.id)),
      } as unknown as PlanDetail,
      { serverKnowledge: 8 },
    );
    const after = applySteps(planToSteps(delta, options, state), actor, "2026-12-12", state);
    expect([view(after, 52), view(after, 53)]).toEqual([
      ["only here", "red", -60_000],
      [null, "blue", 60_000],
    ]);
  });

  // Re-check of T050's fixes: a split part's transfer into a loan refused the whole run.
  it("migrates a split part's transfer into a loan with the loan side's debt type", () => {
    const { p, movements } = richPlan();
    const withPart = {
      ...p,
      transactions: [
        ...(p.transactions ?? []),
        tx(80, 30, -100_000),
        tx(81, 32, 40_000, { payee_id: id(130), debt_transaction_type: "payment" }),
      ],
      subtransactions: [
        ...(p.subtransactions ?? []),
        part(82, 80, -60_000, { category_id: id(23) }),
        part(83, 80, -40_000, {
          transfer_account_id: id(32),
          payee_id: id(132),
          transfer_transaction_id: id(81),
          category_id: id(23),
        }),
      ],
    } as PlanDetail;
    const full = read(withPart, { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    expect(state.transactions.find((t) => t.id === id(81))?.debtTransactionType).toBe("payment");
    expect(planToSteps(full, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  // YNAB's API leaves none on the pair of a part it creates into a loan (lab L-54), and the
  // migration keeps it, on every run (YR-38).
  it("keeps no debt type on a loan side where YNAB holds none", () => {
    const { p, movements } = richPlan();
    const withPart = {
      ...p,
      transactions: [
        ...(p.transactions ?? []),
        tx(80, 30, -100_000),
        tx(81, 32, 40_000, { payee_id: id(130), debt_transaction_type: null }),
      ],
      subtransactions: [
        ...(p.subtransactions ?? []),
        part(82, 80, -60_000, { category_id: id(23) }),
        part(83, 80, -40_000, {
          transfer_account_id: id(32),
          payee_id: id(132),
          transfer_transaction_id: id(81),
          category_id: id(23),
        }),
      ],
    } as PlanDetail;
    const full = read(withPart, { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    expect(state.transactions.find((t) => t.id === id(81))?.debtTransactionType).toBeNull();
    expect(planToSteps(full, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  // A real plan held 6 transfers from checking to a loan whose loan side carries YNAB's
  // "payment" debt type and whose checking side carries none (2026-12-12).
  it("keeps the debt type of a transfer's other side, on every run (FR-022)", () => {
    const { p, movements } = richPlan();
    const withLoanPayment = {
      ...p,
      transactions: [
        ...(p.transactions ?? []),
        tx(84, 30, -20_000, {
          transfer_account_id: id(32),
          payee_id: id(132),
          transfer_transaction_id: id(85),
          category_id: id(23),
        }),
        tx(85, 32, 20_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(84),
          debt_transaction_type: "payment",
        }),
      ],
    } as PlanDetail;
    const full = read(withLoanPayment, { moneyMovements: movements });
    const state = applySteps(planToSteps(full, options), actor, "2026-12-12");
    const debt = (n: number) => state.transactions.find((t) => t.id === id(n))?.debtTransactionType;
    expect([debt(84), debt(85)]).toEqual([null, "payment"]);
    expect(planToSteps(full, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  // An edit that moves a transfer side makes the Action write the side's debt type afresh (YR-38,
  // lab L-55); YNAB's own value must still win, in the same run, on either side's role.
  it("keeps YNAB's debt type on a transfer side an edit moves, from either side (YR-38)", () => {
    const { p, movements } = richPlan();
    const pairs = (sign: number) => [
      tx(84, 30, -20_000 * sign, {
        transfer_account_id: id(32),
        payee_id: id(132),
        transfer_transaction_id: id(85),
        category_id: id(23),
      }),
      tx(85, 32, 20_000 * sign, {
        transfer_account_id: id(30),
        payee_id: id(130),
        transfer_transaction_id: id(84),
        debt_transaction_type: "payment",
      }),
      tx(86, 32, 30_000 * sign, {
        transfer_account_id: id(30),
        payee_id: id(130),
        transfer_transaction_id: id(87),
        debt_transaction_type: "payment",
      }),
      tx(87, 30, -30_000 * sign, {
        transfer_account_id: id(32),
        payee_id: id(132),
        transfer_transaction_id: id(86),
        category_id: id(23),
      }),
    ];
    const plan = (sign: number) =>
      read({ ...p, transactions: [...(p.transactions ?? []), ...pairs(sign)] } as PlanDetail, {
        moneyMovements: movements,
      });
    const first = applySteps(planToSteps(plan(1), options), actor, "2026-12-12");
    // Both signs flip in YNAB, whose loan sides keep "payment" (as one set by hand would).
    const second = applySteps(planToSteps(plan(-1), options, first), actor, "2026-12-12", first);
    const debt = (n: number) =>
      second.transactions.find((t) => t.id === id(n))?.debtTransactionType;
    expect([debt(85), debt(86)]).toEqual(["payment", "payment"]);
    expect(planToSteps(plan(-1), options, second).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  // An ordinary loan entry's type follows its sign too (YR-38, lab session 8), so an edit that
  // flips it makes the Action write the rule's; YNAB's stored value must still win.
  it("keeps YNAB's debt type on an ordinary loan entry whose sign flips (YR-38)", () => {
    const { p, movements } = richPlan();
    const plan = (sign: number) =>
      read(
        {
          ...p,
          transactions: [
            ...(p.transactions ?? []),
            tx(88, 32, -5_000 * sign, { debt_transaction_type: "interest" }),
          ],
        } as PlanDetail,
        { moneyMovements: movements },
      );
    const first = applySteps(planToSteps(plan(1), options), actor, "2026-12-12");
    const second = applySteps(planToSteps(plan(-1), options, first), actor, "2026-12-12", first);
    expect(second.transactions.find((t) => t.id === id(88))?.debtTransactionType).toBe("interest");
    expect(planToSteps(plan(-1), options, second).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  it("carries a card payment category's hidden flag, set and cleared on later runs (observed 2026-12-12)", () => {
    // YNAB had the payment categories of both closed cards hidden.
    const { p, movements } = richPlan();
    const hide = (hidden: boolean) =>
      ({
        ...p,
        categories: (p.categories ?? []).map((c) => (c.id === id(22) ? { ...c, hidden } : c)),
      }) as PlanDetail;
    const first = planToSteps(read(hide(true), { moneyMovements: movements }), options);
    const state = applySteps(first, actor, "2026-12-12");
    expect(state.categories.find((c) => c.id === id(22))).toMatchObject({ hidden: true });
    const run = ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 7, ranAt: now }];
    expect(
      planToSteps(read(hide(true), { moneyMovements: movements }), options, state).map((s) => [
        s.action.name,
        s.input,
      ]),
    ).toEqual([run]);
    expect(
      planToSteps(read(hide(false), { moneyMovements: movements }), options, state).map((s) => [
        s.action.name,
        s.input,
      ]),
    ).toEqual([["updateCategory", { categoryId: id(22), hidden: false }], run]);
  });

  // A payment category takes a note in YNAB (lab session 8, 2026-12-12, YR-34).
  it("carries a card payment category's note, set and cleared on later runs", () => {
    const { p, movements } = richPlan();
    const noted = (note: string | null) =>
      read(
        {
          ...p,
          categories: (p.categories ?? []).map((c) => (c.id === id(22) ? { ...c, note } : c)),
        },
        { moneyMovements: movements },
      );
    const state = applySteps(planToSteps(noted("pay on the 5th"), options), actor, "2026-12-12");
    expect(state.categories.find((c) => c.id === id(22))).toMatchObject({ note: "pay on the 5th" });
    const run = ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 7, ranAt: now }];
    const steps = (note: string | null) =>
      planToSteps(noted(note), options, state).map((s) => [s.action.name, s.input]);
    expect(steps("pay on the 5th")).toEqual([run]);
    expect(steps(null)).toEqual([["updateCategory", { categoryId: id(22), note: null }], run]);
  });

  it("deletes a transfer YNAB deleted with one step: its other side goes with it", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -50_000, {
          transfer_account_id: id(31),
          payee_id: id(131),
          transfer_transaction_id: id(53),
          deleted: true,
        }),
        tx(53, 31, 50_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(52),
          deleted: true,
        }),
      ]),
      options,
      migrated(),
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      ["deleteTransaction", { transactionId: id(52), blockedAt: now }],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.map((t) => t.id)).not.toContain(id(53));
  });

  it("edits a transfer once from the side met first, and only the other side's own state", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -60_000, {
          transfer_account_id: id(31),
          payee_id: id(131),
          transfer_transaction_id: id(53),
        }),
        tx(53, 31, 60_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(52),
          cleared: "uncleared",
        }),
      ]),
      options,
      migrated(),
    );
    expect(steps.map((s) => [s.action.name, s.input])).toEqual([
      ["updateTransaction", { transactionId: id(52), amount: -60_000, sideOnly: true }],
      ["updateTransaction", { transactionId: id(53), cleared: "uncleared", sideOnly: true }],
      ["recordMigrationRun", { ynabPlanId: id(2), serverKnowledge: 8, ranAt: now }],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.find((t) => t.id === id(53))).toMatchObject({
      amount: 60_000,
      cleared: "uncleared",
    });
  });

  // updateTransaction removes the old other side itself; YNAB's delta also sends that side
  // deleted, as it does for a deleted pair (research R7). Deleting it again was refused.
  it("lets the edit remove the old other side when a transfer becomes an ordinary transaction (US2-AS4)", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -50_000, { category_id: id(23), payee_id: id(40) }),
        tx(53, 31, 50_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(52),
          deleted: true,
        }),
      ]),
      options,
      migrated(),
    );
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.map((t) => t.id)).not.toContain(id(53));
    expect(after.transactions.find((t) => t.id === id(52))).toMatchObject({
      categoryId: id(23),
      transferTransactionId: null,
    });
  });

  it("lets the edit remove the old other side when a transfer moves to another account (US2-AS4)", () => {
    const steps = planToSteps(
      deltaOf([
        tx(52, 30, -50_000, {
          transfer_account_id: id(32),
          payee_id: id(132),
          transfer_transaction_id: id(58),
          category_id: id(23),
        }),
        tx(53, 31, 50_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(52),
          deleted: true,
        }),
        tx(58, 32, 50_000, {
          transfer_account_id: id(30),
          payee_id: id(130),
          transfer_transaction_id: id(52),
        }),
      ]),
      options,
      migrated(),
    );
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.transactions.map((t) => t.id)).not.toContain(id(53));
    expect(after.transactions.find((t) => t.id === id(58))).toMatchObject({
      accountId: id(32),
      transferTransactionId: id(52),
    });
  });

  // YNAB's order within a delta is not documented, so none may matter (re-check of T047).
  it("moves a transfer to another account whatever the order of the delta", () => {
    const moved = tx(52, 30, -50_000, {
      transfer_account_id: id(32),
      payee_id: id(132),
      transfer_transaction_id: id(58),
      category_id: id(23),
    });
    const old = tx(53, 31, 50_000, {
      transfer_account_id: id(30),
      payee_id: id(130),
      transfer_transaction_id: id(52),
      deleted: true,
    });
    const added = tx(58, 32, 50_000, {
      transfer_account_id: id(30),
      payee_id: id(130),
      transfer_transaction_id: id(52),
    });
    for (const order of [
      [added, old, moved],
      [old, added, moved],
    ]) {
      const after = applySteps(
        planToSteps(deltaOf(order), options, migrated()),
        actor,
        "2026-12-12",
        migrated(),
      );
      expect(after.transactions.map((t) => t.id)).not.toContain(id(53));
      expect(after.transactions.find((t) => t.id === id(58))).toMatchObject({
        accountId: id(32),
        transferTransactionId: id(52),
      });
    }
  });

  it("hides a card's payment category when the delta carries only that category", () => {
    const { p } = richPlan();
    const card = (p.accounts ?? []).find((a) => a.id === id(31));
    const payment = (p.categories ?? []).find((c) => c.name === card?.name);
    const delta = read(
      { id: id(2), categories: [{ ...payment, hidden: true }] } as unknown as PlanDetail,
      { serverKnowledge: 8 },
    );
    const after = applySteps(
      planToSteps(delta, options, migrated()),
      actor,
      "2026-12-12",
      migrated(),
    );
    expect(after.categories.find((c) => c.id === payment?.id)?.hidden).toBe(true);
  });

  it("takes a known card's payment category from the stored link when the delta carries the card but not the category", () => {
    const { p } = richPlan();
    const card = (p.accounts ?? []).find((a) => a.id === id(31));
    const delta = read(
      { id: id(2), accounts: [{ ...card, note: "edited" }] } as unknown as PlanDetail,
      { serverKnowledge: 8 },
    );
    const steps = planToSteps(delta, options, migrated());
    expect(steps.map((s) => s.action.name)).toEqual(["updateAccount", "recordMigrationRun"]);
    const after = applySteps(steps, actor, "2026-12-12", migrated());
    expect(after.accounts.find((a) => a.id === id(31))?.note).toBe("edited");
  });
});

describe("the months YNAB has open (YR-36)", () => {
  const actor = `migration:ynab:${owner}`;
  const migrate = (lastMonth: string, start: ReturnType<typeof applySteps> | null = null) =>
    applySteps(
      planToSteps(read(plan({ last_month: lastMonth })), options, start),
      actor,
      "2026-12-12",
      start,
    );

  it("carries YNAB's last month, though nothing is assigned in it (L-48)", () => {
    expect(migrate("2027-03-01").plan.lastMonth).toBe("2027-03");
  });

  it("writes nothing on a re-run, and moves it forward when YNAB has opened more months", () => {
    const first = migrate("2027-03-01");
    const rerun = planToSteps(read(plan({ last_month: "2027-03-01" })), options, first);
    expect(rerun.map((s) => s.action.name)).toEqual(["recordMigrationRun"]);
    expect(migrate("2027-05-01", first).plan.lastMonth).toBe("2027-05");
  });
});

describe("YNAB's own payees (research R10, Payee.kind)", () => {
  const own = (n: number, name: string) => ({
    id: id(n),
    name,
    transfer_account_id: null,
    hidden: false,
    deleted: false,
  });
  const withOwn = () => {
    const p = plan();
    return {
      ...p,
      payees: [
        ...(p.payees ?? []),
        own(141, "Starting Balance"),
        own(142, "Starting Balance"),
        own(143, "Reconciliation Balance Adjustment"),
      ],
    } as PlanDetail;
  };
  const kinds = (steps: ReturnType<typeof planToSteps>) =>
    new Map(
      steps
        .filter((s) => s.action.name === "upsertPayee")
        .map((s) => {
          const input = s.input as { payeeId: string; kind: string };
          return [input.payeeId, input.kind];
        }),
    );

  it("gives YNAB's Starting Balance and Reconciliation Balance Adjustment payees their role, the first of a name by id", () => {
    const mapped = kinds(planToSteps(read(withOwn()), options));
    expect(mapped.get(id(141))).toBe("startingBalance");
    expect(mapped.get(id(142))).toBe("standard");
    expect(mapped.get(id(143))).toBe("reconciliationAdjustment");
    expect(mapped.get(id(40))).toBe("standard");
  });

  it("sets the role on a re-run over a plan stored before roles existed", () => {
    const first = planToSteps(read(withOwn()), options);
    const stored = applySteps(first, `migration:ynab:${owner}`, "2026-12-12");
    const before = {
      ...stored,
      payees: stored.payees.map((p) => ({ ...p, kind: "standard" as const })),
    };
    const again = kinds(planToSteps(read(withOwn()), options, before));
    expect([...again]).toEqual([
      [id(141), "startingBalance"],
      [id(143), "reconciliationAdjustment"],
    ]);
  });

  it("keeps a role where the stored plan has it, so a re-run never gives it twice (review F1)", () => {
    const p = plan();
    const first = {
      ...p,
      payees: [...(p.payees ?? []), own(142, "Starting Balance")],
    } as PlanDetail;
    const stored = applySteps(
      planToSteps(read(first), options),
      `migration:ynab:${owner}`,
      "2026-12-12",
    );
    const ours = {
      id: id(150),
      planId: stored.plan.id,
      name: "Reconciliation Balance Adjustment",
      transferAccountId: null,
      hidden: false,
      kind: "reconciliationAdjustment" as const,
      renameOnImport: true,
      categorization: "history" as const,
      defaultCategoryId: null,
    };
    const withOurs = { ...stored, payees: [...stored.payees, ours] };
    // YNAB now has a lower-id Starting Balance and its own adjustment payee.
    const steps = planToSteps(read(withOwn()), options, withOurs);
    expect([...kinds(steps)]).toEqual([
      [id(141), "standard"],
      [id(143), "standard"],
    ]);
    const after = applySteps(steps, `migration:ynab:${owner}`, "2026-12-12", withOurs);
    expect(after.payees.filter((x) => x.kind !== "standard").map((x) => x.id)).toEqual([
      id(142),
      id(150),
    ]);
  });
});

describe("targets and snoozes (T039, FR-023, research R2 and R11)", () => {
  const actor = `migration:ynab:${owner}`;
  // The plan read sends a target's date as `goal_target_month`, the whole date despite the name;
  // its `goal_target_month`, which `/months/{month}` sends, is absent (live Lab read, 2026-12-20).
  const goal = (type: string, target: number, created: string | null, extra: object = {}) => ({
    goal_type: type,
    goal_target: target,
    goal_cadence: null,
    goal_cadence_frequency: null,
    goal_day: null,
    goal_target_month: null,
    goal_needs_whole_amount: null,
    goal_creation_month: created,
    goal_snoozed_at: null,
    ...extra,
  });
  const goals: Record<number, object> = {
    22: goal("TBD", 0, "2026-12-01", { goal_target_month: "2027-04-01" }),
    23: goal("NEED", 600_000, "2026-12-01", {
      goal_cadence: 1,
      goal_cadence_frequency: 1,
      goal_day: 15,
      goal_needs_whole_amount: false,
    }),
    24: goal("NEED", 1_200_000, "2026-11-01", {
      goal_cadence: 13,
      goal_cadence_frequency: 1,
      goal_target_month: "2027-11-30",
      goal_needs_whole_amount: true,
    }),
    25: goal("NEED", 100_000, "2026-12-12", {
      goal_cadence: 2,
      goal_cadence_frequency: 1,
      goal_day: 1,
      goal_needs_whole_amount: true,
    }),
    26: goal("NEED", 300_000, "2026-12-01", {
      goal_cadence: 0,
      goal_target_month: "2027-01-31",
      goal_needs_whole_amount: true,
    }),
    27: goal("TB", 5_000_000, "2026-11-01"),
    28: goal("MF", 200_000, "2026-11-01", { goal_cadence: 1, goal_cadence_frequency: 1 }),
    // A debt target on a category with no loan link: YNAB's API does not publish the link.
    29: goal("DEBT", 900_000, "2026-11-01", {
      goal_cadence: 1,
      goal_cadence_frequency: 1,
      goal_day: 5,
    }),
    // An older spending target YNAB holds with no rollover choice (both real plans).
    34: goal("NEED", 50_000, "2026-11-01", { goal_cadence: 1, goal_cadence_frequency: 1 }),
    // YNAB's starter target: no amount, no creation date, no figure published (Lab L-96).
    35: goal("NEED", 0, null, {
      goal_cadence: 2,
      goal_cadence_frequency: 1,
      goal_day: 6,
      goal_needs_whole_amount: true,
    }),
  };
  const snoozed = (n: number, at: string) => ({
    ...category(n, id(12), `c${String(n)}`),
    goal_snoozed_at: at,
  });
  const goalPlan = (edits: Record<number, object | null> = {}, months?: object[]) => {
    const withGoal = (n: number, groupId: string, name: string) => {
      const edit = edits[n];
      return category(
        n,
        groupId,
        name,
        edit === null ? goal("", 0, null, { goal_type: null }) : { ...goals[n], ...edit },
      );
    };
    return plan({
      categories: [
        category(20, id(10), "Inflow: Ready to Assign", { internal: true }),
        category(21, id(10), "Uncategorized", { internal: true }),
        withGoal(22, id(11), names.card),
        ...[23, 24, 25, 26, 27, 28, 29, 34, 35].map((n) => withGoal(n, id(12), `c${String(n)}`)),
      ],
      months: (months ?? [
        // A snooze before the target's creation date: an edit reset the date (real plan).
        month("2026-11-01", { categories: [snoozed(23, "2026-11-20T15:00:00.000Z")] }),
        month("2026-12-01", {
          categories: [
            snoozed(24, "2026-12-05T15:00:00.000Z"),
            // A starter target holds no target here, so its snooze has nothing to silence.
            snoozed(35, "2026-12-06T15:00:00.000Z"),
            category(27, id(12), "c27"),
          ],
        }),
      ]) as PlanDetail["months"],
    } as Partial<PlanDetail>);
  };
  const inputs = (steps: ReturnType<typeof planToSteps>, action: string) =>
    steps.filter((s) => s.action.name === action).map((s) => s.input);

  it("takes the date from goal_target_date, the field the SDK documents, should a read send it", () => {
    const sent = goalPlan({ 26: { goal_target_date: "2027-02-28" } });
    expect(inputs(planToSteps(read(sent), options), "setTarget")).toContainEqual(
      expect.objectContaining({ categoryId: id(26), dueDate: "2027-02-28" }),
    );
  });

  it("maps each goal type and cadence to setTarget, keeping YNAB's creation date", () => {
    expect(inputs(planToSteps(read(goalPlan()), options), "setTarget")).toEqual([
      // A card's pay-off target keeps `goal_target` as given (R11).
      {
        categoryId: id(22),
        kind: "targetBalanceByDate",
        amount: 0,
        dueDate: "2027-04-01",
        month: "2026-12",
        createdOn: "2026-12-01",
      },
      {
        categoryId: id(23),
        kind: "neededForSpending",
        amount: 600_000,
        cadence: 1,
        cadenceFrequency: 1,
        day: 15,
        wholeAmount: false,
        month: "2026-12",
        createdOn: "2026-12-01",
      },
      {
        categoryId: id(24),
        kind: "neededForSpending",
        amount: 1_200_000,
        cadence: 13,
        cadenceFrequency: 1,
        dueDate: "2027-11-30",
        wholeAmount: true,
        month: "2026-11",
        createdOn: "2026-11-01",
      },
      {
        categoryId: id(25),
        kind: "neededForSpending",
        amount: 100_000,
        cadence: 2,
        cadenceFrequency: 1,
        day: 1,
        wholeAmount: true,
        month: "2026-12",
        createdOn: "2026-12-12",
      },
      {
        categoryId: id(26),
        kind: "neededForSpending",
        amount: 300_000,
        cadence: 0,
        dueDate: "2027-01-31",
        wholeAmount: true,
        month: "2026-12",
        createdOn: "2026-12-01",
      },
      {
        categoryId: id(27),
        kind: "targetBalance",
        amount: 5_000_000,
        month: "2026-11",
        createdOn: "2026-11-01",
      },
      {
        categoryId: id(28),
        kind: "monthlySavings",
        amount: 200_000,
        cadence: 1,
        cadenceFrequency: 1,
        month: "2026-11",
        createdOn: "2026-11-01",
      },
      {
        categoryId: id(29),
        kind: "debtPayment",
        amount: 900_000,
        cadence: 1,
        cadenceFrequency: 1,
        day: 5,
        month: "2026-11",
        createdOn: "2026-11-01",
      },
      // No rollover choice is "refill up to", as the analysis reads it (level A, doc 03 §6).
      {
        categoryId: id(34),
        kind: "neededForSpending",
        amount: 50_000,
        cadence: 1,
        cadenceFrequency: 1,
        wholeAmount: false,
        month: "2026-11",
        createdOn: "2026-11-01",
      },
    ]);
  });

  it("carries each month's snooze from that month's category, not from the time's month", () => {
    expect(inputs(planToSteps(read(goalPlan()), options), "snoozeTarget")).toEqual([
      {
        categoryId: id(23),
        month: "2026-11",
        snoozed: true,
        snoozedAt: "2026-11-20T15:00:00.000Z",
      },
      {
        categoryId: id(24),
        month: "2026-12",
        snoozed: true,
        snoozedAt: "2026-12-05T15:00:00.000Z",
      },
    ]);
  });

  it("is accepted by the Actions, and a rerun applies nothing (SC-002, US8-AS2)", () => {
    const stored = applySteps(planToSteps(read(goalPlan()), options), actor, "2026-12-12");
    expect(stored.targets.map((t) => t.categoryId)).toEqual(
      [22, 23, 24, 25, 26, 27, 28, 29, 34].map(id),
    );
    expect(stored.targetSnoozes).toHaveLength(2);
    const rerun = planToSteps(read(goalPlan()), options, stored);
    expect(rerun.map((s) => s.action.name)).toEqual(["recordMigrationRun"]);
  });

  it("applies only what changed: a changed target, a removed one, a cleared snooze", () => {
    const stored = applySteps(planToSteps(read(goalPlan()), options), actor, "2026-12-12");
    const changed = goalPlan(
      { 23: { goal_target: 700_000 }, 27: null, 28: { goal_target: 0, goal_creation_month: null } },
      [
        month("2026-11-01", { categories: [snoozed(23, "2026-11-20T15:00:00.000Z")] }),
        month("2026-12-01", { categories: [category(24, id(12), "c24")] }),
      ],
    );
    const steps = planToSteps(read(changed), options, stored);
    expect(
      steps.map((s) => [s.action.name, (s.input as { categoryId?: string }).categoryId]),
    ).toEqual([
      ["setTarget", id(23)],
      ["snoozeTarget", id(24)],
      // A target YNAB no longer holds, and one that became a starter target, are removed.
      ["removeTarget", id(27)],
      ["removeTarget", id(28)],
      ["recordMigrationRun", undefined],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", stored);
    expect(after.targets.find((t) => t.categoryId === id(23))?.amount).toBe(700_000);
    expect(after.targetSnoozes.map((s) => s.categoryId)).toEqual([id(23)]);
  });

  it("leaves a target or snooze a delta read does not carry as it is", () => {
    const stored = applySteps(planToSteps(read(goalPlan()), options), actor, "2026-12-12");
    const delta = plan({
      categories: [category(23, id(12), "c23", { ...goals[23], goal_target: 700_000 })],
      accounts: [],
      payees: [],
      // Its month carries a cleared snooze for a category the delta does not list.
      months: [month("2026-12-01", { categories: [category(24, id(12), "c24")] })],
    });
    const steps = planToSteps(read(delta), options, stored);
    expect(
      steps.map((s) => [s.action.name, (s.input as { categoryId?: string }).categoryId]),
    ).toEqual([
      ["setTarget", id(23)],
      ["snoozeTarget", id(24)],
      ["recordMigrationRun", undefined],
    ]);
  });

  it.each([
    ["goal_type", 24, { goal_type: "NEED", goal_cadence: 1, goal_target_month: null }],
    ["goal_cadence", 24, { goal_cadence: 1 }],
    ["goal_cadence_frequency", 24, { goal_cadence_frequency: 2 }],
    ["goal_day", 23, { goal_day: 16 }],
    ["goal_target_month", 24, { goal_target_month: "2027-10-31" }],
    ["goal_needs_whole_amount", 23, { goal_needs_whole_amount: true }],
    ["goal_creation_month", 23, { goal_creation_month: "2026-11-01" }],
    ["goal_type", 27, { goal_type: "TBD", goal_target_month: "2027-06-01" }],
    ["goal_type alone", 28, { goal_type: "DEBT" }],
  ])("sets the target again when YNAB changed its %s", (_, n, edit) => {
    const stored = applySteps(planToSteps(read(goalPlan()), options), actor, "2026-12-12");
    const steps = planToSteps(read(goalPlan({ [n]: edit })), options, stored);
    expect(
      steps.map((s) => [s.action.name, (s.input as { categoryId?: string }).categoryId]),
    ).toEqual([
      ["setTarget", id(n)],
      ["recordMigrationRun", undefined],
    ]);
  });
});

describe("scheduled transactions (T040, FR-023, research R11)", () => {
  const actor = `migration:ynab:${owner}`;
  const schedule = (n: number, extra: object = {}) => ({
    id: id(n),
    date_first: "2026-12-20",
    date_next: "2026-12-20",
    frequency: "monthly",
    amount: -50_000,
    memo: null,
    flag_color: null,
    account_id: id(30),
    payee_id: id(40),
    category_id: id(23),
    transfer_account_id: null,
    deleted: false,
    ...extra,
  });
  const schedulePart = (n: number, parent: number, amount: number, extra: object = {}) => ({
    id: id(n),
    scheduled_transaction_id: id(parent),
    amount,
    memo: null,
    payee_id: null,
    category_id: id(23),
    transfer_account_id: null,
    deleted: false,
    ...extra,
  });
  const schedules = [
    schedule(60, {
      date_first: "2026-11-05",
      date_next: "2027-01-05",
      memo: "rent",
      flag_color: "red",
    }),
    schedule(61, { frequency: "twiceAMonth" }),
    // A transfer's payee is the other account's, derived by the Action (FR-015).
    schedule(62, {
      frequency: "never",
      amount: -100_000,
      payee_id: id(131),
      category_id: null,
      transfer_account_id: id(31),
    }),
    schedule(63, { frequency: "yearly", category_id: null }),
    // Deleted before it was ever migrated: nothing to do.
    schedule(64, { deleted: true }),
  ];
  const parts = [schedulePart(70, 63, -30_000), schedulePart(71, 63, -20_000, { memo: "b" })];
  const base = plan();
  const withSchedules = (s: readonly object[] = schedules, p: readonly object[] = parts) =>
    plan({
      categories: [...(base.categories ?? []), category(24, id(12), "Rent")],
      accounts: [...(base.accounts ?? []), account(34, "Savings", "savings")],
      payees: [
        ...(base.payees ?? []),
        { id: id(41), name: "Landlord", transfer_account_id: null, hidden: false, deleted: false },
      ],
      scheduled_transactions: s,
      scheduled_subtransactions: p,
    } as Partial<PlanDetail>);
  const migrated = () =>
    applySteps(planToSteps(read(withSchedules()), options), actor, "2026-12-12");
  const named = (steps: ReturnType<typeof planToSteps>) =>
    steps.map((s) => [
      s.action.name,
      (s.input as { scheduledTransactionId?: string }).scheduledTransactionId,
    ]);

  it("creates each schedule and its parts with YNAB's ids and dates as given", () => {
    const steps = planToSteps(read(withSchedules()), options);
    expect(
      steps.filter((s) => s.action.name === "createScheduledTransaction").map((s) => s.input),
    ).toEqual([
      {
        scheduledTransactionId: id(60),
        accountId: id(30),
        frequency: "monthly",
        date: "2027-01-05",
        dateFirst: "2026-11-05",
        amount: -50_000,
        payeeId: id(40),
        categoryId: id(23),
        memo: "rent",
        flagColor: "red",
      },
      {
        scheduledTransactionId: id(61),
        accountId: id(30),
        frequency: "twiceAMonth",
        date: "2026-12-20",
        amount: -50_000,
        payeeId: id(40),
        categoryId: id(23),
      },
      {
        scheduledTransactionId: id(62),
        accountId: id(30),
        frequency: "never",
        date: "2026-12-20",
        amount: -100_000,
        transferAccountId: id(31),
      },
      {
        scheduledTransactionId: id(63),
        accountId: id(30),
        frequency: "yearly",
        date: "2026-12-20",
        amount: -50_000,
        payeeId: id(40),
        subtransactions: [
          { subtransactionId: id(70), amount: -30_000, categoryId: id(23) },
          { subtransactionId: id(71), amount: -20_000, categoryId: id(23), memo: "b" },
        ],
      },
    ]);
    const stored = migrated();
    expect(stored.scheduledTransactions.map((s) => [s.id, s.dateFirst, s.dateNext])).toEqual([
      [id(60), "2026-11-05", "2027-01-05"],
      [id(61), "2026-12-20", "2026-12-20"],
      [id(62), "2026-12-20", "2026-12-20"],
      [id(63), "2026-12-20", "2026-12-20"],
    ]);
    expect(stored.scheduledSubtransactions.map((p) => p.id)).toEqual([id(70), id(71)]);
  });

  it.each([
    "never",
    "daily",
    "weekly",
    "everyOtherWeek",
    "twiceAMonth",
    "every4Weeks",
    "monthly",
    "everyOtherMonth",
    "every3Months",
    "every4Months",
    "twiceAYear",
    "yearly",
    "everyOtherYear",
  ])("carries the frequency %s", (frequency) => {
    const stored = applySteps(
      planToSteps(read(withSchedules([schedule(60, { frequency })], [])), options),
      actor,
      "2026-12-12",
    );
    expect(stored.scheduledTransactions.map((s) => s.frequency)).toEqual([frequency]);
  });

  it("takes a transfer from a tracking account with no category, as the active real plan holds one", () => {
    const tracking = plan({
      accounts: [
        ...(plan().accounts ?? []),
        account(33, "Brokerage", "otherAsset", { on_budget: false }),
      ],
      scheduled_transactions: [
        schedule(60, {
          account_id: id(33),
          payee_id: id(130),
          category_id: null,
          transfer_account_id: id(30),
        }),
      ],
    } as Partial<PlanDetail>);
    const stored = applySteps(planToSteps(read(tracking), options), actor, "2026-12-12");
    expect(stored.scheduledTransactions[0]).toMatchObject({
      accountId: id(33),
      transferAccountId: id(30),
      categoryId: null,
    });
  });

  it("applies nothing on a rerun (SC-002, US8-AS2)", () => {
    expect(named(planToSteps(read(withSchedules()), options, migrated()))).toEqual([
      ["recordMigrationRun", undefined],
    ]);
  });

  it("applies only what changed: an edited schedule, a deleted one, an edited part", () => {
    const stored = migrated();
    const edited = withSchedules(
      [
        schedule(60, {
          date_first: "2026-11-05",
          date_next: "2027-02-05",
          memo: "rent",
          flag_color: "red",
        }),
        schedule(61, { deleted: true }),
        schedules[2] ?? schedule(62),
        // Its part grows by 5,000, so the schedule does too: YNAB keeps the parts adding up.
        schedule(63, { frequency: "yearly", category_id: null, amount: -55_000 }),
        ...schedules.slice(4),
      ],
      [schedulePart(70, 63, -35_000), schedulePart(71, 63, -20_000, { memo: "b" })],
    );
    const steps = planToSteps(read(edited), options, stored);
    expect(named(steps)).toEqual([
      ["updateScheduledTransaction", id(60)],
      ["updateScheduledTransaction", id(63)],
      ["deleteScheduledTransaction", id(61)],
      ["recordMigrationRun", undefined],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", stored);
    // YNAB's anchor stays: an entered occurrence moved the next date, not the schedule.
    expect(after.scheduledTransactions.find((s) => s.id === id(60))).toMatchObject({
      dateFirst: "2026-11-05",
      dateNext: "2027-02-05",
    });
    expect(after.scheduledTransactions.map((s) => s.id)).not.toContain(id(61));
    expect(after.scheduledSubtransactions.map((p) => p.amount)).toEqual([-35_000, -20_000]);
  });

  it.each([
    ["amount", { amount: -60_000 }],
    ["frequency", { frequency: "yearly" }],
    ["memo", { memo: "rent!" }],
    ["flag", { flag_color: "blue" }],
    ["account", { account_id: id(31) }],
    ["category", { category_id: id(24) }],
    ["payee", { payee_id: id(41) }],
    ["transfer", { payee_id: id(131), category_id: null, transfer_account_id: id(31) }],
    // YNAB re-anchored it on its next date (Lab L-98): only the anchor moves.
    ["anchor", { date_first: "2027-01-05" }],
  ])("updates a schedule when YNAB changed its %s", (_, edit) => {
    const base = {
      date_first: "2026-11-05",
      date_next: "2027-01-05",
      memo: "rent",
      flag_color: "red",
    };
    const stored = migrated();
    const steps = planToSteps(
      read(withSchedules([schedule(60, { ...base, ...edit }), ...schedules.slice(1)])),
      options,
      stored,
    );
    expect(named(steps)).toEqual([
      ["updateScheduledTransaction", id(60)],
      ["recordMigrationRun", undefined],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", stored);
    expect(after.scheduledTransactions.find((x) => x.id === id(60))?.dateFirst).toBe(
      "date_first" in edit ? edit.date_first : "2026-11-05",
    );
  });

  it("updates a transfer schedule when YNAB moved its other side", () => {
    const stored = migrated();
    const moved = schedules.map((x) =>
      x.id === id(62) ? { ...x, payee_id: id(134), transfer_account_id: id(34) } : x,
    );
    const steps = planToSteps(read(withSchedules(moved)), options, stored);
    expect(named(steps)).toEqual([
      ["updateScheduledTransaction", id(62)],
      ["recordMigrationRun", undefined],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", stored);
    expect(after.scheduledTransactions.find((x) => x.id === id(62))?.transferAccountId).toBe(
      id(34),
    );
  });

  it("removes a part YNAB deleted, and adds the one it added", () => {
    const stored = migrated();
    const steps = planToSteps(
      read(
        withSchedules(
          [...schedules.slice(0, 3), schedule(63, { frequency: "yearly", category_id: null })],
          [
            schedulePart(70, 63, -30_000),
            schedulePart(71, 63, -20_000, { deleted: true }),
            schedulePart(72, 63, -20_000),
          ],
        ),
      ),
      options,
      stored,
    );
    const after = applySteps(steps, actor, "2026-12-12", stored);
    expect(after.scheduledSubtransactions.map((x) => x.id)).toEqual([id(70), id(72)]);
  });

  it("takes a part a delta read carries without its schedule, and keeps the parts it leaves out", () => {
    const stored = migrated();
    const delta = plan({
      categories: [],
      accounts: [],
      payees: [],
      months: [],
      scheduled_transactions: [],
      scheduled_subtransactions: [schedulePart(71, 63, -20_000, { memo: "c" })],
    });
    const steps = planToSteps(read(delta), options, stored);
    expect(named(steps)).toEqual([
      ["updateScheduledTransaction", id(63)],
      ["recordMigrationRun", undefined],
    ]);
    const after = applySteps(steps, actor, "2026-12-12", stored);
    expect(after.scheduledSubtransactions.map((p) => [p.id, p.memo])).toEqual([
      [id(70), null],
      [id(71), "c"],
    ]);
  });

  it("brings a loan's interest and escrow entries as facts, and a rerun writes none", () => {
    const loan = plan({
      transactions: [
        tx(90, 32, -5_000, { debt_transaction_type: "interest" }),
        tx(91, 32, -2_000, { debt_transaction_type: "escrow" }),
      ],
    } as Partial<PlanDetail>);
    const stored = applySteps(planToSteps(read(loan), options), actor, "2026-12-12");
    expect(stored.transactions.map((t) => t.debtTransactionType)).toEqual(["interest", "escrow"]);
    expect(named(planToSteps(read(loan), options, stored))).toEqual([
      ["recordMigrationRun", undefined],
    ]);
  });
});

describe("a loan kept in step over a plan where it was paired (feature 004, FR-004, FR-005)", () => {
  const actor = `migration:ynab:${owner}`;
  const names = (steps: ReturnType<typeof planToSteps>) => steps.map((s) => s.action.name);
  const typed = (type: string) => {
    const p = plan();
    p.accounts = (p.accounts ?? []).map((a) =>
      a.id === id(32) ? ({ ...a, type } as typeof a) : a,
    );
    return p;
  };

  it("carries a loan's type changed in YNAB, and sends nothing when it is unchanged (YR-90)", () => {
    const stored = applySteps(planToSteps(read(plan()), options), actor, "2026-12-12");
    expect(names(planToSteps(read(plan()), options, stored))).toEqual(["recordMigrationRun"]);
    const steps = planToSteps(read(typed("personalLoan")), options, stored);
    expect(names(steps)).toEqual(["updateAccount", "recordMigrationRun"]);
    expect(inputOf(steps, "updateAccount")).toEqual({ accountId: id(32), type: "personalLoan" });
    const after = applySteps(steps, actor, "2026-12-12", stored);
    const before = stored.accounts.find((a) => a.id === id(32));
    expect(after.accounts.find((a) => a.id === id(32))).toEqual({
      ...before,
      type: "personalLoan",
    });
  });

  it("runs over a plan whose owner paired the loan, whatever YNAB holds in the category", () => {
    const first = applySteps(planToSteps(read(plan()), options), actor, "2026-12-12");
    const paired = {
      ...first,
      categories: first.categories.map((c) =>
        c.id === id(23) ? { ...c, linkedAccountId: id(32) } : c,
      ),
    };
    const later = plan({
      transactions: [
        // A payment to the loan in no category, and spending in the paired category.
        tx(90, 30, -5_000, {
          transfer_account_id: id(32),
          transfer_transaction_id: id(91),
          payee_id: id(132),
        }),
        tx(91, 32, 5_000, {
          transfer_account_id: id(30),
          transfer_transaction_id: id(90),
          payee_id: id(130),
        }),
        tx(92, 30, -7_000, { category_id: id(23) }),
      ],
      categories: (plan().categories ?? []).map((c) =>
        c.id === id(23)
          ? {
              ...c,
              goal_type: "MF",
              goal_cadence: 1,
              goal_cadence_frequency: 1,
              goal_target: 200_000,
              goal_creation_month: "2026-12-01",
            }
          : c,
      ),
    } as Partial<PlanDetail>);
    const after = applySteps(
      planToSteps(read(later), options, paired),
      actor,
      "2026-12-12",
      paired,
    );
    expect(after.transactions.map((t) => [t.id, t.categoryId])).toEqual(
      expect.arrayContaining([
        [id(90), null],
        [id(92), id(23)],
      ]) as unknown,
    );
    expect(after.targets).toMatchObject([{ categoryId: id(23), kind: "monthlySavings" }]);
    expect(names(planToSteps(read(later), options, after))).toEqual(["recordMigrationRun"]);
  });
});

describe("YNAB's imports, matches and renaming rules (T047, US9, research R13)", () => {
  const actor = `migration:ynab:${owner}`;
  const importId = "YNAB:-80000:2026-11-05:1";
  /** The rich plan, its card spending imported and matched, with more imports beside it. */
  const imported = () => {
    const { p, movements } = richPlan();
    p.payees = [
      ...(p.payees ?? []),
      { id: id(41), name: "Café", transfer_account_id: null, hidden: false, deleted: false },
    ] as NonNullable<PlanDetail["payees"]>;
    p.categories = [
      ...(p.categories ?? []),
      category(24, id(10), "Credit Card Interest", { internal: true }),
    ] as NonNullable<PlanDetail["categories"]>;
    const transactions = (p.transactions ?? []).map((t) =>
      // An imported transfer: its payee follows the other account, so no rule (correctionRule).
      t.id === id(52)
        ? { ...t, import_id: "YNAB:-50000:2026-11-05:1", import_payee_name: "CARD PAYMENT" }
        : t.id === id(51)
          ? {
              ...t,
              payee_id: id(40),
              import_id: importId,
              import_payee_name: "SHOP 77",
              import_payee_name_original: "SHOP 77 BOGOTA",
              matched_transaction_id: id(60),
            }
          : t,
    );
    p.transactions = [
      ...transactions,
      // The same imported text corrected twice: the later correction is the rule (R13).
      tx(57, 30, -2_000, {
        date: "2026-11-10",
        payee_id: id(40),
        import_id: "YNAB:-2000:2026-11-10:1",
        import_payee_name: "COFFEE 9",
        approved: false,
      }),
      tx(58, 30, -2_500, {
        date: "2026-11-20",
        payee_id: id(41),
        import_id: "YNAB:-2500:2026-11-20:1",
        import_payee_name: "coffee 9",
      }),
      // An import whose payee carries its own text, in another case: nothing was corrected.
      tx(59, 30, -3_000, {
        payee_id: id(40),
        import_id: "YNAB:-3000:2026-11-05:1",
        import_payee_name: names.shop.toUpperCase(),
      }),
      tx(63, 31, -4_000, { category_id: id(24) }),
    ] as NonNullable<PlanDetail["transactions"]>;
    const history = [
      // The import the match folded in: deleted in YNAB, and naming its live row.
      tx(60, 31, -80_000, {
        date: "2026-11-06",
        cleared: "uncleared",
        approved: false,
        import_id: importId,
        import_payee_name: "SHOP 77",
        import_payee_name_original: "SHOP 77 BOGOTA",
        matched_transaction_id: id(51),
        deleted: true,
      }),
      // An earlier import that once matched the same row, which no longer names it: no partner.
      tx(64, 31, -80_000, { matched_transaction_id: id(51), deleted: true }),
      tx(61, 30, -5_000, { import_id: "YNAB:-5000:2026-11-02:1", deleted: true }),
      tx(62, 30, -1_000, { deleted: true }),
    ];
    return { p, movements, history };
  };
  const migrate = (history: boolean) => {
    const plan = imported();
    const given = read(plan.p, {
      moneyMovements: plan.movements,
      transactionHistory: history ? plan.history : [],
    });
    return { given, state: applySteps(planToSteps(given, options), actor, "2026-12-12") };
  };

  it("carries import ids, imported payee names, matches, partners and approval (US9-AS1)", () => {
    const { given, state } = migrate(true);
    expect(state.transactions.find((t) => t.id === id(51))).toMatchObject({
      importId,
      importPayeeName: "SHOP 77",
      importPayeeNameOriginal: "SHOP 77 BOGOTA",
      matchedTransactionId: id(60),
    });
    expect(state.transactions.find((t) => t.id === id(57))?.approved).toBe(false);
    expect(state.matchedPartners).toEqual([
      {
        id: id(60),
        planId: id(2),
        transactionId: id(51),
        fields: {
          date: "2026-11-06",
          amount: -80_000,
          payeeId: null,
          categoryId: null,
          memo: null,
          cleared: "uncleared",
          approved: false,
          flagColor: null,
          importId,
          importPayeeName: "SHOP 77",
          importPayeeNameOriginal: "SHOP 77 BOGOTA",
        },
        enteredBefore: null,
      },
    ]);
    // Re-running on the same plan changes nothing (SC-004).
    expect(planToSteps(given, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  it("keeps a match whose partner YNAB did not return, with no partner (R13 fallback)", () => {
    const { state } = migrate(false);
    expect(state.transactions.find((t) => t.id === id(51))?.matchedTransactionId).toBe(id(60));
    expect(state.matchedPartners).toEqual([]);
  });

  it("blocks the import ids of YNAB's deleted imports, not one a live row holds (R3)", () => {
    expect(
      migrate(true).state.blockedImportIds.map((b) => [b.accountId, b.importId, b.blockedAt]),
    ).toEqual([[id(30), "YNAB:-5000:2026-11-02:1", now]]);
  });

  it("implies an IS rule from each corrected imported payee, the latest winning (US9-AS3)", () => {
    // The match's text is no correction: its payee was entered before the import arrived.
    expect(
      migrate(true).state.payeeRenameRules.map((r) => [r.operator, r.operand, r.payeeId]),
    ).toEqual([["is", "coffee 9", id(41)]]);
  });

  it("blocks the import id of an import a later run deletes (R3)", () => {
    const { state } = migrate(true);
    const delta = read(
      { id: id(2), transactions: [tx(57, 30, -2_000, { deleted: true })] } as PlanDetail,
      { serverKnowledge: 8 },
    );
    const after = applySteps(planToSteps(delta, options, state), actor, "2026-12-12", state);
    expect(after.blockedImportIds.map((b) => b.importId)).toContain("YNAB:-2000:2026-11-10:1");
  });

  it("maps YNAB's Credit Card Interest category to its own kind (L-110)", () => {
    const { state } = migrate(true);
    expect(state.categories.find((c) => c.id === id(24))).toMatchObject({
      kind: "creditCardInterest",
      name: "Credit Card Interest",
    });
    expect(state.transactions.find((t) => t.id === id(63))?.categoryId).toBe(id(24));
  });

  // Lab L-126, read again 2026-12-22: after unmatching a split whose total changed, YNAB's API
  // still lists its match and import id beside the import it brought back; the web app does not.
  it("carries a match YNAB undid as undone, its import id left to the import that came back (L-126)", () => {
    const { p, movements } = imported();
    const undone = { import_id: "YNAB:-4000:2026-12-20:1", import_payee_name: "BANK" };
    p.transactions = [
      ...(p.transactions ?? []),
      tx(66, 31, -4_000, { ...undone, approved: false }),
      tx(67, 31, -5_000, { ...undone, matched_transaction_id: id(66) }),
    ] as NonNullable<PlanDetail["transactions"]>;
    const given = read(p, { moneyMovements: movements });
    const state = applySteps(planToSteps(given, options), actor, "2026-12-22");
    expect(state.transactions.find((t) => t.id === id(66))?.importId).toBe(undone.import_id);
    expect(state.transactions.find((t) => t.id === id(67))).toMatchObject({
      importId: null,
      importPayeeName: null,
      matchedTransactionId: null,
    });
    expect(compareFacts(state, p)).toEqual([]);
    expect(planToSteps(given, options, state).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
  });

  // The Lab plan after its Fresh Start (2026-12-22): two Credit Card Interest categories.
  describe("a plan YNAB gives two Credit Card Interest categories", () => {
    const two = () => {
      const { p, movements, history } = imported();
      p.categories = [
        ...(p.categories ?? []),
        category(25, id(10), "Credit Card Interest", { internal: true }),
      ] as NonNullable<PlanDetail["categories"]>;
      p.transactions = [
        ...(p.transactions ?? []),
        tx(64, 31, -1_500, { category_id: id(25) }),
      ] as NonNullable<PlanDetail["transactions"]>;
      const partner = history.map((h) => (h.id === id(60) ? { ...h, category_id: id(25) } : h));
      return read(p, { moneyMovements: movements, transactionHistory: partner });
    };

    it("keeps one, the first by id, with every charge in it, and a re-run changes nothing", () => {
      const state = applySteps(planToSteps(two(), options), actor, "2026-12-12");
      expect(
        state.categories.filter((c) => c.kind === "creditCardInterest").map((c) => c.id),
      ).toEqual([id(24)]);
      for (const n of [63, 64])
        expect(state.transactions.find((t) => t.id === id(n))?.categoryId).toBe(id(24));
      expect(state.matchedPartners.map((m) => m.fields.categoryId)).toEqual([id(24)]);
      expect(planToSteps(two(), options, state).map((s) => s.action.name)).toEqual([
        "recordMigrationRun",
      ]);
    });

    it("takes the money moves of both to the one kept, and leaves out one between them", () => {
      const given = two();
      const [first] = imported().movements;
      if (first === undefined) throw new Error("no movement in the fixture");
      const moved = (n: number, from: string | null, to: string | null) => ({
        ...first,
        id: id(n),
        from_category_id: from,
        to_category_id: to,
      });
      const moneyMovements = [
        first,
        moved(92, null, id(25)),
        moved(93, id(25), id(23)),
        moved(94, id(25), id(24)),
      ];
      const state = applySteps(
        planToSteps({ ...given, moneyMovements }, options),
        actor,
        "2026-12-12",
      );
      expect(state.moneyMovements.map((m) => [m.id, m.fromCategoryId, m.toCategoryId])).toEqual([
        [first.id, first.from_category_id, first.to_category_id],
        [id(92), null, id(24)],
        [id(93), id(24), id(23)],
      ]);
    });

    it("still refuses an internal category of another name beside it", () => {
      const given = two();
      const other = category(26, id(10), "Another", { internal: true });
      const plan = {
        ...given.plan,
        categories: [...(given.plan.categories ?? []), other],
      } as PlanDetail;
      expect(() => planToSteps({ ...given, plan }, options)).toThrow(MigrationRefused);
    });

    it("keeps the one the stored plan holds when YNAB adds one with a lower id", () => {
      const { state } = migrate(true);
      const given = two();
      const added = {
        ...given,
        plan: {
          ...given.plan,
          categories: (given.plan.categories ?? []).map((c) =>
            c.id === id(25) ? { ...c, id: id(3) } : c,
          ),
          transactions: (given.plan.transactions ?? []).map((t) =>
            t.id === id(64) ? { ...t, category_id: id(3) } : t,
          ),
        },
        transactionHistory: read(given.plan, { transactionHistory: imported().history })
          .transactionHistory,
      };
      const after = applySteps(planToSteps(added, options, state), actor, "2026-12-12", state);
      expect(after.transactions.find((t) => t.id === id(64))?.categoryId).toBe(id(24));
    });
  });

  // Delta runs between which a member matches or unmatches in YNAB (review of US9).
  const later = (
    state: ReturnType<typeof applySteps>,
    transactions: object[],
    history: object[],
  ) => {
    const delta = read({ id: id(2), transactions } as unknown as PlanDetail, {
      serverKnowledge: 9,
      transactionHistory: [...imported().history, ...history],
    });
    const after = applySteps(planToSteps(delta, options, state), actor, "2026-12-12", state);
    // A second run on the same read changes nothing (SC-004).
    expect(planToSteps(delta, options, after).map((s) => s.action.name)).toEqual([
      "recordMigrationRun",
    ]);
    return after;
  };
  const laterImport = "YNAB:-4000:2026-11-05:1";
  const withImport = () => {
    const { state } = migrate(true);
    const row = tx(70, 31, -4_000, { import_id: laterImport, approved: false });
    return {
      row,
      state: applySteps(
        planToSteps(
          read({ id: id(2), transactions: [row] } as unknown as PlanDetail, {
            serverKnowledge: 8,
            transactionHistory: imported().history,
          }),
          options,
          state,
        ),
        actor,
        "2026-12-12",
        state,
      ),
    };
  };

  it.each([
    ["sends the import deleted", true],
    ["leaves the import out", false],
  ])(
    "folds an import a member matched in YNAB since the last run, when the delta %s",
    (_n, sent) => {
      const { row, state } = withImport();
      const entered = tx(63, 31, -4_000, {
        category_id: id(24),
        import_id: laterImport,
        matched_transaction_id: id(70),
      });
      const partner = { ...row, matched_transaction_id: id(63), deleted: sent };
      const after = later(state, sent ? [entered, partner] : [entered], [partner]);
      expect(after.transactions.some((t) => t.id === id(70))).toBe(false);
      expect(after.transactions.find((t) => t.id === id(63))).toMatchObject({
        importId: laterImport,
        matchedTransactionId: id(70),
      });
      expect(after.matchedPartners.map((m) => [m.id, m.transactionId])).toContainEqual([
        id(70),
        id(63),
      ]);
      expect(after.blockedImportIds.map((b) => b.importId)).not.toContain(laterImport);
    },
  );

  it("refuses a match whose partner YNAB's history does not return, rather than count the import twice", () => {
    const { state } = withImport();
    const entered = tx(63, 31, -4_000, {
      category_id: id(24),
      import_id: laterImport,
      matched_transaction_id: id(70),
    });
    const delta = read({ id: id(2), transactions: [entered] } as unknown as PlanDetail, {
      serverKnowledge: 9,
      transactionHistory: imported().history,
    });
    expect(() =>
      applySteps(planToSteps(delta, options, state), actor, "2026-12-12", state),
    ).toThrow(/recordImportFields refused: import.duplicate/);
  });

  it.each([
    ["the import first", true],
    ["the live row first", false],
  ])("unmatches a migrated match a member unmatched in YNAB, the delta sending %s", (_n, first) => {
    const { state } = migrate(true);
    const live = (imported().p.transactions ?? []).find((t) => t.id === id(51));
    const unmatched = {
      ...live,
      import_id: null,
      import_payee_name: null,
      import_payee_name_original: null,
      matched_transaction_id: null,
    };
    const back = { ...imported().history[0], matched_transaction_id: null, deleted: false };
    const after = later(state, first ? [back, unmatched] : [unmatched, back], [back]);
    expect(after.matchedPartners).toEqual([]);
    expect(after.transactions.find((t) => t.id === id(51))).toMatchObject({
      importId: null,
      matchedTransactionId: null,
    });
    expect(after.transactions.find((t) => t.id === id(60))?.importId).toBe(importId);
  });

  it("blocks no partner's import id when the match left the live row without it (YR-77)", () => {
    const plan = imported();
    plan.p.transactions = (plan.p.transactions ?? []).map((t) =>
      t.id === id(51) ? { ...t, import_id: null } : t,
    );
    const state = applySteps(
      planToSteps(
        read(plan.p, { moneyMovements: plan.movements, transactionHistory: plan.history }),
        options,
      ),
      actor,
      "2026-12-12",
    );
    expect(state.blockedImportIds.map((b) => b.importId)).not.toContain(importId);
  });

  it("carries a partner YNAB returns with no import id", () => {
    const plan = imported();
    const history = plan.history.map((h) => (h.id === id(60) ? { ...h, import_id: null } : h));
    const state = applySteps(
      planToSteps(
        read(plan.p, { moneyMovements: plan.movements, transactionHistory: history }),
        options,
      ),
      actor,
      "2026-12-12",
    );
    expect(state.matchedPartners[0]?.fields.importId).toBeNull();
  });

  // 6 of 38 partners of the active real plan, observed 2026-12-21 (counts only): an unmatch
  // re-creates the import, whose payee must be one the plan holds.
  it("carries a partner's payee that YNAB no longer lists as none, its imported name kept", () => {
    const plan = imported();
    const history = plan.history.map((h) => (h.id === id(60) ? { ...h, payee_id: id(199) } : h));
    const state = applySteps(
      planToSteps(
        read(plan.p, { moneyMovements: plan.movements, transactionHistory: history }),
        options,
      ),
      actor,
      "2026-12-12",
    );
    expect(state.matchedPartners[0]?.fields).toMatchObject({
      payeeId: null,
      importPayeeName: "SHOP 77",
    });
  });

  it("keeps a partner's transfer payee, which the plan holds through its account", () => {
    const plan = imported();
    const history = plan.history.map((h) => (h.id === id(60) ? { ...h, payee_id: id(130) } : h));
    const state = applySteps(
      planToSteps(
        read(plan.p, { moneyMovements: plan.movements, transactionHistory: history }),
        options,
      ),
      actor,
      "2026-12-12",
    );
    expect(state.matchedPartners[0]?.fields.payeeId).toBe(id(130));
  });

  it("gives each plan's implied rules ids of its own", () => {
    const ruleIds = (planId: string) => {
      const plan = imported();
      return planToSteps(
        read(
          { ...plan.p, id: planId },
          { moneyMovements: plan.movements, transactionHistory: plan.history },
        ),
        options,
      )
        .filter((s) => s.action.name === "setPayeeRenameRule")
        .map((s) => (s.input as { id: string }).id);
    };
    const [first] = ruleIds(id(2));
    expect(first).toBeDefined();
    expect(ruleIds(id(3))).not.toContain(first);
  });
});
