import { describe, expect, it } from "vitest";
import { planFacts } from "../engine/facts-builder.ts";
import { stateOf } from "../engine/state.ts";
import { deleteAccount } from "./accounts.ts";
import { deleteCategory } from "./categories.ts";
import { runAction } from "./define.ts";

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const migration = `migration:ynab:${uuid(1)}`;
const at = "2026-03-12T10:00:00.000Z";
const loan = uuid(10);
const food = uuid(11);
const paid = uuid(12);

/** A plan with a mortgage and the category paired to it (FR-005), plus a standard one. */
function withLoan(pairedDeleted: boolean) {
  const facts = planFacts()
    .account(loan, "mortgage")
    .categoryNamed(food)
    .categoryNamed(paid)
    .build();
  return {
    ...facts,
    categories: facts.categories.map((c) =>
      c.id === paid ? { ...c, linkedAccountId: loan, deleted: pairedDeleted } : c,
    ),
  };
}

describe("deletions a migration replays (T042, US4 review F7 and F8)", () => {
  it("lets a migration tombstone an emptied category without writing movements (F8)", () => {
    const facts = planFacts().categoryNamed(food).build();
    expect(
      runAction(deleteCategory, stateOf(facts, "2026-03-12", migration), {
        categoryId: food,
        movementIds: [],
        movedAt: at,
      }),
    ).toEqual({
      ok: true,
      changes: [
        {
          op: "update",
          type: "Category",
          row: expect.objectContaining({ id: food, deleted: true }) as unknown,
        },
      ],
    });
  });

  it("refuses a migration deleting a category that still holds money (FR-023)", () => {
    const facts = planFacts().categoryNamed(food).assign(food, "2026-03", 5_000).build();
    expect(
      runAction(deleteCategory, stateOf(facts, "2026-03-12", migration), {
        categoryId: food,
        movementIds: [uuid(30)],
        movedAt: at,
      }),
    ).toMatchObject({ ok: false, error: { code: "delete.referenced" } });
  });

  it("refuses a loan's paired category as the replacement (F7)", () => {
    expect(
      runAction(deleteCategory, stateOf(withLoan(false)), {
        categoryId: food,
        reassignTo: paid,
        movementIds: [],
        movedAt: at,
      }),
    ).toMatchObject({ ok: false, error: { code: "loan.pairedCategory" } });
  });

  it("deletes a loan whose paired category is a tombstone, unlinking it (F7)", () => {
    const result = runAction(deleteAccount, stateOf(withLoan(true)), { accountId: loan });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.changes).toContainEqual({
      op: "update",
      type: "Category",
      row: { id: paid, linkedAccountId: null },
    });
    expect(result.changes.at(-1)).toEqual({ op: "delete", type: "Account", key: { id: loan } });
  });

  it("deletes a loan whose paired category is live, unpairing it (feature 004, research R3)", () => {
    const result = runAction(deleteAccount, stateOf(withLoan(false)), { accountId: loan });
    expect(result.ok && result.changes).toContainEqual({
      op: "update",
      type: "Category",
      row: { id: paid, linkedAccountId: null },
    });
  });
});
