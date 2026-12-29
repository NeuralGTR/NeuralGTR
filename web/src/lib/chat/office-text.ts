import { unzipSync, strFromU8 } from "fflate";

/**
 * Text of Word (.docx) and Excel (.xlsx) files, read in the page like PDFs (docs/product/web.md#how-it-works, Attachments).
 * Both are zip archives of XML (Office Open XML). We read only the parts that hold text: a document's body
 * (paragraphs, and tables as Markdown tables) and a workbook's sheets (each a Markdown table under its name).
 * Pure: bytes in, text out, so it runs the same in the page, in Code and in tests.
 */

/** Most rows and columns kept from one sheet; a note says how many were left out. */
export const MAX_SHEET_ROWS = 5_000;
export const MAX_SHEET_COLUMNS = 100;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML's entities as characters. */
export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

function unzipParts(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, string> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => wanted(f.name) });
  } catch {
    throw new Error("not a valid Office file");
  }
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]));
}

/** A cell's text in a Markdown table: one line, pipes escaped. */
const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();

function markdownTable(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  if (!width) return "";
  const pad = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i] ?? "")).join(" | ")} |`;
  return [pad(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(pad)].join("\n");
}

// ---------- Word ----------

/** One paragraph's text: runs' text, tabs and line breaks. */
function paragraphText(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
    if (m[1] !== undefined) out += decode(m[1]);
    else out += m[2] === "tab" ? "\t" : "\n";
  }
  return out;
}

/** Heading level from the paragraph's style (Heading1 … Heading6, Title). */
function headingLevel(xml: string): number {
  const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(xml)?.[1] ?? "";
  if (/^title$/i.test(style)) return 1;
  const n = /^heading\s?(\d)$/i.exec(style)?.[1];
  return n ? Math.min(6, Number(n)) : 0;
}

function tableMarkdown(xml: string): string {
  const rows = [...xml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((tr) =>
    [...tr[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((tc) =>
      [...tc[0].matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((p) => paragraphText(p[0])).join(" "),
    ),
  );
  return rows.length ? markdownTable(rows) : "";
}

/** The text of a .docx file: paragraphs (headings as `#`), tables as Markdown tables. */
export function docxText(bytes: Uint8Array): string {
  const parts = unzipParts(bytes, (n) => n === "word/document.xml");
  const doc = parts["word/document.xml"];
  if (doc === undefined) throw new Error("not a Word document");
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(doc)?.[1] ?? doc;
  const blocks: string[] = [];
  // Tables and paragraphs in order; a table is matched whole so its paragraphs aren't read twice. A nested
  // table (rare) ends the outer one early, and the rest of the outer table reads as paragraphs.
  for (const m of body.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[^>]*\/>|<w:p\b[\s\S]*?<\/w:p>/g)) {
    const xml = m[0];
    if (xml.startsWith("<w:tbl")) {
      const t = tableMarkdown(xml);
      if (t) blocks.push(t);
      continue;
    }
    const text = paragraphText(xml).trim();
    if (!text) continue;
    const level = headingLevel(xml);
    const list = /<w:numPr>/.test(xml);
    blocks.push(level ? `${"#".repeat(level)} ${text}` : list ? `- ${text}` : text);
  }
  return blocks.join("\n\n");
}

// ---------- Excel ----------

/** Column letters of a cell reference ("AB12" → 27, zero-based). */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "") n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => decode(m[1])).join("");

/** The text of an .xlsx file: every sheet as a Markdown table under its name, cached values (not formulas). */
export function xlsxText(bytes: Uint8Array): string {
  const parts = unzipParts(bytes, (n) => n === "xl/workbook.xml" || n === "xl/sharedStrings.xml" || n === "xl/_rels/workbook.xml.rels" || /^xl\/worksheets\/[^/]+\.xml$/.test(n));
  const workbook = parts["xl/workbook.xml"];
  if (workbook === undefined) throw new Error("not an Excel workbook");
  const shared = [...(parts["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const targets = new Map<string, string>();
  for (const m of (parts["xl/_rels/workbook.xml.rels"] ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) targets.set(id, target.replace(/^\/?(xl\/)?/, "xl/"));
  }
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m, i) => ({
    name: decode(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? `Sheet${i + 1}`),
    path: targets.get(/\br:id="([^"]+)"/.exec(m[0])?.[1] ?? "") ?? `xl/worksheets/sheet${i + 1}.xml`,
  }));

  const out: string[] = [];
  for (const sheet of sheets) {
    const xml = parts[sheet.path];
    if (xml === undefined) continue;
    const rows: string[][] = [];
    let extraRows = 0;
    let extraColumns = false;
    for (const row of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const cells: string[] = [];
      for (const c of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const inner = c[2] ?? "";
        const ref = /\br="([^"]+)"/.exec(attrs)?.[1];
        const col = ref ? columnIndex(ref) : cells.length;
        if (col >= MAX_SHEET_COLUMNS) {
          extraColumns = true;
          continue;
        }
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
        const value =
          type === "s" ? (shared[Number(v)] ?? "") : type === "inlineStr" ? textOf(inner) : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : decode(v ?? "");
        cells[col] = value;
      }
      if (!cells.some((x) => x?.trim())) continue;
      if (rows.length >= MAX_SHEET_ROWS) {
        extraRows++;
        continue;
      }
      rows.push(Array.from(cells, (x) => x ?? ""));
    }
    const notes = [
      extraRows ? `${extraRows.toLocaleString("en-US")} more rows not shown.` : "",
      extraColumns ? `Columns past ${MAX_SHEET_COLUMNS} not shown.` : "",
    ].filter(Boolean);
    out.push([`## ${sheet.name}`, rows.length ? markdownTable(rows) : "(empty)", ...notes].join("\n\n"));
  }
  return out.join("\n\n");
}

/** Text of a .docx or .xlsx file by its extension. */
export function officeText(name: string, bytes: Uint8Array): string {
  const ext = name.toLowerCase().split(".").pop();
  return ext === "xlsx" ? xlsxText(bytes) : docxText(bytes);
}
