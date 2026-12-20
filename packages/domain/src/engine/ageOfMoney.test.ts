import { describe, expect, it } from "vitest";
import { isoDate, yearMonth } from "../time/time.ts";
import { ageOfMoney } from "./ageOfMoney.ts";
import { planFacts, type FactsBuilder } from "./facts-builder.ts";

/** A plan with checking, savings, a card and a tracking account (synthetic, constitution VII). */
function plan(): FactsBuilder {
  return planFacts("2026-01")
    .account("checking", "checking")
    .account("savings", "savings")
    .account("card", "creditCard")
    .account("brokerage", "otherAsset")
    .categoryNamed("groceries");
}

/** `count` outflows of `amount` from checking on `date`. */
function outflows(facts: FactsBuilder, date: string, count: number, amount: number): FactsBuilder {
  for (let i = 0; i < count; i += 1) facts.transaction("checking", date, amount, "groceries");
  return facts;
}

const january = yearMonth("2026-01");
const today = isoDate("2026-01-20");

/** Age of Money (FR-017, research R8; analysis doc 03 §9, level A 11/11; register YR-22). */
describe("Age of Money (FR-017, YR-22)", () => {
  it("US7-AS1: has none until more than ten outflows have drawn from income", () => {
    const facts = plan()
      // Drawn the day before any income: no age, so it is not one of the ten.
      .transaction("checking", "2026-01-01", -1_000, "groceries")
      .transaction("checking", "2026-01-02", 100_000, "rta");
    for (let day = 2; day <= 11; day += 1) {
      facts.transaction("checking", `2026-01-${String(day).padStart(2, "0")}`, -1_000, "groceries");
    }
    expect(ageOfMoney(facts.build(), today).get(january)).toBeNull();
    facts.transaction("checking", "2026-01-12", -1_000, "groceries");
    expect(ageOfMoney(facts.build(), today).get(january)).not.toBeNull();
  });

  it("US7-AS2: is the mean of the last ten ages, rounded half up to a whole day", () => {
    const facts = plan().transaction("checking", "2026-01-01", 100_000, "rta");
    // Ages 1 to 11: the last ten average 6.5, which rounds up to 7 (all eleven would give 6).
    for (let day = 2; day <= 12; day += 1) {
      facts.transaction("checking", `2026-01-${String(day).padStart(2, "0")}`, -1_000, "groceries");
    }
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(7);
  });

  it("US7-AS2: weighs each outflow's age by the money it drew, oldest income first", () => {
    const facts = plan()
      .transaction("checking", "2026-01-01", 1_000, "rta")
      .transaction("checking", "2026-01-11", 1_000, "rta");
    outflows(facts, "2026-01-21", 10, -50); // ten ages of 20, from the first income
    // 500 left of the first income (30 days) and 1,000 of the second (20 days): 23⅓. The last
    // ten average 20⅓, so 20; unweighted (25) they would give 21, and newest first 12.
    facts.transaction("checking", "2026-01-31", -1_500, "groceries");
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(20);
  });

  it("leaves a split's transfer part to another cash account out, as a plain transfer (FR-017)", () => {
    // Ten outflows from 2026-02-10 draw January's income, aged 40 to 49 days, unless the
    // 500 moved to savings on 2026-01-05 has spent half of it: then 25 (feature 002 review).
    const moved = (asSplit: boolean) => {
      const facts = plan()
        .transaction("checking", "2026-01-01", 1_000_000, "rta")
        .transaction("checking", "2026-02-01", 1_000_000, "rta");
      if (asSplit) {
        facts
          .transaction("checking", "2026-01-05", -600_000, null, { id: "split" })
          .split("split", [
            { amount: -500_000, category: null, transferAccountId: "savings" },
            { amount: -100_000, category: "groceries" },
          ])
          .transaction("savings", "2026-01-05", 500_000, null, { transferAccountId: "checking" });
      } else {
        facts
          .transaction("checking", "2026-01-05", -500_000, null, { transferAccountId: "savings" })
          .transaction("savings", "2026-01-05", 500_000, null, { transferAccountId: "checking" })
          .transaction("checking", "2026-01-05", -100_000, "groceries");
      }
      for (let i = 0; i < 12; i += 1) {
        facts.transaction("checking", `2026-02-${String(10 + i)}`, -100_000, "groceries");
      }
      return ageOfMoney(facts.build(), today).get(yearMonth("2026-02"));
    };
    expect(moved(true)).toBe(moved(false));
  });

  // Both real plans' figures (T043): 35 of 55 and 6 of 12 months match without transfers between
  // budget cash accounts, 2 and 2 with them; the support article leaves transfers out too.
  it("counts card payments as outflows, and not transfers between budget cash accounts", () => {
    const facts = plan().transaction("checking", "2026-01-01", 10_000, "rta");
    outflows(facts, "2026-01-11", 10, -100); // ten ages of 10
    facts
      .transaction("checking", "2026-01-21", -100, null, { transferAccountId: "savings" })
      .transaction("savings", "2026-01-21", 100, null, { transferAccountId: "checking" })
      .transaction("checking", "2026-01-31", -100, null, { transferAccountId: "card" })
      .transaction("card", "2026-01-31", 100, null, { transferAccountId: "checking" });
    // Ages 10 ×10 and 30: the last ten average 12. The transfer, at 20, would make it 13.
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(12);
  });

  // Both real plans' figures (T043): 35 of 55 and 6 of 12 months match with every such inflow as
  // income, 28 and 3 with Ready to Assign inflows alone; a tracking account's transfers in, 4.
  it("takes income from every inflow to a budget cash account but a transfer from another", () => {
    const facts = plan().transaction("checking", "2026-01-01", 1_000, "rta");
    outflows(facts, "2026-01-11", 10, -100); // ten ages of 10; the income is spent
    facts
      // Not income: a transfer between budget accounts, and Ready to Assign money on a card.
      .transaction("checking", "2026-01-12", -500, null, { transferAccountId: "savings" })
      .transaction("savings", "2026-01-12", 500, null, { transferAccountId: "checking" })
      .transaction("card", "2026-01-12", 500, "rta")
      // Income: a refund to a category, and a transfer in from a tracking account.
      .transaction("checking", "2026-01-13", 500, "groceries")
      .transaction("checking", "2026-01-14", 500, null, { transferAccountId: "brokerage" })
      .transaction("brokerage", "2026-01-14", -500, null, { transferAccountId: "checking" })
      // Spending on a card or a tracking account draws nothing.
      .transaction("card", "2026-01-21", -500, "groceries")
      .transaction("brokerage", "2026-01-21", -500, null)
      .transaction("checking", "2026-01-31", -500, "groceries", { id: "spend-1" })
      .transaction("savings", "2026-01-31", -500, "groceries", { id: "spend-2" });
    // Ages 10 ×10, then 18 and 17 days: the last ten average 11.5, rounded half up to 12.
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(12);
  });

  it("draws nothing for spending in a tracking account", () => {
    const facts = plan().transaction("checking", "2026-01-01", 1_000, "rta");
    outflows(facts, "2026-01-11", 10, -50); // ten ages of 10; 500 left
    // Were the tracking account a cash account, this would draw at 20 days: an eleventh age.
    facts.transaction("brokerage", "2026-01-21", -100, null);
    expect(ageOfMoney(facts.build(), today).get(january)).toBeNull();
  });

  // Both real plans' figures (T043): 35 of 55 months match taking a day's income first, 28 in
  // entry order (the archived plan; the active one, 6 of 12 either way).
  it("takes a day's income before its outflows, whatever their entry order", () => {
    const base = () => {
      const facts = plan().transaction("checking", "2026-01-01", 1_000, "rta");
      return outflows(facts, "2026-01-11", 10, -100); // ten ages of 10; the income is spent
    };
    const spentFirst = base()
      .transaction("checking", "2026-01-21", -100, "groceries", { id: "tie-1" })
      .transaction("checking", "2026-01-21", 1_000, "rta", { id: "tie-2" });
    // Ages 10 ×10 and 0: the last ten average 9.
    expect(ageOfMoney(spentFirst.build(), today).get(january)).toBe(9);
    const earnedFirst = base()
      .transaction("checking", "2026-01-21", -100, "groceries", { id: "tie-2" })
      .transaction("checking", "2026-01-21", 1_000, "rta", { id: "tie-1" });
    // Ages 10 ×10 and 0: the last ten average 9.
    expect(ageOfMoney(earnedFirst.build(), today).get(january)).toBe(9);
  });

  // Both real plans' figures (T043): 48 of 55 and 12 of 12 months match with a day's outflows
  // smallest first, 35 and 6 in entry order, 26 and 5 largest first; the 7 left are not a
  // function of the entries (research R8).
  it("spends a day's outflows smallest first, whatever their entry order", () => {
    const facts = plan()
      .transaction("checking", "2026-01-01", 1_000, "rta")
      .transaction("checking", "2026-01-15", 1_000, "rta");
    outflows(facts, "2026-01-11", 10, -50); // ten ages of 10; 500 of the first income left
    facts
      .transaction("checking", "2026-01-21", -450, "groceries", { id: "tie-1" })
      .transaction("checking", "2026-01-21", -100, "groceries", { id: "tie-2" });
    // The 100 first, at 20 days; then the 450: 400 at 20 and 50 at 6, 18.44. The last ten,
    // 10 ×8, 20 and 18.44, average 11.84: 12. Largest first would give 20 and 13: 11.
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(12);
  });

  it("EC: ages an outflow larger than the pool by the money it drew", () => {
    const facts = plan().transaction("checking", "2026-01-01", 10_000, "rta");
    outflows(facts, "2026-01-11", 10, -100); // ten ages of 10; 9,000 left
    // Draws the 9,000 left at 20 days: its age is 20, not 10 over its whole 18,000.
    facts.transaction("checking", "2026-01-21", -18_000, "groceries");
    expect(ageOfMoney(facts.build(), today).get(january)).toBe(11);
  });

  // The real active plan (T043, 2026-12-20): YNAB lists the month after its last and shows
  // that month's figure there, as it shows every figure (monthRange, YR-36).
  it("gives a figure for every month the plan shows, to the month after today's", () => {
    const facts = plan().transaction("checking", "2026-01-01", 100_000, "rta");
    outflows(facts, "2026-01-08", 11, -1_000);
    const figures = ageOfMoney(facts.build(), isoDate("2026-01-20"));
    expect(figures.get(yearMonth("2026-02"))).toBe(7);
  });

  it("keeps the previous figure in a month with no outflow, to the month after the last, and has none before", () => {
    const facts = plan().transaction("checking", "2026-02-01", 100_000, "rta").lastMonth("2026-04");
    for (let day = 2; day <= 12; day += 1) {
      facts.transaction("checking", `2026-02-${String(day).padStart(2, "0")}`, -1_000, "groceries");
    }
    facts.transaction("checking", "2026-03-15", 5_000, "rta");
    const figures = ageOfMoney(facts.build(), today);
    expect([...figures]).toEqual([
      [january, null],
      [yearMonth("2026-02"), 7],
      [yearMonth("2026-03"), 7],
      [yearMonth("2026-04"), 7],
      [yearMonth("2026-05"), 7],
    ]);
  });
});
