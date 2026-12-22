import * as z from "zod";
import { f } from "../ontology/fields.ts";
import { loanAccountTypes, type PlanState, type RowOf } from "../ontology/objects.ts";
import { applyChanges } from "./apply-changes.ts";
import { createCategory } from "./categories.ts";
import { defineAction, type FactChange } from "./define.ts";
import type { ActionError } from "./errors.ts";
import { checkRef } from "./refs.ts";

const pairInput = z.object({
  accountId: f.id().schema,
  /** Where the person started: the loan's page or the category's (register YR-89). */
  from: z.enum(["loan", "category"]),
  pairedCategory: z.union([
    z.object({ categoryId: f.id().schema, groupId: f.id().schema, name: f.text().schema }),
    z.object({ categoryId: f.id().schema }),
  ]),
});

type PairInput = z.infer<typeof pairInput>;
const invalid = (message: string): ActionError => ({ code: "input.invalid", message });

/** The loan account an input names, or why it is none. */
function loanOf(
  state: PlanState,
  id: string,
): { account: RowOf<"Account">; error?: undefined } | { account?: undefined; error: ActionError } {
  const account = state.accounts.find((a) => a.id === id && a.planId === state.plan.id);
  if (account === undefined) return { error: { code: "ref.missing", message: `no Account ${id}` } };
  return loanAccountTypes.includes(account.type)
    ? { account }
    : { error: { code: "account.type", message: "a category is paired with a loan account" } };
}

/** What pairing refuses: an account that is no loan, a loan paired already, a category not free. */
function checkPair(state: PlanState, input: PairInput): ActionError | null {
  const { account, error } = loanOf(state, input.accountId);
  if (error) return error;
  if (state.categories.some((c) => c.linkedAccountId === account.id && !c.deleted)) {
    return invalid("the loan has a paired category already");
  }
  if ("groupId" in input.pairedCategory) {
    if (input.from === "category") return invalid("a new category is paired from the loan");
    return createCategory.preconditions(state, {
      ...input.pairedCategory,
      hidden: false,
      sortOrder: 0,
    });
  }
  const { categoryId } = input.pairedCategory;
  const category = state.categories.find((c) => c.id === categoryId);
  if (category === undefined)
    return checkRef(state.categories, categoryId, state.plan.id, "Category");
  if (category.kind !== "standard" || category.deleted || category.linkedAccountId !== null)
    return invalid(`category ${categoryId} cannot be paired with the loan`);
  // YNAB offers this path only on a category with a debt payment target (YR-89, Lab L-152).
  const target = state.targets.find((t) => t.categoryId === categoryId);
  return input.from === "category" && target?.kind !== "debtPayment"
    ? { code: "target.category", message: "only a debt payment target's category starts a pairing" }
    : null;
}

/**
 * Pairs a category with a loan account, a new one in a group or an existing one, as YNAB's loan
 * account offers in its pair-a-category banner (its setting
 * `dismissed_loan_account_pair_category_banner_for_account_ids`; [CHTYPE] for the replacement that
 * pairs one; register YR-70). The category then carries the loan's link (`linkedAccountId`). From
 * the loan, the category's target and its snoozes go; from the category they stay (FR-002, YR-89,
 * Lab L-138).
 */
export const pairLoanCategory = defineAction<PlanState, PairInput>({
  name: "pairLoanCategory",
  input: pairInput,
  preconditions: checkPair,
  apply: (state, input) => {
    const made =
      "groupId" in input.pairedCategory
        ? createCategory.apply(state, { ...input.pairedCategory, hidden: false, sortOrder: 0 })
        : [];
    const now = applyChanges(state, made);
    const category = now.categories.find((c) => c.id === input.pairedCategory.categoryId);
    if (category === undefined) throw new Error("checked by the preconditions");
    const cleared: FactChange[] =
      input.from === "category"
        ? []
        : [
            ...state.targetSnoozes
              .filter((s) => s.categoryId === category.id)
              .map((s): FactChange => ({
                op: "delete",
                type: "TargetSnooze",
                key: { categoryId: s.categoryId, month: s.month },
              })),
            ...state.targets
              .filter((t) => t.categoryId === category.id)
              .map((t): FactChange => ({
                op: "delete",
                type: "Target",
                key: { categoryId: t.categoryId },
              })),
          ];
    return [
      ...made,
      ...cleared,
      { op: "update", type: "Category", row: { ...category, linkedAccountId: input.accountId } },
    ];
  },
});

const unpairInput = z.object({ accountId: f.id().schema });

const linkedTo = (state: PlanState, accountId: string) =>
  state.categories.filter((c) => c.kind === "standard" && c.linkedAccountId === accountId);
const unlink = (c: RowOf<"Category">): FactChange => ({
  op: "update",
  type: "Category",
  row: { id: c.id, linkedAccountId: null },
});

/**
 * Clears the links to a loan that closes or goes, a deleted category's too: undoing that deletion
 * later would pair a closed loan, so it is refused until the closing is undone. A category keeps its target, snoozes and history (register YR-89,
 * Lab L-138; the article says the target goes, and the Lab outranks it).
 */
export const unpairing = (state: PlanState, accountId: string): FactChange[] =>
  linkedTo(state, accountId).map(unlink);

/** The loan's category, not a deleted one, which undoing its deletion gives back as it was. */
const livePair = (state: PlanState, accountId: string) =>
  linkedTo(state, accountId).filter((c) => !c.deleted);

/** Unpairs a loan, open or closed, from its category (FR-001; Lab L-138, L-140). */
export const unpairLoanCategory = defineAction<PlanState, z.infer<typeof unpairInput>>({
  name: "unpairLoanCategory",
  input: unpairInput,
  preconditions: (state, input) => {
    const { account, error } = loanOf(state, input.accountId);
    if (error) return error;
    return livePair(state, account.id).length === 0 ? invalid("the loan is not paired") : null;
  },
  apply: (state, input) => livePair(state, input.accountId).map(unlink),
});
