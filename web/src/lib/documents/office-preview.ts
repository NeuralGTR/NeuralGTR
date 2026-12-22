/**
 * Word, Excel and PowerPoint files as what the preview draws (docs/product/code.md#file-previews): plain data that React
 * turns into elements, never HTML from the file. Text, headings, lists, tables, pictures and simple emphasis; not the
 * page's layout, fonts or colours. Links, macros, embedded objects and anything outside the file are left out.
 */

import { columnIndex } from "@/lib/chat/office-text";

import { child, childrenOf, find, part, relationships, unpack, type XmlNode } from "./office-xml";
import { imageType } from "./preview";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}
export type Block =
  | { type: "heading"; level: number; runs: Run[] }
  | { type: "text"; runs: Run[] }
  | { type: "item"; level: number; runs: Run[] }
  | { type: "table"; rows: Block[][][] }
  | { type: "image"; mime: string; data: Uint8Array; alt: string };

/** `cut`: there is more in the file than is shown. */
export interface DocumentPreview {
  blocks: Block[];
  cut: boolean;
}
export interface Sheet {
  name: string;
  /** The widest row shown. */
  columns: number;
  rows: { n: number; cells: string[] }[];
  cut: boolean;
}
export interface SlidesPreview {
  slides: Block[][];
  cut: boolean;
}

export const MAX_BLOCKS = 4_000;
export const MAX_ROWS = 1_000;
export const MAX_COLUMNS = 50;
export const MAX_SLIDES = 200;

const PICTURES = /\/media\/[^/]+\.(png|jpe?g|gif|webp|bmp)$/i;

/** Counts what has been drawn, so a file can't make the page draw without end. */
class Budget {
  cut = false;
  private left = MAX_BLOCKS;
  take(): boolean {
    if (this.left <= 0) this.cut = true;
    else this.left--;
    return !this.cut;
  }
}

/** A switch as Office writes it: there, unless its value says no. */
const on = (n: XmlNode | undefined, attr: string) => !!n && !["0", "false", "off", "none", "noStrike"].includes(n.attrs.get(attr) ?? "");

/** Neighbouring runs that look the same, as one. */
function join(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && !last.bold === !r.bold && !last.italic === !r.italic && !last.underline === !r.underline && !last.strike === !r.strike) last.text += r.text;
    else if (r.text) out.push({ ...r });
  }
  return out;
}
const hasText = (runs: Run[]) => runs.some((r) => r.text.trim());

interface Source {
  files: Map<string, Uint8Array>;
  rels: Map<string, string>;
  budget: Budget;
}

/** The picture a `<a:blip r:embed>` below `n` names, when the file holds it. */
function picture(n: XmlNode, from: Source, alt: string): Block | null {
  const name = from.rels.get(find(n, "a:blip")?.attrs.get("r:embed") ?? "");
  const data = name ? from.files.get(name) : undefined;
  const mime = name ? imageType(name) : undefined;
  return data && mime ? { type: "image", mime, data, alt } : null;
}

// ---------- Word ----------

/** Left out of a document's text: deleted text, field codes, and the older copy of a newer drawing. */
const WORD_SKIPPED = new Set(["w:del", "w:moveFrom", "mc:Fallback", "w:pPr", "w:rPr", "w:instrText"]);

function wordParagraph(p: XmlNode, from: Source): Block[] {
  const runs: Run[] = [];
  const pictures: Block[] = [];
  const walk = (n: XmlNode, style: Omit<Run, "text">) => {
    for (const c of n.children) {
      if (WORD_SKIPPED.has(c.name)) continue;
      if (c.name === "w:t") runs.push({ ...style, text: c.text });
      else if (c.name === "w:tab") runs.push({ ...style, text: "\t" });
      else if (c.name === "w:br" || c.name === "w:cr") runs.push({ ...style, text: "\n" });
      else if (c.name === "w:drawing") {
        const block = picture(c, from, find(c, "wp:docPr")?.attrs.get("descr") ?? "");
        if (block) pictures.push(block);
      } else if (c.name === "w:r") {
        const props = child(c, "w:rPr");
        const u = child(props, "w:u");
        walk(c, {
          ...(on(child(props, "w:b"), "w:val") && { bold: true }),
          ...(on(child(props, "w:i"), "w:val") && { italic: true }),
          ...(u && on(u, "w:val") && { underline: true }),
          ...(on(child(props, "w:strike"), "w:val") && { strike: true }),
        });
      } else walk(c, style);
    }
  };
  walk(p, {});
  const props = child(p, "w:pPr");
  const style = child(props, "w:pStyle")?.attrs.get("w:val") ?? "";
  const heading = /^title$/i.test(style) ? 1 : Number(/^heading\s?([1-9])$/i.exec(style)?.[1] ?? 0);
  const list = child(props, "w:numPr");
  const all = join(runs);
  const text: Block[] = !hasText(all)
    ? []
    : heading
      ? [{ type: "heading", level: Math.min(heading, 6), runs: all }]
      : list
        ? [{ type: "item", level: Math.min(8, Number(child(list, "w:ilvl")?.attrs.get("w:val")) || 0), runs: all }]
        : [{ type: "text", runs: all }];
  return [...text, ...pictures];
}

function wordBlocks(n: XmlNode, from: Source): Block[] {
  const out: Block[] = [];
  for (const c of n.children) {
    if (WORD_SKIPPED.has(c.name)) continue;
    if (c.name === "w:p") {
      if (!from.budget.take()) break;
      out.push(...wordParagraph(c, from));
    } else if (c.name === "w:tbl") {
      if (!from.budget.take()) break;
      const rows = childrenOf(c, "w:tr").map((tr) => childrenOf(tr, "w:tc").map((tc) => wordBlocks(tc, from)));
      if (rows.length) out.push({ type: "table", rows });
    } else out.push(...wordBlocks(c, from));
  }
  return out;
}

export function wordPreview(bytes: Uint8Array): DocumentPreview {
  const main = "word/document.xml";
  const files = unpack(bytes, (n) => n === main || n === "word/_rels/document.xml.rels", PICTURES);
  const body = child(child(part(files, main), "w:document"), "w:body");
  if (!body) throw new Error("not a Word document");
  const budget = new Budget();
  const blocks = wordBlocks(body, { files, rels: relationships(files, main), budget });
  return { blocks, cut: budget.cut };
}

// ---------- Excel ----------

type Format = "date" | "time" | "percent" | null;

/** What a number format makes of a number: only the ones that would read as something else without it. */
function formatOf(id: number, custom: Map<number, string>): Format {
  if (id === 9 || id === 10) return "percent";
  if ((id >= 14 && id <= 17) || id === 22) return "date";
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return "time";
  // Quoted text, [colours] and escaped characters aren't part of the pattern.
  const code = (custom.get(id) ?? "").slice(0, 200).replace(/"[^"]*"|\[[^\]]*\]|\\./g, "").toLowerCase();
  if (/[yd]/.test(code)) return "date";
  if (/[hs]/.test(code)) return "time";
  return code.includes("%") ? "percent" : null;
}

function shown(value: string, format: Format, from1904: boolean): string {
  const n = Number(value);
  if (!format || value === "" || !Number.isFinite(n)) return value;
  if (format === "percent") return `${Number((n * 100).toFixed(2))}%`;
  // Days since 1899-12-30, or since 1904-01-01 in files from old Macs.
  const at = new Date(Math.round((n - (from1904 ? 24_107 : 25_569)) * 86_400_000));
  if (n < 0 || Number.isNaN(at.getTime())) return value;
  const [day, time] = at.toISOString().split("T");
  const clock = time.slice(0, 8);
  return format === "time" && n < 1 ? clock : n % 1 ? `${day} ${clock}` : day;
}

const plain = (n: XmlNode): string => (n.name === "rPh" ? "" : n.name === "t" ? n.text : n.children.map(plain).join(""));

export function excelPreview(bytes: Uint8Array): Sheet[] {
  const main = "xl/workbook.xml";
  const files = unpack(bytes, (n) => [main, "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"].includes(n) || /^xl\/worksheets\/[^/]+\.xml$/.test(n), null);
  const book = child(part(files, main), "workbook");
  if (!book) throw new Error("not an Excel workbook");
  const rels = relationships(files, main);
  const strings = childrenOf(child(part(files, "xl/sharedStrings.xml"), "sst"), "si").map(plain);
  const styles = child(part(files, "xl/styles.xml"), "styleSheet");
  const custom = new Map(childrenOf(child(styles, "numFmts"), "numFmt").map((f) => [Number(f.attrs.get("numFmtId")), f.attrs.get("formatCode") ?? ""]));
  const formats = childrenOf(child(styles, "cellXfs"), "xf").map((x) => formatOf(Number(x.attrs.get("numFmtId")), custom));
  const from1904 = on(child(book, "workbookPr"), "date1904") && child(book, "workbookPr")?.attrs.has("date1904") === true;

  const out: Sheet[] = [];
  for (const s of childrenOf(child(book, "sheets"), "sheet")) {
    if ((s.attrs.get("state") ?? "visible") !== "visible") continue;
    const data = child(child(part(files, rels.get(s.attrs.get("r:id") ?? "") ?? ""), "worksheet"), "sheetData");
    const sheet: Sheet = { name: s.attrs.get("name") ?? "", columns: 0, rows: [], cut: false };
    out.push(sheet);
    for (const row of childrenOf(data, "row")) {
      const cells: string[] = [];
      let next = 0;
      for (const c of childrenOf(row, "c")) {
        const ref = c.attrs.get("r");
        const col = ref ? columnIndex(ref) : next;
        next = col + 1;
        const v = child(c, "v")?.text ?? "";
        const type = c.attrs.get("t");
        const text =
          type === "s" ? (strings[Number(v)] ?? "") : type === "inlineStr" ? plain(c) : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : type ? v : shown(v, formats[Number(c.attrs.get("s"))] ?? null, from1904);
        if (!text.trim()) continue;
        if (col < 0 || col >= MAX_COLUMNS) sheet.cut = true;
        else cells[col] = text;
      }
      if (!cells.length) continue;
      if (sheet.rows.length >= MAX_ROWS) {
        sheet.cut = true;
        break;
      }
      sheet.columns = Math.max(sheet.columns, cells.length);
      const last = sheet.rows[sheet.rows.length - 1]?.n ?? 0;
      sheet.rows.push({ n: Number(row.attrs.get("r")) || last + 1, cells: Array.from(cells, (x) => x ?? "") });
    }
  }
  return out;
}

// ---------- PowerPoint ----------

function slideText(body: XmlNode | undefined, title: boolean, bullets: boolean, from: Source): Block[] {
  const out: Block[] = [];
  for (const p of childrenOf(body, "a:p")) {
    const runs = join(
      p.children.flatMap((c): Run[] => {
        if (c.name === "a:br") return [{ text: "\n" }];
        if (c.name !== "a:r" && c.name !== "a:fld") return [];
        const props = child(c, "a:rPr");
        const flag = (name: string) => !!props?.attrs.has(name) && on(props, name);
        return [{ text: child(c, "a:t")?.text ?? "", ...(flag("b") && { bold: true }), ...(flag("i") && { italic: true }), ...(flag("u") && { underline: true }), ...(flag("strike") && { strike: true }) }];
      }),
    );
    if (!hasText(runs)) continue;
    if (!from.budget.take()) break;
    const props = child(p, "a:pPr");
    const level = Math.min(8, Number(props?.attrs.get("lvl")) || 0);
    out.push(title ? { type: "heading", level: 2, runs } : bullets && !child(props, "a:buNone") ? { type: "item", level, runs } : { type: "text", runs });
  }
  return out;
}

function slideBlocks(n: XmlNode, from: Source): Block[] {
  const out: Block[] = [];
  for (const c of n.children) {
    if (from.budget.cut) break;
    if (c.name === "p:sp") {
      const spot = find(child(c, "p:nvSpPr"), "p:ph");
      const type = spot?.attrs.get("type") ?? "";
      if (["dt", "ftr", "sldNum"].includes(type)) continue;
      const title = type === "title" || type === "ctrTitle";
      const blocks = slideText(child(c, "p:txBody"), title, !!spot && (type === "" || type === "body" || type === "obj"), from);
      // The title reads first, wherever it stands in the file.
      if (title) out.unshift(...blocks);
      else out.push(...blocks);
    } else if (c.name === "p:pic") {
      const block = from.budget.take() ? picture(c, from, find(c, "p:cNvPr")?.attrs.get("descr") ?? "") : null;
      if (block) out.push(block);
    } else if (c.name === "p:graphicFrame") {
      const table = find(c, "a:tbl");
      if (table && from.budget.take()) out.push({ type: "table", rows: childrenOf(table, "a:tr").map((tr) => childrenOf(tr, "a:tc").map((tc) => slideText(child(tc, "a:txBody"), false, false, from))) });
    } else if (c.name !== "mc:Fallback") out.push(...slideBlocks(c, from));
  }
  return out;
}

export function slidesPreview(bytes: Uint8Array): SlidesPreview {
  const main = "ppt/presentation.xml";
  const files = unpack(bytes, (n) => n === main || n === "ppt/_rels/presentation.xml.rels" || /^ppt\/slides\/(_rels\/)?[^/]+\.(xml|rels)$/.test(n), PICTURES);
  const deck = child(part(files, main), "p:presentation");
  if (!deck) throw new Error("not a PowerPoint file");
  const rels = relationships(files, main);
  const budget = new Budget();
  const ids = childrenOf(child(deck, "p:sldIdLst"), "p:sldId");
  const slides: Block[][] = [];
  for (const id of ids.slice(0, MAX_SLIDES)) {
    if (budget.cut) break;
    const name = rels.get(id.attrs.get("r:id") ?? "") ?? "";
    const tree = find(part(files, name), "p:spTree");
    slides.push(tree ? slideBlocks(tree, { files, rels: relationships(files, name), budget }) : []);
  }
  return { slides, cut: budget.cut || ids.length > MAX_SLIDES };
}
