import type { PlanFacts, RowOf } from "../ontology/objects.ts";
import type { IsoDate, YearMonth } from "../time/time.ts";
import {
  fundingOf,
  inPlanOrder,
  shownCategories,
  totalOverfunded,
  totalUnderfunded,
} from "./funding.ts";
import { monthFigures, openedThrough, type CategoryMonth } from "./monthFigures.ts";

/** The views every plan has beside All, in the order a new plan lists them (register YR-94). */
export const presetViewNames = [
  "overspent",
  "underfunded",
  "overfunded",
  "moneyAvailable",
  "snoozed",
] as const;
export type PresetView = (typeof presetViewNames)[number];

/**
 * What each preset view lists in a month, category ids in the plan's order (feature 004, US6,
 * FR-017, research R7; register YR-94, Lab L-151;
 * https://support.ynab.com/en_us/focused-views-a-guide-BksnNYqLh). Computed together, as they read
 * the same figures, and never stored. A card is Underfunded by its whole uncovered debt.
 * Uncategorized joins the two views that read only what is available.
 */
export function presetViews(
  facts: PlanFacts,
  today: IsoDate,
  month: YearMonth,
): Readonly<Record<PresetView, readonly string[]>> {
  const ctx = fundingOf(facts, today, month, monthFigures(openedThrough(facts, month), today));
  const shown = shownCategories(facts);
  const uncategorized = facts.categories.filter((c) => c.kind === "uncategorized");
  const all = [...uncategorized, ...shown].sort(inPlanOrder(facts));
  const asleep = new Set(
    facts.targetSnoozes.filter((s) => s.month === month).map((s) => s.categoryId),
  );
  const list = (
    categories: readonly RowOf<"Category">[],
    holds: (cell: CategoryMonth, category: RowOf<"Category">) => boolean,
  ) =>
    categories
      .filter((c) => {
        const cell = ctx.cells.get(c.id);
        return cell !== undefined && holds(cell, c);
      })
      .map((c) => c.id);
  return {
    overspent: list(all, (cell) => cell.available < 0),
    underfunded: list(shown, (cell, c) => totalUnderfunded(ctx, c, cell, "whole") > 0),
    overfunded: list(shown, (cell, c) => totalOverfunded(ctx, c, cell) > 0),
    moneyAvailable: list(all, (cell) => cell.available > 0),
    snoozed: list(shown, (_, c) => asleep.has(c.id)),
  };
}
