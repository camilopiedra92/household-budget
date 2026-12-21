import { describe, expect, it } from "vitest";
import { foldText } from "./payees.ts";

describe("foldText: how renaming rules and payee names compare (FR-011, research R15, Lab L-108)", () => {
  it("ignores case", () => {
    expect(foldText("AMZN")).toBe(foldText("amzn"));
  });

  it("treats a composed and a decomposed é as one letter", () => {
    expect(foldText("caf\u00e9")).toBe(foldText("cafe\u0301"));
  });

  it("keeps accents significant: café is not cafe", () => {
    expect(foldText("café")).not.toBe(foldText("CAFE"));
  });

  it("folds the same on every device, whatever its locale: İ is not lowered to a dotless i", () => {
    expect(foldText("İSTANBUL")).toBe("i\u0307stanbul");
  });
});
