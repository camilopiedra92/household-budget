import { describe, expect, it } from "vitest";
import { parseOfx } from "./ofx.ts";
import type { FileOptions } from "./statement.ts";

const plain: FileOptions = { importMemos: true, swapPayeeMemo: false, swapInflowOutflow: false };
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A synthetic OFX 1.x (SGML) statement: leaf elements are not closed. */
const sgml = (transactions: string, header = "ENCODING:USASCII\nCHARSET:1252"): string =>
  `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\n${header}\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n` +
  `<OFX>\n<BANKMSGSRSV1>\n<STMTTRNRS>\n<STMTRS>\n<CURDEF>USD\n<BANKTRANLIST>\n<DTSTART>20261201\n<DTEND>20261221\n` +
  transactions +
  `</BANKTRANLIST>\n</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>\n`;

const trn = (date: string, amount: string, name: string, memo?: string): string =>
  `<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>${date}\n<TRNAMT>${amount}\n<FITID>F${date}${amount}\n<NAME>${name}\n` +
  (memo === undefined ? "" : `<MEMO>${memo}\n`) +
  `</STMTTRN>\n`;

describe("parseOfx", () => {
  it("parses two identical rows as two (US1-AS1)", () => {
    const row = trn("20261215120000.000[-5:EST]", "-294.23", "CORNER SHOP", "card 1234");
    const result = parseOfx(utf8(sgml(row + row)), plain);
    expect(result).toEqual({
      ok: true,
      rows: [
        { date: "2026-12-15", amount: -294_230, payeeText: "CORNER SHOP", memo: "card 1234" },
        { date: "2026-12-15", amount: -294_230, payeeText: "CORNER SHOP", memo: "card 1234" },
      ],
    });
  });

  describe("file options (FR-001)", () => {
    const file = utf8(sgml(trn("20261216", "-12.50", "FUEL STOP", "pump 4")));
    it("drops memos when importing memos is off", () => {
      const result = parseOfx(file, { ...plain, importMemos: false });
      expect(result.ok && result.rows).toEqual([
        { date: "2026-12-16", amount: -12_500, payeeText: "FUEL STOP" },
      ]);
    });
    it("swaps payee and memo", () => {
      const result = parseOfx(file, { ...plain, swapPayeeMemo: true });
      expect(result.ok && result.rows).toEqual([
        { date: "2026-12-16", amount: -12_500, payeeText: "pump 4", memo: "FUEL STOP" },
      ]);
    });
    it("swaps inflow and outflow", () => {
      const result = parseOfx(file, { ...plain, swapInflowOutflow: true });
      expect(result.ok && result.rows).toEqual([
        { date: "2026-12-16", amount: 12_500, payeeText: "FUEL STOP", memo: "pump 4" },
      ]);
    });
  });

  describe("encodings (R15)", () => {
    /** Latin-1 and Windows-1252 agree below 0x80 and on é (0xE9): one byte per character. */
    const singleByte = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

    it("decodes an OFX 1.x file by its CHARSET header", () => {
      const result = parseOfx(singleByte(sgml(trn("20261217", "-4.10", "CAF\u00c9 ROYAL"))), plain);
      expect(result.ok && result.rows.map((r) => r.payeeText)).toEqual(["CAF\u00c9 ROYAL"]);
    });

    it("decodes an OFX 2.x file by its XML prolog, closed elements and entities included", () => {
      const xml =
        `<?xml version="1.0" encoding="ISO-8859-1" standalone="no"?>\n` +
        `<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>\n` +
        `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>` +
        `<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261218</DTPOSTED><TRNAMT>1500.00</TRNAMT>` +
        `<FITID>X1</FITID><NAME>JOS\u00c9 &amp; SONS</NAME><MEMO>wage</MEMO></STMTTRN>` +
        `</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
      const result = parseOfx(singleByte(xml), plain);
      expect(result).toEqual({
        ok: true,
        rows: [
          { date: "2026-12-18", amount: 1_500_000, payeeText: "JOS\u00c9 & SONS", memo: "wage" },
        ],
      });
    });
  });

  it("reads an OFX 2.x file with a comment, an empty element and CDATA (review F8)", () => {
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n<!-- exported by a bank -->\n` +
      `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>` +
      `<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261218</DTPOSTED><TRNAMT>-7.00</TRNAMT>` +
      `<FITID>X2</FITID><SIC/><CHECKNUM /><NAME><![CDATA[A & B <SHOP>]]></NAME></STMTTRN>` +
      `</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    expect(parseOfx(utf8(xml), plain)).toEqual({
      ok: true,
      rows: [{ date: "2026-12-18", amount: -7_000, payeeText: "A & B <SHOP>" }],
    });
  });

  describe("a file it cannot read is refused whole (R15)", () => {
    const lineOf = (text: string, marker: string): number =>
      text.split("\n").findIndex((line) => line.includes(marker)) + 1;
    const badLines = (result: ReturnType<typeof parseOfx>): readonly number[] =>
      result.ok ? [] : result.error.details.map((bad) => bad.line);

    it("refuses a CHARSET it does not support", () => {
      const text = sgml(trn("20261217", "-4.10", "SHOP"), "ENCODING:USASCII\nCHARSET:950");
      const result = parseOfx(utf8(text), plain);
      expect(result.ok || result.error.code).toBe("import.format");
      expect(badLines(result)).toEqual([lineOf(text, "CHARSET:950")]);
    });

    it("refuses bytes invalid in the declared encoding, with no replacement character", () => {
      const text = sgml(trn("20261217", "-4.10", "SHOP?"), "ENCODING:UTF-8\nCHARSET:NONE");
      const bytes = utf8(text);
      bytes[bytes.indexOf("?".charCodeAt(0))] = 0xff;
      expect(badLines(parseOfx(bytes, plain))).toEqual([lineOf(text, "SHOP?")]);
    });

    it("refuses a transaction never closed, a file with no OFX element, and a reference to no character (review F6, F8, F9)", () => {
      const open = sgml(
        "<STMTTRN>\n<DTPOSTED>20261217\n<TRNAMT>-1.00\n<NAME>A\n" + trn("20261218", "-2.00", "B"),
      );
      expect(badLines(parseOfx(utf8(open), plain))).toEqual([lineOf(open, "<STMTTRN>")]);
      const none = "OFXHEADER:100\nDATA:OFXSGML\n\nnot a statement\n";
      expect(parseOfx(utf8(none), plain)).toMatchObject({
        ok: false,
        error: { code: "import.format" },
      });
      for (const ref of ["&#99999999;", "&#xD800;", "&#0;"]) {
        const huge = sgml(trn("20261217", "-1.00", `X${ref}Y`));
        expect(badLines(parseOfx(utf8(huge), plain)), ref).toEqual([lineOf(huge, "X&#")]);
      }
    });

    it("lists every bad line: a broken tag, an amount and a date it cannot read, a row with no amount", () => {
      const text = sgml(
        trn("20261217", "-4.10", "GOOD") +
          "<STMTTRN>\n<DTPOSTED>20261217\n<TRNAMT-5.00\n<NAME>BROKEN TAG\n</STMTTRN>\n" +
          trn("20261218", "12.3.4", "BAD AMOUNT") +
          trn("2026AB19", "-1.00", "BAD DATE"),
      );
      const result = parseOfx(utf8(text), plain);
      expect(result.ok || result.error.code).toBe("import.format");
      expect(badLines(result)).toEqual([
        lineOf(text, "<TRNAMT-5.00") - 2,
        lineOf(text, "<TRNAMT-5.00"),
        lineOf(text, "<TRNAMT>12.3.4"),
        lineOf(text, "<DTPOSTED>2026AB19"),
      ]);
    });
  });
});
