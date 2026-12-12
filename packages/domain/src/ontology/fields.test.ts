import { describe, expect, it } from "vitest";
import * as z from "zod";
import { f, optional } from "./fields.ts";

const accepts = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

describe("ontology field builders (research R5)", () => {
  it("validates each kind and records its column", () => {
    const cases: [ReturnType<(typeof f)[keyof typeof f]>, unknown, unknown, string][] = [
      [f.id(), "0195c5a0-7b5e-7c3f-9d2a-1b2c3d4e5f60", "not-a-uuid", "uuid"],
      [f.text(), "Groceries", "", "text"],
      [f.bool(), true, "yes", "boolean"],
      [f.int(), 3, 3.5, "integer"],
      [f.money(), -5000, 10.5, "money"],
      [f.date(), "2026-02-28", "2026-02-30", "date"],
      [f.month(), "2026-12", "2026-13", "month"],
      [f.timestamp(), "2026-12-12T11:06:32Z", "2026-12-12", "timestamp"],
      [f.enum(["cleared", "uncleared"]), "cleared", "pending", "enum"],
    ];
    for (const [field, valid, invalid, column] of cases) {
      expect(field.column).toBe(column);
      expect(accepts(field.schema, valid), `${column} valid`).toBe(true);
      expect(accepts(field.schema, invalid), `${column} invalid`).toBe(false);
    }
  });

  it("rejects money outside the safe integer range", () => {
    expect(accepts(f.money().schema, 2 ** 53)).toBe(false);
  });

  it("records the target of a reference", () => {
    const field = f.ref("Account");
    expect(field.column).toBe("uuid");
    expect(field.ref).toBe("Account");
  });

  it("lets an optional field be absent, stored as null", () => {
    const field = optional(f.text());
    expect(field.optional).toBe(true);
    expect(field.schema.parse(undefined)).toBeNull();
    expect(field.schema.parse(null)).toBeNull();
    expect(field.schema.parse("memo")).toBe("memo");
  });
});
