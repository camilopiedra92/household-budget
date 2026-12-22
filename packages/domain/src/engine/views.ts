import { movablePresets, type PlanFacts, type PlanState, type RowOf } from "../ontology/objects.ts";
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
export const presetViewNames = ["overspent", ...movablePresets] as const;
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

/** A view that can move: a preset, or a saved view by its id. */
export interface PlacedView {
  readonly view: string;
  /** The preset it is, or null for a saved view. */
  readonly preset: (typeof movablePresets)[number] | null;
  readonly sortOrder: number;
}

/** The views that can move, in order: a tie falls to the presets, by name, then to the lower id. */
export function placedViews(state: PlanState): PlacedView[] {
  const placed: PlacedView[] = [
    ...state.presetViewPlaces.map(({ preset, sortOrder }) => ({ view: preset, preset, sortOrder })),
    ...state.savedViewPlaces.map((p) => ({ view: p.viewId, preset: null, sortOrder: p.sortOrder })),
  ];
  return placed.sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      Number(a.preset === null) - Number(b.preset === null) ||
      (a.view < b.view ? -1 : 1),
  );
}

/**
 * The views in the plan's one order, presets by name and saved ones by id: Overspent stays first,
 * after All, which lists everything and is the app's own (US6-AS6, FR-018; register YR-94, L-150).
 */
export const viewOrder = (state: PlanState): readonly string[] => [
  "overspent",
  ...placedViews(state).map((v) => v.view),
];

/** A saved view's categories in the plan's order, without the hidden ones it holds (US6-AS2). */
export function savedViewCategories(state: PlanState, viewId: string): readonly string[] {
  const held = new Set(
    state.savedViewCategories.filter((c) => c.viewId === viewId).map((c) => c.categoryId),
  );
  return shownCategories(state)
    .map((c) => c.id)
    .filter((id) => held.has(id));
}
