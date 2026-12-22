import { expect, it } from "vitest";
import type { PlanFacts } from "../ontology/objects.ts";
import { accountSections } from "./accountSections.ts";
import { planFacts } from "./facts-builder.ts";

const built = planFacts("2026-12")
  .account("b", "checking")
  .account("a", "savings")
  .account("card", "creditCard")
  .account("line", "lineOfCredit")
  .account("mortgage", "mortgage")
  .account("asset", "otherAsset")
  .account("debt", "otherLiability")
  .account("old-z", "cash")
  .account("old-y", "creditCard")
  .build();
/** Every place numbered alike but those given. */
const facts = (places: Record<string, [number, number | null]>): PlanFacts => ({
  ...built,
  accounts: built.accounts.map((a) =>
    a.id.startsWith("old") ? { ...a, closed: true, name: a.id === "old-z" ? "alpha" : "Beta" } : a,
  ),
  accountPlaces: built.accountPlaces.map((p) => {
    const [sortOrder, starOrder] = places[p.accountId] ?? [0, null];
    return { ...p, sortOrder, starOrder };
  }),
});

it("lists each section by its order, a tie to the id, and the closed ones apart by name (FR-014)", () => {
  expect(accountSections(facts({ card: [2, null], line: [1, null] }))).toEqual({
    starred: [],
    open: {
      cash: ["a", "b"],
      credit: ["line", "card"],
      loans: ["mortgage"],
      tracking: ["asset", "debt"],
    },
    closed: ["old-z", "old-y"],
  });
});

it("lists the starred ones in their own order, a tie to the id, whatever their section (L-141)", () => {
  const starred = facts({ b: [0, 1], a: [5, 1], card: [9, 0] });
  expect(accountSections(starred).starred).toEqual(["card", "a", "b"]);
});
