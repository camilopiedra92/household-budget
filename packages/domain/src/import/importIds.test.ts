import { describe, expect, it } from "vitest";
import { money } from "../money/money.ts";
import { isoDate } from "../time/time.ts";
import { assignImportIds } from "./importIds.ts";

const row = (date: string, amount: number) => ({
  date: isoDate(date),
  amount: money(amount),
  payeeText: "SHOP",
});

describe("assignImportIds", () => {
  it("numbers rows of the same amount and date from 1 (US1-AS1, api.ynab.com's example)", () => {
    const ids = assignImportIds([row("2015-12-30", -294_230), row("2015-12-30", -294_230)]);
    expect(ids.map((r) => r.importId)).toEqual([
      "YNAB:-294230:2015-12-30:1",
      "YNAB:-294230:2015-12-30:2",
    ]);
  });

  it("counts rows of other amounts or dates apart, each from 1 within this import (FR-002)", () => {
    const ids = assignImportIds([
      row("2026-12-01", -5_000),
      row("2026-12-01", -6_000),
      row("2026-12-02", -5_000),
      row("2026-12-01", -5_000),
    ]);
    expect(ids.map((r) => r.importId)).toEqual([
      "YNAB:-5000:2026-12-01:1",
      "YNAB:-6000:2026-12-01:1",
      "YNAB:-5000:2026-12-02:1",
      "YNAB:-5000:2026-12-01:2",
    ]);
    expect(assignImportIds([row("2026-12-01", -5_000)])[0]?.importId).toBe(
      "YNAB:-5000:2026-12-01:1",
    );
  });
});
