import { describe, expect, it } from "vitest";
import type { FieldSpec } from "./fields.ts";
import { accountTypes, isOnBudget, objectTypes, schemaOf, type ObjectTypeName } from "./objects.ts";

const field = (type: ObjectTypeName, name: string): FieldSpec<unknown> => {
  const fields: Record<string, FieldSpec<unknown>> = objectTypes[type].fields;
  const spec = fields[name];
  if (!spec) throw new Error(`no field ${type}.${name}`);
  return spec;
};
const accepts = (type: ObjectTypeName, name: string, value: unknown): boolean =>
  field(type, name).schema.safeParse(value).success;

describe("Object Types (data-model.md)", () => {
  it("Account.type accepts exactly YNAB's 13 account types", () => {
    expect(accountTypes).toHaveLength(13);
    for (const type of accountTypes) expect(accepts("Account", "type", type)).toBe(true);
    expect(accepts("Account", "type", "brokerage")).toBe(false);
  });

  it("onBudget follows from the account type and is not stored", () => {
    expect(isOnBudget("checking")).toBe(true);
    expect(isOnBudget("lineOfCredit")).toBe(true);
    expect(isOnBudget("otherAsset")).toBe(false);
    expect(isOnBudget("mortgage")).toBe(false);
    expect(objectTypes.Account.fields).not.toHaveProperty("onBudget");
  });

  it("group and category kinds accept only their enums", () => {
    expect(accepts("CategoryGroup", "kind", "creditCardPayments")).toBe(true);
    expect(accepts("CategoryGroup", "kind", "hidden")).toBe(false);
    expect(accepts("Category", "kind", "readyToAssignInflow")).toBe(true);
    expect(accepts("Category", "kind", "split")).toBe(false);
  });

  it("cleared state and flag colour accept only their enums", () => {
    expect(accepts("Transaction", "cleared", "reconciled")).toBe(true);
    expect(accepts("Transaction", "cleared", "pending")).toBe(false);
    expect(accepts("Transaction", "flagColor", "purple")).toBe(true);
    expect(accepts("Transaction", "flagColor", null)).toBe(true);
    expect(accepts("Transaction", "flagColor", "pink")).toBe(false);
  });

  it("a money movement amount must be greater than zero", () => {
    expect(accepts("MoneyMovement", "amount", 1)).toBe(true);
    expect(accepts("MoneyMovement", "amount", 0)).toBe(false);
    expect(accepts("MoneyMovement", "amount", -5)).toBe(false);
  });

  it("derives a whole-object schema from the declaration", () => {
    const result = schemaOf("MonthNote").safeParse({
      planId: "0195c5a0-7b5e-7c3f-9d2a-1b2c3d4e5f60",
      month: "2026-12",
      note: "Bonus month",
    });
    expect(result.success).toBe(true);
  });
});
