import * as z from "zod";
import { placesIn, sectionOf, starredPlaces } from "../engine/accountSections.ts";
import { f } from "../ontology/fields.ts";
import type { AccountType, PlanState, RowOf } from "../ontology/objects.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";

type Place = RowOf<"AccountPlace">;
type Order = "sortOrder" | "starOrder";

/** The number that puts an account after every one of these. */
const after = (places: readonly Place[], order: Order): number =>
  Math.max(-1, ...places.map((p) => p[order] ?? -1)) + 1;

const placeOf = (state: PlanState, accountId: string): Place => {
  const place = state.accountPlaces.find((p) => p.accountId === accountId);
  if (place === undefined) throw new Error(`account ${accountId} has no place`);
  return place;
};

const update = (
  accountId: string,
  fields: Partial<Pick<Place, "sortOrder" | "starOrder">>,
): FactChange => ({ op: "update", type: "AccountPlace", row: { accountId, ...fields } });

/** A new account's place, last in its section (feature 004, US5-AS5). */
export const newPlace = (state: PlanState, accountId: string, type: AccountType): FactChange => ({
  op: "insert",
  type: "AccountPlace",
  row: {
    accountId,
    planId: state.plan.id,
    sortOrder: after(placesIn(state, sectionOf(type)), "sortOrder"),
    starOrder: null,
  },
});

/** Puts a closed account being reopened last in its section (US5-AS5). */
export const reopenedPlace = (state: PlanState, account: RowOf<"Account">): FactChange =>
  update(account.id, {
    sortOrder: after(placesIn(state, sectionOf(account.type)), "sortOrder"),
  });

/** Removes the star of an account that closes, which reopening does not bring back (US5-AS4). */
export const unstarred = (state: PlanState, accountId: string): FactChange[] =>
  placeOf(state, accountId).starOrder === null ? [] : [update(accountId, { starOrder: null })];

/** Puts one account after another, or first, and renumbers the rest, writing what changed. */
function moved(
  places: readonly Place[],
  order: Order,
  accountId: string,
  afterAccountId: string | null,
): FactChange[] {
  const rest = places.filter((p) => p.accountId !== accountId);
  const own = places.filter((p) => p.accountId === accountId);
  const at = rest.findIndex((p) => p.accountId === afterAccountId) + 1;
  return [...rest.slice(0, at), ...own, ...rest.slice(at)].flatMap((p, i) =>
    p[order] === i ? [] : [update(p.accountId, { [order]: i })],
  );
}

const moveInput = z.object({
  accountId: f.id().schema,
  /** The account it goes after, or null to go first. */
  afterAccountId: f.id().schema.nullable(),
});

const badOrder = (message: string): ActionError => ({ code: "order.invalid", message });

/** Both accounts a move names, found in the plan and not the same one. */
function checkMove(state: PlanState, input: z.infer<typeof moveInput>): ActionError | null {
  for (const id of [input.accountId, input.afterAccountId]) {
    const missing = id === null ? null : checkRef(state.accounts, id, state.plan.id, "Account");
    if (missing) return missing;
  }
  return input.accountId === input.afterAccountId
    ? badOrder("an account does not go after itself")
    : null;
}

/**
 * Moves an open account after another of its section, or first, and renumbers that section alone
 * (feature 004, US5, FR-014; register YR-93, [ACCOUNT]; research R6). Named by its neighbour, a
 * move made offline still makes sense where another member added or moved an account meanwhile.
 */
export const moveAccount = defineAction<PlanState, z.infer<typeof moveInput>>({
  name: "moveAccount",
  input: moveInput,
  preconditions: (state, input) => {
    const bad = checkMove(state, input);
    if (bad) return bad;
    const named = state.accounts.filter(
      (a) => a.id === input.accountId || a.id === input.afterAccountId,
    );
    if (named.some((a) => a.closed))
      return { code: "account.closed", message: "a closed account has no place in its section" };
    return new Set(named.map((a) => sectionOf(a.type))).size > 1
      ? badOrder("an account moves within its own section")
      : null;
  },
  apply: (state, input) => {
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (account === undefined) throw new Error("checked by the preconditions");
    const places = placesIn(state, sectionOf(account.type));
    return moved(places, "sortOrder", account.id, input.afterAccountId);
  },
});

const starInput = z.object({ accountId: f.id().schema, starred: z.boolean() });

/**
 * Stars an open cash or credit account, last among the starred, or removes its star (US5-AS3,
 * FR-015; register YR-93). The star is the plan's, seen by every member (Lab L-141).
 */
export const setAccountStar = defineAction<PlanState, z.infer<typeof starInput>>({
  name: "setAccountStar",
  input: starInput,
  preconditions: (state, input) => {
    const missing = checkRef(state.accounts, input.accountId, state.plan.id, "Account");
    const account = state.accounts.find((a) => a.id === input.accountId);
    if (missing || account === undefined) return missing;
    const section = sectionOf(account.type);
    if (section !== "cash" && section !== "credit")
      return { code: "account.type", message: "only a cash or credit account is starred" };
    return account.closed
      ? { code: "account.closed", message: "a closed account is not starred" }
      : null;
  },
  apply: (state, { accountId, starred }) => {
    if (!starred) return unstarred(state, accountId);
    return placeOf(state, accountId).starOrder === null
      ? [update(accountId, { starOrder: after(starredPlaces(state), "starOrder") })]
      : [];
  },
});

/** Moves a starred account after another starred one, or first (US5-AS3; register YR-93). */
export const moveStarredAccount = defineAction<PlanState, z.infer<typeof moveInput>>({
  name: "moveStarredAccount",
  input: moveInput,
  preconditions: (state, input) => {
    const bad = checkMove(state, input);
    if (bad) return bad;
    const starred = new Set(starredPlaces(state).map((p) => p.accountId));
    return [input.accountId, input.afterAccountId].every((id) => id === null || starred.has(id))
      ? null
      : badOrder("only starred accounts have a place among the starred");
  },
  apply: (state, input) =>
    moved(starredPlaces(state), "starOrder", input.accountId, input.afterAccountId),
});
