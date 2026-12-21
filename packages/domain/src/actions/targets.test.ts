import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import type { PlanFacts, PlanState, RowOf } from "../ontology/objects.ts";
import { isoDate, type YearMonth } from "../time/time.ts";
import { migrationActor } from "./actor.ts";
import { runAction } from "./define.ts";
import { removeTarget, setExpectedIncome, setTarget, snoozeTarget } from "./targets.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const food = uuid(1);
const card = uuid(2);
const cardPayment = uuid(5);
const readyToAssign = uuid(6);
const uncategorized = uuid(7);
// The builder names these by readable ids; inputs take UUIDs.
const renamed: Record<string, string> = {
  [`pay-${card}`]: cardPayment,
  rta: readyToAssign,
  uncategorized,
};
const loan = uuid(3);
const loanCategory = uuid(4);

function facts(extra: (f: PlanFacts) => PlanFacts = (f) => f): PlanFacts {
  const built = planFacts().categoryNamed(food).account(card, "creditCard").build();
  const withLoan: PlanFacts = {
    ...built,
    accounts: [
      ...built.accounts,
      {
        id: loan,
        planId: "plan",
        name: "Loan",
        type: "autoLoan",
        closed: false,
        note: null,
        lastReconciledAt: null,
        loanDetails: null,
        importSettings: null,
      },
    ],
    categories: [
      ...built.categories.map((c) => ({ ...c, id: renamed[c.id] ?? c.id })),
      {
        id: loanCategory,
        planId: "plan",
        groupId: "group",
        name: "Loan",
        hidden: false,
        sortOrder: 0,
        kind: "standard",
        linkedAccountId: loan,
        note: null,
        deleted: false,
      },
    ],
  };
  return extra(withLoan);
}

const at = (f: PlanFacts = facts(), actor?: string): PlanState => stateOf(f, "2026-12-12", actor);

const monthlyRefill = {
  categoryId: food,
  kind: "neededForSpending",
  amount: 600_000,
  cadence: 1,
  cadenceFrequency: 1,
  day: 31,
  dueDate: null,
  wholeAmount: false,
  month: "2026-12",
} as const;

const target = (row: Partial<RowOf<"Target">> = {}): RowOf<"Target"> => ({
  categoryId: food,
  planId: "plan",
  kind: "neededForSpending",
  amount: 600_000 as RowOf<"Target">["amount"],
  cadence: 1,
  cadenceFrequency: 1,
  day: 31,
  dueDate: null,
  wholeAmount: false,
  createdOn: isoDate("2026-10-01"),
  ...row,
});

const withTarget = (row: Partial<RowOf<"Target">> = {}) =>
  facts((f) => ({ ...f, targets: [target(row)] }));

describe("setTarget stores the category's one definition (research R2)", () => {
  it("inserts a new target created in the viewed month", () => {
    expect(runAction(setTarget, at(), monthlyRefill)).toEqual({
      ok: true,
      changes: [
        {
          op: "insert",
          type: "Target",
          row: { ...target({ createdOn: isoDate("2026-12-01") }) },
        },
      ],
    });
  });

  it("replaces the category's target, writing nothing when nothing changes", () => {
    expect(
      runAction(setTarget, at(withTarget()), { ...monthlyRefill, amount: 700_000 }),
    ).toMatchObject({
      ok: true,
      changes: [{ op: "update", type: "Target", row: { amount: 700_000 } }],
    });
    expect(
      runAction(setTarget, at(withTarget({ createdOn: isoDate("2026-12-01") })), monthlyRefill),
    ).toEqual({ ok: true, changes: [] });
  });
});

describe("the creation date on edit (research R2, client :148648-148667, Lab L-85)", () => {
  const created = (state: PlanState, input: object) => {
    const result = runAction(setTarget, state, { ...monthlyRefill, ...input });
    if (!result.ok) throw new Error(result.error.message);
    const change = result.changes[0];
    if (change?.op !== "update") throw new Error("expected the target updated");
    return (change.row as RowOf<"Target">).createdOn;
  };

  it("keeps it when an undated spending target keeps its cadence and amount (a day-only edit)", () => {
    expect(created(at(withTarget()), { day: 15 })).toBe("2026-10-01");
  });

  it("resets it to the viewed month when the amount changes (L-85)", () => {
    expect(created(at(withTarget()), { amount: 700_000 })).toBe("2026-12-01");
  });

  it("resets it when the cadence changes; to today for a weekly target in the current month", () => {
    expect(created(at(withTarget()), { cadence: 2, day: 1 })).toBe("2026-12-12");
  });

  it("keeps it when a monthly savings target becomes the same undated spending target", () => {
    const state = at(withTarget({ kind: "monthlySavings", day: null, wholeAmount: false }));
    expect(created(state, { day: null })).toBe("2026-10-01");
  });

  it("keeps it when a dated spending target stays dated, whatever else changes", () => {
    const dated = { cadence: 13, cadenceFrequency: 1, day: null, dueDate: "2027-06-01" };
    const state = at(withTarget(dated as Partial<RowOf<"Target">>));
    expect(created(state, { ...dated, amount: 900_000, dueDate: "2027-09-01" })).toBe("2026-10-01");
  });

  it("keeps it when a weekly target stays weekly, whatever else changes", () => {
    const weekly = { cadence: 2, cadenceFrequency: 1, day: 1 };
    expect(created(at(withTarget(weekly)), { ...weekly, amount: 50_000, day: 3 })).toBe(
      "2026-10-01",
    );
  });

  it("resets it when a dated target loses its date", () => {
    const dated = { cadence: 13, cadenceFrequency: 1, day: null, dueDate: "2027-06-01" };
    const state = at(withTarget(dated as Partial<RowOf<"Target">>));
    expect(created(state, { cadence: 1, day: null })).toBe("2026-12-01");
  });

  it("resets it when the viewed month is before the creation month, even on a kept edit", () => {
    expect(created(at(withTarget()), { day: 15, month: "2026-09" })).toBe("2026-09-01");
  });

  it("resets it when the kind changes to a balance target", () => {
    expect(
      created(at(withTarget()), {
        kind: "targetBalance",
        cadence: null,
        cadenceFrequency: null,
        day: null,
        wholeAmount: null,
      }),
    ).toBe("2026-12-01");
  });

  it("takes a migration's creation date as YNAB holds it, with no keep-or-reset rule", () => {
    const state = at(withTarget(), migrationActor("owner"));
    expect(created(state, { amount: 700_000, month: "2026-05", createdOn: "2026-05-20" })).toBe(
      "2026-05-20",
    );
  });

  it("dates a weekly target set in the current month today, and one set ahead its month's first day (L-91)", () => {
    const weekly = { cadence: 2, cadenceFrequency: 1, day: 1 };
    expect(created(at(withTarget()), weekly)).toBe("2026-12-12");
    expect(created(at(withTarget()), { ...weekly, month: "2027-01" })).toBe("2027-01-01");
  });

  it("takes a creation date only from a migration", () => {
    expect(runAction(setTarget, at(), { ...monthlyRefill, createdOn: "2026-12-05" })).toMatchObject(
      { ok: false, error: { code: "actor.migrationOnly" } },
    );
  });
});

describe("what YNAB's editor cannot create is refused with a reason (FR-012, US1-AS10)", () => {
  const refused = (input: object, state: PlanState = at()) =>
    runAction(setTarget, state, { ...monthlyRefill, ...input });

  it.each([
    ["a zero amount", { amount: 0 }],
    ["a negative amount", { amount: -1_000 }],
    ["a weekly target with a date", { cadence: 2, day: 1, dueDate: "2027-01-01" }],
    ["a weekly target without a weekday", { cadence: 2, day: null }],
    ["a weekday out of range", { cadence: 2, day: 7 }],
    ["a day of month out of range", { day: 0 }],
    ["a day of month above 31", { day: 32 }],
    ["a cadence out of range", { cadence: 15 }],
    ["a spending target without a cadence", { cadence: null }],
    ["a spending target without set aside or refill", { wholeAmount: null }],
    ["a monthly frequency above 11", { cadenceFrequency: 12, day: null, dueDate: "2027-01-01" }],
    [
      "a yearly frequency above 2",
      { cadence: 13, cadenceFrequency: 3, day: null, dueDate: "2027-01-01" },
    ],
    ["a yearly target with a day", { cadence: 13, day: 5, dueDate: "2027-01-01" }],
    ["a cadence the editor no longer offers", { cadence: 5, day: null, dueDate: "2027-01-01" }],
    ["a custom monthly target without a date", { cadenceFrequency: 3, day: null }],
    [
      "a non-repeating target without a date",
      { cadence: 0, cadenceFrequency: undefined, day: null },
    ],
    [
      "a balance target with a cadence",
      { kind: "targetBalance", cadence: 1, day: null, wholeAmount: null },
    ],
    [
      "a balance target with a date",
      { kind: "targetBalance", cadence: null, day: null, dueDate: "2027-01-01", wholeAmount: null },
    ],
    [
      "a balance-by-date target without a date",
      { kind: "targetBalanceByDate", cadence: null, day: null, wholeAmount: null },
    ],
    [
      "a balance target with set aside",
      { kind: "targetBalance", cadence: null, day: null, wholeAmount: true },
    ],
    ["a monthly savings target with a date", { kind: "monthlySavings", dueDate: "2027-01-01" }],
  ])("%s → target.invalid", (_, input) => {
    expect(refused(input)).toMatchObject({ ok: false, error: { code: "target.invalid" } });
  });

  it("refuses a debt target with a date (target.invalid)", () => {
    expect(
      refused({
        categoryId: loanCategory,
        kind: "debtPayment",
        wholeAmount: null,
        dueDate: "2027-01-01",
      }),
    ).toMatchObject({ ok: false, error: { code: "target.invalid" } });
  });

  it("refuses a weekly target repeating every 2 or more weeks, from a migration too (US8-AS2, L-119)", () => {
    // Neither YNAB's editor nor its API can make one (C-18 settled), so the engine keeps no rule
    // for it.
    const everyTwo = { cadence: 2, cadenceFrequency: 2, day: 1, dueDate: null };
    expect(refused(everyTwo)).toMatchObject({ ok: false, error: { code: "target.invalid" } });
    expect(refused(everyTwo, at(facts(), migrationActor("owner")))).toMatchObject({
      ok: false,
      error: { code: "target.invalid" },
    });
  });

  it("refuses a yearly target without a date from a person, and keeps it from a migration", () => {
    const yearly = { cadence: 13, day: null, dueDate: null };
    expect(refused(yearly)).toMatchObject({ ok: false, error: { code: "target.invalid" } });
    expect(refused(yearly, at(facts(), migrationActor("owner")))).toMatchObject({ ok: true });
  });

  it("refuses a debt target on a category that pays no loan from a person, and keeps it from a migration", () => {
    // YNAB links a loan's category to its loan (client `debtAccountId`), but its public API
    // does not publish the link, so a migrated debt target sits on an unlinked category.
    const debt = { kind: "debtPayment", wholeAmount: null, day: null };
    expect(refused(debt)).toMatchObject({ ok: false, error: { code: "target.category" } });
    expect(refused(debt, at(facts(), migrationActor("owner")))).toMatchObject({ ok: true });
  });

  it("keeps a cadence the editor no longer offers from a migration", () => {
    const legacy = { cadence: 5, day: null, dueDate: "2027-01-01" };
    expect(refused(legacy, at(facts(), migrationActor("owner")))).toMatchObject({ ok: true });
  });

  it.each([
    ["a spending target on a card payment category", { categoryId: cardPayment }],
    ["a spending target on a loan's category", { categoryId: loanCategory }],
    ["any target on Ready to Assign", { categoryId: readyToAssign }],
    ["any target on Uncategorized", { categoryId: uncategorized }],
    [
      "a debt target on a category that pays no loan",
      { kind: "debtPayment", cadence: 1, wholeAmount: null },
    ],
    [
      "a balance target on a card payment category",
      {
        categoryId: cardPayment,
        kind: "targetBalance",
        cadence: null,
        day: null,
        wholeAmount: null,
      },
    ],
  ])("%s → target.category", (_, input) => {
    expect(refused(input)).toMatchObject({ ok: false, error: { code: "target.category" } });
  });

  it("accepts a card's two targets, the pay-off one with the card's debt as its amount", () => {
    const monthly = {
      categoryId: cardPayment,
      kind: "monthlySavings",
      day: null,
      wholeAmount: null,
    };
    expect(refused(monthly)).toMatchObject({ ok: true });
    const payOff = {
      categoryId: cardPayment,
      kind: "targetBalanceByDate",
      amount: 0,
      cadence: null,
      cadenceFrequency: null,
      day: null,
      dueDate: "2027-06-01",
      wholeAmount: null,
    };
    expect(refused(payOff)).toMatchObject({ ok: true });
  });

  it("accepts a debt target on a loan's category", () => {
    const debt = { categoryId: loanCategory, kind: "debtPayment", day: 15, wholeAmount: null };
    expect(refused(debt)).toMatchObject({ ok: true });
  });

  it("refuses an amount that does not fit the plan's precision, or a missing category", () => {
    expect(refused({ amount: 600_001 })).toMatchObject({ error: { code: "amount.precision" } });
    expect(refused({ categoryId: uuid(99) })).toMatchObject({ error: { code: "ref.missing" } });
  });

  it("stores nothing on a refusal", () => {
    expect(refused({ amount: 0 })).not.toHaveProperty("changes");
  });
});

describe("removeTarget", () => {
  it("deletes the target and every snooze of its category", () => {
    const state = at(
      facts((f) => ({
        ...f,
        targets: [target()],
        targetSnoozes: [
          {
            planId: "plan",
            categoryId: food,
            month: "2026-12" as YearMonth,
            snoozedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      })),
    );
    expect(runAction(removeTarget, state, { categoryId: food })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "Target", key: { categoryId: food } },
        { op: "delete", type: "TargetSnooze", key: { categoryId: food, month: "2026-12" } },
      ],
    });
  });

  it("refuses a category without a target", () => {
    expect(runAction(removeTarget, at(), { categoryId: food })).toMatchObject({
      ok: false,
      error: { code: "ref.missing" },
    });
  });
});

describe("snoozeTarget silences a target for the current month (FR-010, research R4)", () => {
  const snoozedAt = "2026-12-12T15:00:00.000Z";
  const snooze = { categoryId: food, month: "2026-12", snoozed: true, snoozedAt } as const;
  const row = { planId: "plan", categoryId: food, month: "2026-12" as YearMonth, snoozedAt };
  const withSnooze = (month = "2026-12") =>
    facts((f) => ({
      ...f,
      targets: [target()],
      targetSnoozes: [{ ...row, month: month as YearMonth }],
    }));

  it("writes a snooze for the current month (US1-AS6)", () => {
    expect(runAction(snoozeTarget, at(withTarget()), snooze)).toEqual({
      ok: true,
      changes: [{ op: "insert", type: "TargetSnooze", row }],
    });
  });

  it("removes it when switched off, and writes nothing when there is nothing to change", () => {
    const off = { categoryId: food, month: "2026-12", snoozed: false } as const;
    expect(runAction(snoozeTarget, at(withSnooze()), off)).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "TargetSnooze", key: { categoryId: food, month: "2026-12" } },
      ],
    });
    expect(runAction(snoozeTarget, at(withTarget()), off)).toEqual({ ok: true, changes: [] });
    expect(runAction(snoozeTarget, at(withSnooze()), snooze)).toEqual({ ok: true, changes: [] });
  });

  it("is refused outside the current month, on a card target, and with no target valid that month", () => {
    const refused = { ok: false, error: { code: "target.snooze" } };
    expect(
      runAction(snoozeTarget, at(withTarget()), { ...snooze, month: "2027-01" }),
    ).toMatchObject(refused);
    const cardTarget = facts((f) => ({
      ...f,
      targets: [
        target({
          categoryId: cardPayment,
          kind: "monthlySavings",
          cadence: null,
          cadenceFrequency: null,
          day: null,
        }),
      ],
    }));
    expect(
      runAction(snoozeTarget, at(cardTarget), { ...snooze, categoryId: cardPayment }),
    ).toMatchObject(refused);
    expect(runAction(snoozeTarget, at(), snooze)).toMatchObject(refused);
    expect(
      runAction(snoozeTarget, at(withTarget({ createdOn: isoDate("2027-01-01") })), snooze),
    ).toMatchObject(refused);
  });

  it("carries a migration's snooze in any month the target is valid, as YNAB holds it", () => {
    const migration = at(withTarget(), migrationActor("owner"));
    expect(runAction(snoozeTarget, migration, { ...snooze, month: "2026-11" })).toEqual({
      ok: true,
      changes: [{ op: "insert", type: "TargetSnooze", row: { ...row, month: "2026-11" } }],
    });
  });

  it("carries a migration's snooze from before the target's creation date, as YNAB holds it", () => {
    // An edit resets YNAB's creation date but keeps the earlier months' snoozes (real plan,
    // 2026-12-20: 8 of 13 snoozes).
    const later = withTarget({ createdOn: isoDate("2027-01-01") });
    expect(runAction(snoozeTarget, at(later, migrationActor("owner")), snooze)).toEqual({
      ok: true,
      changes: [{ op: "insert", type: "TargetSnooze", row }],
    });
    expect(runAction(snoozeTarget, at(later), snooze)).toMatchObject({
      ok: false,
      error: { code: "target.snooze" },
    });
  });

  it("needs a time when it snoozes", () => {
    expect(
      runAction(snoozeTarget, at(withTarget()), {
        categoryId: food,
        month: "2026-12",
        snoozed: true,
      }),
    ).toMatchObject({ ok: false, error: { code: "input.invalid" } });
  });
});

describe("setExpectedIncome records a month's expected income (FR-011, research R4)", () => {
  const row = { planId: "plan", month: "2026-12" as YearMonth, amount: 3_000_000 };
  const withIncome = facts((f) => ({ ...f, expectedIncomes: [row as never] }));

  it("writes the month's amount, replacing the one there", () => {
    expect(runAction(setExpectedIncome, at(), { month: "2026-12", amount: 3_000_000 })).toEqual({
      ok: true,
      changes: [{ op: "insert", type: "ExpectedIncome", row }],
    });
    expect(
      runAction(setExpectedIncome, at(withIncome), { month: "2026-12", amount: 3_500_000 }),
    ).toEqual({
      ok: true,
      changes: [{ op: "update", type: "ExpectedIncome", row: { ...row, amount: 3_500_000 } }],
    });
    expect(
      runAction(setExpectedIncome, at(withIncome), { month: "2026-12", amount: 3_000_000 }),
    ).toEqual({ ok: true, changes: [] });
  });

  it("removes it at 0", () => {
    expect(runAction(setExpectedIncome, at(withIncome), { month: "2026-12", amount: 0 })).toEqual({
      ok: true,
      changes: [
        { op: "delete", type: "ExpectedIncome", key: { planId: "plan", month: "2026-12" } },
      ],
    });
    expect(runAction(setExpectedIncome, at(), { month: "2026-12", amount: 0 })).toEqual({
      ok: true,
      changes: [],
    });
  });

  it("refuses a negative amount or one finer than the plan's currency", () => {
    expect(runAction(setExpectedIncome, at(), { month: "2026-12", amount: -1000 })).toMatchObject({
      ok: false,
    });
    expect(runAction(setExpectedIncome, at(), { month: "2026-12", amount: 1 })).toMatchObject({
      ok: false,
    });
  });
});

describe("the frequency YNAB stores, and amounts a month cannot sum (US1 review B1-B3)", () => {
  const weekly = { ...monthlyRefill, cadence: 2, day: 1, wholeAmount: true } as const;
  const savings = {
    categoryId: food,
    kind: "monthlySavings",
    amount: 100_000,
    month: "2026-12",
  } as const;
  const debt = {
    categoryId: loanCategory,
    kind: "debtPayment",
    amount: 100_000,
    month: "2026-12",
  } as const;
  const stored = (state: PlanState, input: object) => {
    const result = runAction(setTarget, state, input);
    if (!result.ok) throw new Error(result.error.message);
    const change = result.changes[0];
    if (change?.op !== "insert") throw new Error("expected an insert");
    return change.row as RowOf<"Target">;
  };

  it("refuses a frequency YNAB's editor cannot write, for a migration too (B1)", () => {
    const refused = { ok: false, error: { code: "target.invalid" } };
    for (const state of [at(), at(facts(), migrationActor("owner"))]) {
      expect(runAction(setTarget, state, { ...weekly, cadenceFrequency: 0 })).toMatchObject(
        refused,
      );
      expect(runAction(setTarget, state, { ...weekly, cadenceFrequency: 4 })).toMatchObject(
        refused,
      );
      expect(runAction(setTarget, state, { ...savings, cadenceFrequency: -2 })).toMatchObject(
        refused,
      );
      expect(runAction(setTarget, state, { ...debt, cadenceFrequency: 0 })).toMatchObject(refused);
      expect(
        runAction(setTarget, state, {
          ...monthlyRefill,
          cadence: 0,
          cadenceFrequency: 9,
          day: null,
          dueDate: "2027-06-30",
        }),
      ).toMatchObject(refused);
    }
  });

  it("refuses a migration's older cadence with a frequency below 1 (B1)", () => {
    const legacy = { ...monthlyRefill, cadence: 6, day: null, dueDate: "2027-06-30" } as const;
    const migration = at(facts(), migrationActor("owner"));
    expect(runAction(setTarget, migration, { ...legacy, cadenceFrequency: 0 })).toMatchObject({
      ok: false,
      error: { code: "target.invalid" },
    });
    expect(runAction(setTarget, migration, { ...legacy, cadenceFrequency: 1 })).toMatchObject({
      ok: true,
    });
  });

  it("stores frequency 1 where it is left out, and savings and debt as monthly, as YNAB holds them (B2)", () => {
    expect(stored(at(), { ...monthlyRefill, cadenceFrequency: undefined })).toMatchObject({
      cadence: 1,
      cadenceFrequency: 1,
    });
    // Lab L-93: a custom target that does not repeat is held with cadence 0 and no frequency.
    expect(
      stored(at(), {
        ...monthlyRefill,
        cadence: 0,
        cadenceFrequency: undefined,
        day: null,
        dueDate: "2027-01-01",
      }),
    ).toMatchObject({ cadence: 0, cadenceFrequency: null });
    expect(
      runAction(setTarget, at(), {
        ...monthlyRefill,
        cadence: 0,
        cadenceFrequency: 1,
        day: null,
        dueDate: "2027-01-01",
      }),
    ).toMatchObject({ ok: false, error: { code: "target.invalid" } });
    expect(stored(at(), savings)).toMatchObject({ cadence: 1, cadenceFrequency: 1 });
    expect(stored(at(), debt)).toMatchObject({ cadence: 1, cadenceFrequency: 1 });
  });

  it("refuses a weekly amount whose five weekdays in a month cannot be summed (B3)", () => {
    const huge = 2_500_000_000_000_000;
    expect(runAction(setTarget, at(), { ...weekly, amount: huge })).toMatchObject({
      ok: false,
      error: { code: "amount.unsafe" },
    });
    expect(runAction(setTarget, at(), { ...monthlyRefill, amount: huge })).toMatchObject({
      ok: true,
    });
  });
});
