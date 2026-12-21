import { describe, expect, it } from "vitest";
import { foldText } from "./payees.ts";

describe("foldText: how renaming rules and payee names compare (FR-011, research R15, Lab L-108)", () => {
  it("ignores case", () => {
    expect(foldText("AMZN")).toBe(foldText("amzn"));
  });

  it("keeps a decomposed é apart from a composed one, as YNAB does (Lab L-108)", () => {
    expect(foldText("cafe\u0301108")).not.toBe(foldText("CAF\u00c9108"));
  });

  it("folds an accented capital: CAFÉ matches café (Lab L-108)", () => {
    expect(foldText("CAF\u00c9108")).toBe(foldText("caf\u00e9108"));
  });

  it("keeps accents significant: café is not cafe (Lab L-108)", () => {
    expect(foldText("café")).not.toBe(foldText("CAFE"));
  });

  it("folds the same on every device, whatever its locale: İ is not lowered to a dotless i", () => {
    expect(foldText("İSTANBUL")).toBe("i\u0307stanbul");
  });
});
