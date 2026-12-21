import { describe, expect, it } from "vitest";
import type { RowOf } from "../ontology/objects.ts";
import { planFacts } from "./facts-builder.ts";
import { foldText, payeeSuggestions, resolvePayee } from "./payees.ts";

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

const uuid = (n: number) => `0195c5a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const payee = (n: number, name: string, renameOnImport = true): RowOf<"Payee"> => ({
  id: uuid(n),
  planId: uuid(0),
  name,
  transferAccountId: null,
  hidden: false,
  kind: "standard",
  renameOnImport,
  categorization: "history",
  defaultCategoryId: null,
});
const rule = (
  n: number,
  payeeN: number,
  operator: "is" | "contains",
  operand: string,
): RowOf<"PayeeRenameRule"> => ({
  id: uuid(n),
  planId: uuid(0),
  payeeId: uuid(payeeN),
  operator,
  operand,
  operandKey: foldText(operand),
});

describe("resolvePayee: the payee an imported text takes (FR-011, research R5)", () => {
  const netflix = payee(1, "Netflix");
  const amazon = payee(2, "Amazon");

  it("follows a CONTAINS rule on an ordered substring, in any case (US3-AS2)", () => {
    const rules = [rule(10, 1, "contains", "netflix")];
    expect(resolvePayee([netflix], rules, "PAYPAL *NETFLIX.COM 123")).toBe(netflix.id);
    expect(resolvePayee([netflix], rules, "XILFTEN")).toBeNull();
  });

  it("follows an IS rule on the whole text only, in any case (US3-AS1)", () => {
    const rules = [rule(10, 2, "is", "AMZN MKTP US*2K4")];
    expect(resolvePayee([amazon], rules, "amzn mktp us*2k4")).toBe(amazon.id);
    expect(resolvePayee([amazon], rules, "AMZN MKTP US*2K4 X")).toBeNull();
  });

  it("applies a payee when any of its rules matches (US3-AS3)", () => {
    const rules = [rule(10, 1, "contains", "netflix"), rule(11, 1, "is", "NFLX")];
    expect(resolvePayee([netflix], rules, "nflx")).toBe(netflix.id);
  });

  it("ranks an IS rule before any CONTAINS rule, whatever their order (US3-AS4, YR-65)", () => {
    const rules = [rule(10, 1, "contains", "shop"), rule(11, 2, "is", "lab shop")];
    expect(resolvePayee([netflix, amazon], rules, "LAB SHOP")).toBe(amazon.id);
  });

  it("then ranks the operand first in folded order (US3-AS4, YR-65, L-108)", () => {
    const rules = [rule(10, 1, "contains", "Shop"), rule(11, 2, "contains", "LAB")];
    expect(resolvePayee([netflix, amazon], rules, "lab shop")).toBe(amazon.id);
  });

  it("then, between identical rules, the payee created most recently (US3-AS4, [RENAME], L-108)", () => {
    const rules = [rule(10, 1, "contains", "LAB"), rule(11, 2, "contains", "lab")];
    expect(resolvePayee([netflix, amazon], rules, "lab shop")).toBe(amazon.id);
  });

  it('keeps a text marked "don\'t rename" as its own payee, before any rule (US3-AS5, [RENAME])', () => {
    const own = payee(3, "PayPal *Netflix", false);
    const rules = [rule(10, 1, "contains", "netflix")];
    expect(resolvePayee([netflix, own], rules, "PAYPAL *NETFLIX")).toBe(own.id);
  });

  it("with no rule, takes the payee of that name, folded, else none (US3-AS6, api.ynab.com)", () => {
    const shop = payee(3, "Corner Shop");
    expect(resolvePayee([netflix, shop], [], "CORNER SHOP")).toBe(shop.id);
    expect(resolvePayee([netflix, shop], [], "Corner Shops")).toBeNull();
  });

  it("takes a rule over a payee whose name is the text (US3-AS6: rule, then name)", () => {
    const shop = payee(3, "Netflix Store");
    const rules = [rule(10, 1, "contains", "netflix")];
    expect(resolvePayee([netflix, shop], rules, "netflix store")).toBe(netflix.id);
  });
});

describe("payeeSuggestions: other categories used with a payee (FR-013, research R6, L-109)", () => {
  const shop = uuid(1);
  const categories = [2, 3, 4, 5, 6, 7, 8].map(uuid);
  const [a = "", b = "", c = "", d = "", e = "", f = "", g = ""] = categories;
  const facts = () => {
    const builder = planFacts("2026-01").account("cash", "cash");
    for (const id of categories) builder.categoryNamed(id);
    const dated = (day: number, category: string | null, payeeId: string | null = shop) =>
      builder.transaction("cash", `2026-03-${String(day).padStart(2, "0")}`, -1_000, category, {
        payeeId,
      });
    dated(1, a);
    dated(2, b);
    dated(3, c);
    dated(4, a);
    dated(5, d);
    dated(6, e);
    dated(7, f);
    dated(8, g);
    dated(9, null);
    dated(10, "uncategorized");
    dated(11, "rta");
    dated(12, b, null);
    const built = builder.build();
    return { ...built, payees: [{ ...payee(1, "Shop"), defaultCategoryId: g }] };
  };

  it("gives up to five other distinct categories, newest by date, Ready to Assign in, uncategorised out", () => {
    expect(payeeSuggestions(facts(), shop)).toEqual(["rta", f, e, d, a]);
  });

  it("puts the later entry first on the same date", () => {
    const built = planFacts("2026-01")
      .account("cash", "cash")
      .categoryNamed(a)
      .categoryNamed(b)
      .transaction("cash", "2026-03-01", -1_000, b, { id: uuid(21), payeeId: shop })
      .transaction("cash", "2026-03-01", -1_000, a, { id: uuid(22), payeeId: shop })
      .build();
    const facts = { ...built, payees: [payee(1, "Shop")] };
    expect(payeeSuggestions(facts, shop)).toEqual([a, b]);
  });
});
