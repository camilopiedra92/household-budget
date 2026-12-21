import { parseAmount } from "../money/parse.ts";
import { isoDate, InvalidDate, type IsoDate } from "../time/time.ts";
import {
  refuse,
  undecodableLines,
  withOptions,
  type BadLine,
  type FileOptions,
  type StatementParse,
  type StatementRow,
} from "./statement.ts";

const dot = { currencySymbol: "", decimalSeparator: ".", groupSeparator: "" };

/** The encodings R15 supports, by the names OFX headers and XML prologs use for them. */
const labels: Readonly<Record<string, string>> = {
  "utf-8": "utf-8",
  utf8: "utf-8",
  "us-ascii": "utf-8",
  "windows-1252": "windows-1252",
  "1252": "windows-1252",
  "iso-8859-1": "iso-8859-1",
  "8859-1": "iso-8859-1",
  latin1: "iso-8859-1",
};

type Declared = { readonly label: string } | { readonly bad: BadLine };

/**
 * The encoding a file declares (R15): OFX 2.x's XML prolog, else OFX 1.x's `ENCODING` and
 * `CHARSET` headers, else UTF-8. Headers are ASCII, so they are read before decoding.
 */
function declaredEncoding(bytes: Uint8Array): Declared {
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  const lineOf = (index: number): number => head.slice(0, index).split("\n").length;
  const prolog = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(head);
  if (prolog?.[1] !== undefined) {
    const label = labels[prolog[1].toLowerCase()];
    return label === undefined
      ? { bad: { line: lineOf(prolog.index), reason: `unsupported encoding ${prolog[1]}` } }
      : { label };
  }
  if (/^\s*<\?xml/i.test(head)) return { label: "utf-8" };
  const encoding = /^ENCODING:(.*)$/im.exec(head);
  if (encoding?.[1]?.trim().toUpperCase() === "UTF-8") return { label: "utf-8" };
  const charset = /^CHARSET:(.*)$/im.exec(head);
  if (charset === null) return { label: "utf-8" };
  const name = charset[1]?.trim() ?? "";
  // CHARSET NONE with ENCODING USASCII is plain 7-bit text, which UTF-8 decodes unchanged.
  const label = labels[name.toUpperCase() === "NONE" ? "us-ascii" : name.toLowerCase()];
  return label === undefined
    ? { bad: { line: lineOf(charset.index), reason: `unsupported charset ${name}` } }
    : { label };
}

const entities: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/**
 * XML's five named entities and numeric references, which OFX 1.x files use too; null when a
 * reference names no character.
 */
/** XML 1.0's Char production: what a character reference may name. */
const xmlChar = (code: number): boolean =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff);

function unescape(text: string): string | null {
  const references = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
  const code = (ref: string): number =>
    /^#x/i.test(ref) ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
  for (const [, ref = ""] of text.matchAll(references)) {
    if (ref.startsWith("#") && !xmlChar(code(ref))) return null;
  }
  return text.replace(references, (whole, ref: string) =>
    ref.startsWith("#") ? String.fromCodePoint(code(ref)) : (entities[ref.toLowerCase()] ?? whole),
  );
}

/**
 * OFX 2.x is XML: its comments are dropped and its CDATA sections escaped, newlines kept so that
 * every offset stays on its line.
 */
const plainXml = (text: string): string =>
  text
    .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ""))
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, data: string) =>
      data.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    );

/** `DTPOSTED` is `YYYYMMDD`, optionally followed by a time and zone that the date ignores. */
function postedDate(value: string): IsoDate | null {
  if (!/^\d{8}/.test(value)) return null;
  try {
    return isoDate(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`);
  } catch (error) {
    if (error instanceof InvalidDate) return null;
    throw error;
  }
}

interface Field {
  readonly value: string;
  readonly line: number;
}

/**
 * Reads OFX 1.x (SGML) and 2.x (XML) statements, QFX included, from the file's bytes (FR-001,
 * research R2; https://support.ynab.com/en_us/file-based-import-a-guide-Bkj4Sszyo): each `STMTTRN` gives a row from `DTPOSTED`, `TRNAMT`, `NAME` and `MEMO`. A file
 * with any line it cannot read is refused whole as `import.format`, listing every such line (R15).
 */
export function parseOfx(bytes: Uint8Array, options: FileOptions): StatementParse {
  const declared = declaredEncoding(bytes);
  const bad: BadLine[] =
    "bad" in declared ? [declared.bad] : undecodableLines(bytes, declared.label);
  if (bad.length > 0 || "bad" in declared) return refuse(bad);
  const text = plainXml(new TextDecoder(declared.label).decode(bytes));
  const lineAt = lineIndex(text);
  const body = text.search(/<OFX>/i);
  if (body === -1) return refuse([{ line: 1, reason: "no OFX element" }]);
  // Every "<" in the body opens a tag; one that does not is a line the parser cannot read.
  for (const broken of text.slice(body).matchAll(/<(?!\/?[A-Za-z0-9.]+\s*\/?>)/g)) {
    bad.push({ line: lineAt(body + broken.index), reason: "a tag that does not close" });
  }
  const rows: StatementRow[] = [];
  let fields: Map<string, Field> | null = null;
  let opened = 0;
  const unclosed = (line: number) =>
    bad.push({ line, reason: "a transaction that does not close" });
  for (const tag of text.slice(body).matchAll(/<(\/?)([A-Za-z0-9.]+)\s*(\/?)>([^<]*)/g)) {
    const name = (tag[2] ?? "").toUpperCase();
    const line = lineAt(body + tag.index);
    if (name === "STMTTRN" && tag[1] === "") {
      if (fields !== null) unclosed(opened);
      fields = new Map();
      opened = line;
    } else if (name === "STMTTRN" && fields !== null) {
      const row = readRow(fields, opened, bad);
      if (row !== null) rows.push(withOptions(row, options));
      fields = null;
    } else if (fields !== null && tag[1] === "") {
      const value = tag[3] === "/" ? "" : unescape((tag[4] ?? "").trim());
      if (value === null) bad.push({ line, reason: "a character reference to no character" });
      else fields.set(name, { value, line });
    }
  }
  if (fields !== null) unclosed(opened);
  bad.sort((a, b) => a.line - b.line);
  return bad.length > 0 ? refuse(bad) : { ok: true, rows };
}

function readRow(fields: ReadonlyMap<string, Field>, opened: number, bad: BadLine[]) {
  const posted = fields.get("DTPOSTED");
  const trnamt = fields.get("TRNAMT");
  const date = posted === undefined ? null : postedDate(posted.value);
  const amount = trnamt === undefined ? null : parseAmount(trnamt.value.replace(/^\+/, ""), dot);
  if (posted === undefined) bad.push({ line: opened, reason: "a transaction with no DTPOSTED" });
  else if (date === null) bad.push({ line: posted.line, reason: "a date it cannot read" });
  if (trnamt === undefined) bad.push({ line: opened, reason: "a transaction with no TRNAMT" });
  else if (amount?.ok !== true) bad.push({ line: trnamt.line, reason: "an amount it cannot read" });
  if (date === null || amount?.ok !== true) return null;
  const memo = fields.get("MEMO")?.value;
  return {
    date,
    amount: amount.value,
    name: fields.get("NAME")?.value ?? "",
    ...(memo === undefined ? {} : { memo }),
  };
}

/** The 1-based line of a character offset. */
function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}
