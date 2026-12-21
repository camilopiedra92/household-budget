import { describe, expect, it } from "vitest";
import type { StatementRow } from "../import/statement.ts";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import type { RowOf } from "../ontology/objects.ts";
import { planFacts } from "./facts-builder.ts";
import { matchCandidates, type MatchCandidate } from "./matching.ts";

const row = (date: string, amount: number): StatementRow => ({
  date: isoDate(date),
  amount: money(amount),
  payeeText: "SHOP",
});
const ids = (candidates: readonly MatchCandidate[]): string[] =>
  candidates.map((c) =>
    c.kind === "transaction" ? c.transaction.id : `${c.schedule.id}@${c.date}`,
  );

const today = isoDate("2026-12-21");

describe("matchCandidates (R4)", () => {
  it("matches an entered transaction 10 days away, not 11 (US1-AS3, Lab L-106)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .transaction("checking", "2026-12-05", -20_000, null, { id: "ten-before" })
      .transaction("checking", "2026-12-04", -20_000, null, { id: "eleven-before" })
      .transaction("checking", "2026-12-25", -20_000, null, { id: "ten-after" })
      .transaction("checking", "2026-12-26", -20_000, null, { id: "eleven-after" })
      .build();
    expect(
      ids(matchCandidates(row("2026-12-15", -20_000), facts, "checking", today)).sort(),
    ).toEqual(["ten-after", "ten-before"]);
  });

  it.each(["startingBalance", "reconciliationAdjustment", "manualBalanceAdjustment"] as const)(
    "offers no transaction of YNAB's own %s payee, whatever its amount and date (Lab L-125, L-127)",
    (kind) => {
      const built = planFacts("2026-11")
        .account("checking", "checking")
        .transaction("checking", "2026-12-21", 12_500, null, { id: "own", payeeId: "own-payee" })
        .transaction("checking", "2026-12-20", 12_500, null, { id: "entered" })
        .build();
      const facts = {
        ...built,
        payees: [
          {
            id: "own-payee",
            planId: "plan",
            name: kind,
            transferAccountId: null,
            hidden: false,
            kind,
            renameOnImport: true,
            categorization: "history" as const,
            defaultCategoryId: null,
          },
        ],
      };
      expect(ids(matchCandidates(row("2026-12-21", 12_500), facts, "checking", today))).toEqual([
        "entered",
      ]);
    },
  );

  const schedule = (
    id: string,
    dateNext: string,
    amount: number,
  ): RowOf<"ScheduledTransaction"> => ({
    id,
    planId: "plan",
    accountId: "checking",
    frequency: "monthly",
    dateFirst: isoDate(dateNext),
    dateNext: isoDate(dateNext),
    amount: money(amount),
    payeeId: null,
    categoryId: null,
    transferAccountId: null,
    memo: null,
    flagColor: null,
  });

  it("offers no occurrence of a closed account's schedule, which enters nothing on its date (YR-55, L-124; branch review F5)", () => {
    const facts = planFacts("2026-11").account("checking", "checking").build();
    const closed = {
      ...facts,
      accounts: facts.accounts.map((a) => ({ ...a, closed: true })),
      scheduledTransactions: [schedule("rent", "2026-12-18", -900_000)],
    };
    expect(matchCandidates(row("2026-12-19", -900_000), closed, "checking", today)).toEqual([]);
  });

  it("offers a scheduled occurrence on its next date (US1-AS4)", () => {
    const facts = planFacts("2026-11").account("checking", "checking").build();
    const withSchedule = {
      ...facts,
      scheduledTransactions: [
        schedule("rent", "2026-12-18", -900_000),
        schedule("far", "2027-01-18", -900_000),
      ],
    };
    expect(
      ids(matchCandidates(row("2026-12-15", -900_000), withSchedule, "checking", today)),
    ).toEqual(["rent@2026-12-18"]);
  });

  it("never offers an occurrence dated after today (Lab L-123, review F4)", () => {
    const facts = planFacts("2026-11").account("checking", "checking").build();
    const withSchedule = {
      ...facts,
      scheduledTransactions: [schedule("bill", "2026-12-26", -7_770)],
    };
    expect(matchCandidates(row("2026-12-21", -7_770), withSchedule, "checking", today)).toEqual([]);
  });

  it("orders by the closest date, then the earliest entered (EC, R4)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .transaction("checking", "2026-12-12", -5_000, null, { id: "0002-three-before" })
      .transaction("checking", "2026-12-17", -5_000, null, { id: "0004-two-after" })
      .transaction("checking", "2026-12-13", -5_000, null, { id: "0003-two-before" })
      .transaction("checking", "2026-12-12", -5_000, null, { id: "0001-three-before" })
      .build();
    expect(ids(matchCandidates(row("2026-12-15", -5_000), facts, "checking", today))).toEqual([
      "0003-two-before",
      "0004-two-after",
      "0001-three-before",
      "0002-three-before",
    ]);
  });

  it("offers a split by its total and a reconciled transaction (EC, Lab L-106)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .transaction("checking", "2026-12-14", -30_000, null, { id: "split" })
      .split("split", [
        { amount: -10_000, category: null },
        { amount: -20_000, category: null },
      ])
      .transaction("checking", "2026-12-16", -30_000, null, {
        id: "reconciled",
        cleared: "reconciled",
      })
      .build();
    expect(
      ids(matchCandidates(row("2026-12-15", -30_000), facts, "checking", today)).sort(),
    ).toEqual(["reconciled", "split"]);
  });

  it("never offers another account's transaction, an imported one or one already matched (EC)", () => {
    const facts = planFacts("2026-11")
      .account("checking", "checking")
      .account("savings", "savings")
      .transaction("savings", "2026-12-15", -7_000, null, { id: "other-account" })
      .transaction("checking", "2026-12-15", -7_000, null, {
        id: "imported",
        importId: "YNAB:-7000:2026-12-15:1",
      })
      .transaction("checking", "2026-12-15", -7_000, null, {
        id: "matched",
        matchedTransactionId: "gone",
      })
      .transaction("checking", "2026-12-16", -7_000, null, { id: "entered" })
      .build();
    expect(ids(matchCandidates(row("2026-12-15", -7_000), facts, "checking", today))).toEqual([
      "entered",
    ]);
  });
});
