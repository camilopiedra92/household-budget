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

  it("Target.kind accepts YNAB's five target kinds (data-model Target)", () => {
    for (const kind of [
      "neededForSpending",
      "targetBalance",
      "targetBalanceByDate",
      "monthlySavings",
      "debtPayment",
    ]) {
      expect(accepts("Target", "kind", kind)).toBe(true);
    }
    expect(accepts("Target", "kind", "creditCard")).toBe(false);
  });

  it("Target.cadence accepts YNAB's goal_cadence 0..14 or none, and nothing else", () => {
    for (let cadence = 0; cadence <= 14; cadence += 1) {
      expect(accepts("Target", "cadence", cadence)).toBe(true);
    }
    expect(accepts("Target", "cadence", null)).toBe(true);
    expect(accepts("Target", "cadence", 15)).toBe(false);
    expect(accepts("Target", "cadence", -1)).toBe(false);
    expect(accepts("Target", "cadenceFrequency", 0)).toBe(false);
    expect(accepts("Target", "cadenceFrequency", 2)).toBe(true);
  });

  it("Target.day is a weekday 0..6 or a day of month up to 31, or none", () => {
    expect(accepts("Target", "day", 0)).toBe(true);
    expect(accepts("Target", "day", 31)).toBe(true);
    expect(accepts("Target", "day", null)).toBe(true);
    expect(accepts("Target", "day", 32)).toBe(false);
    expect(accepts("Target", "day", -1)).toBe(false);
  });

  it("ExpectedIncome.amount may be zero but never negative", () => {
    expect(accepts("ExpectedIncome", "amount", 0)).toBe(true);
    expect(accepts("ExpectedIncome", "amount", 5_000)).toBe(true);
    expect(accepts("ExpectedIncome", "amount", -1)).toBe(false);
  });

  it("keys a target by its category, a snooze by category and month, expected income by plan and month", () => {
    expect(objectTypes.Target.key).toEqual(["categoryId"]);
    expect(objectTypes.TargetSnooze.key).toEqual(["categoryId", "month"]);
    expect(objectTypes.ExpectedIncome.key).toEqual(["planId", "month"]);
  });

  it("ScheduledTransaction.frequency accepts exactly YNAB's 13 frequencies", () => {
    const frequencies = [
      "never",
      "daily",
      "weekly",
      "everyOtherWeek",
      "twiceAMonth",
      "every4Weeks",
      "monthly",
      "everyOtherMonth",
      "every3Months",
      "every4Months",
      "twiceAYear",
      "yearly",
      "everyOtherYear",
    ];
    for (const frequency of frequencies) {
      expect(accepts("ScheduledTransaction", "frequency", frequency)).toBe(true);
    }
    expect(accepts("ScheduledTransaction", "frequency", "biweekly")).toBe(false);
    expect(accepts("ScheduledTransaction", "frequency", "every2Weeks")).toBe(false);
  });
  it("an import id is at most 36 characters, as YNAB's API allows (data-model Transaction.importId)", () => {
    expect(accepts("Transaction", "importId", "YNAB:-294230:2015-12-30:1")).toBe(true);
    expect(accepts("Transaction", "importId", "x".repeat(36))).toBe(true);
    expect(accepts("Transaction", "importId", "x".repeat(37))).toBe(false);
    expect(accepts("Transaction", "importId", null)).toBe(true);
  });

  it("a renaming rule is IS or CONTAINS on a non-empty operand (data-model PayeeRenameRule)", () => {
    expect(accepts("PayeeRenameRule", "operator", "contains")).toBe(true);
    expect(accepts("PayeeRenameRule", "operator", "startsWith")).toBe(false);
    expect(accepts("PayeeRenameRule", "operand", "")).toBe(false);
    expect(objectTypes.PayeeRenameRule.unique).toContainEqual({
      fields: ["payeeId", "operator", "operandKey"],
    });
  });

  it("adds the Credit Card Interest category and the Manual Balance Adjustment payee kinds", () => {
    expect(accepts("Category", "kind", "creditCardInterest")).toBe(true);
    expect(accepts("Payee", "kind", "manualBalanceAdjustment")).toBe(true);
  });

  it("keys a blocked import id by account and id, and a matched partner by the import's own id", () => {
    expect(objectTypes.BlockedImportId.key).toEqual(["accountId", "importId"]);
    expect(objectTypes.MatchedPartner.key).toEqual(["id"]);
    expect(objectTypes.MatchedPartner.unique).toContainEqual({ fields: ["transactionId"] });
    expect(objectTypes.Transaction.unique).toContainEqual({ fields: ["accountId", "importId"] });
  });
});
