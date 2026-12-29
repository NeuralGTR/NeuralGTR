import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { MAX_BLOCKS, MAX_COLUMNS, MAX_ROWS, excelPreview, slidesPreview, wordPreview } from "./office-preview";
import { MAX_XML_BYTES, TooLarge, parseXml, unpack } from "./office-xml";
import { looksBinary, pictureInProject, previewKind, previewText } from "./preview";

const zip = (files: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v])));
const rels = (...r: [id: string, target: string, mode?: string][]) =>
  `<?xml version="1.0"?><Relationships>${r.map(([id, t, m]) => `<Relationship Id="${id}" Target="${t}"${m ? ` TargetMode="${m}"` : ""}/>`).join("")}</Relationships>`;
const word = (body: string, more: Record<string, string | Uint8Array> = {}) => zip({ "word/document.xml": `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`, ...more });
const png = new Uint8Array([137, 80, 78, 71]);

describe("Word", () => {
  it("reads headings, emphasis, lists, tables and pictures in order", () => {
    const { blocks, cut } = wordPreview(
      word(
        `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Plan &amp; cost</w:t></w:r></w:p>
         <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r><w:r><w:rPr><w:b w:val="0"/><w:i/></w:rPr><w:t xml:space="preserve"> not</w:t></w:r></w:p>
         <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>
         <w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>
         <w:p><w:r><w:drawing><wp:docPr descr="A chart"/><a:blip r:embed="rId4"/></w:drawing></w:r></w:p>`,
        { "word/_rels/document.xml.rels": rels(["rId4", "media/image1.png"]), "word/media/image1.png": png },
      ),
    );
    expect(cut).toBe(false);
    expect(blocks).toEqual([
      { type: "heading", level: 2, runs: [{ text: "Plan & cost" }] },
      { type: "text", runs: [{ text: "Bold", bold: true }, { text: " not", italic: true }] },
      { type: "item", level: 1, runs: [{ text: "Item" }] },
      { type: "table", rows: [[[{ type: "text", runs: [{ text: "A1" }] }], []]] },
      { type: "image", mime: "image/png", data: png, alt: "A chart" },
    ]);
  });

  it("leaves out deleted text, field codes, pictures on the web and files that aren't pictures", () => {
    const { blocks } = wordPreview(
      word(
        `<w:p><w:del><w:r><w:t>gone</w:t></w:r></w:del><w:r><w:instrText>INCLUDEPICTURE "https://x.test/a.png"</w:instrText><w:t>kept</w:t></w:r>
         <w:r><w:drawing><a:blip r:embed="out"/></w:drawing><w:drawing><a:blip r:embed="page"/></w:drawing></w:r></w:p>`,
        { "word/_rels/document.xml.rels": rels(["out", "https://x.test/a.png", "External"], ["page", "media/x.html"]), "word/media/x.html": "<script>" },
      ),
    );
    expect(blocks).toEqual([{ type: "text", runs: [{ text: "kept" }] }]);
  });

  it("stops at a number of paragraphs", () => {
    const { blocks, cut } = wordPreview(word("<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(MAX_BLOCKS + 5)));
    expect([blocks.length, cut]).toEqual([MAX_BLOCKS, true]);
  });
});

describe("Excel", () => {
  const book = (sheet: string, more: Record<string, string> = {}, sheets = '<sheet name="Costs" r:id="r1"/>') =>
    zip({
      "xl/workbook.xml": `<workbook><sheets>${sheets}</sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": rels(["r1", "worksheets/sheet1.xml"]),
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
      ...more,
    });

  it("reads text, numbers, dates, percents and true or false where they stand", () => {
    const [sheet] = excelPreview(
      book(
        `<row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2"><v>12.5</v></c><c r="D2" s="1"><v>46378</v></c><c r="E2" s="2"><v>0.125</v></c><c r="F2" t="b"><v>1</v></c><c r="G2" s="3"><v>46378.5</v></c></row>`,
        {
          "xl/sharedStrings.xml": "<sst><si><r><t>Re</t></r><r><t>nt</t></r><rPh><t>x</t></rPh></si></sst>",
          "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-409]d/m/yyyy h:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="170"/></cellXfs></styleSheet>`,
        },
      ),
    );
    expect(sheet).toEqual({ name: "Costs", columns: 7, cut: false, rows: [{ n: 2, cells: ["Rent", "", "12.5", "2026-12-22", "12.5%", "TRUE", "2026-12-22 12:00:00"] }] });
  });

  it("shows no hidden sheet, and says when a sheet goes on", () => {
    const rows = Array.from({ length: MAX_ROWS + 1 }, (_, i) => `<row r="${i + 1}"><c><v>${i}</v></c></row>`).join("");
    const sheets = excelPreview(book(rows, {}, '<sheet name="Secret" state="hidden" r:id="r1"/><sheet name="Shown" r:id="r1"/>'));
    expect(sheets.map((s) => [s.name, s.rows.length, s.cut])).toEqual([["Shown", MAX_ROWS, true]]);
    const [wide] = excelPreview(book(`<row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c><c r="ZZZZZZ1"><v>3</v></c></row>`));
    expect([wide.columns, wide.cut]).toEqual([1, true]);
    expect(MAX_COLUMNS).toBeGreaterThan(1);
  });
});

it("reads a PowerPoint's slides in the deck's order, titles first", () => {
  const slide = (shapes: string) => `<p:sld><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;
  const shape = (ph: string, text: string) => `<p:sp><p:nvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:rPr b="1"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const { slides, cut } = slidesPreview(
    zip({
      "ppt/presentation.xml": `<p:presentation><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": rels(["a", "slides/slide1.xml"], ["b", "/ppt/slides/slide2.xml"]),
      "ppt/slides/slide1.xml": slide(`<p:pic><p:nvPicPr><p:cNvPr descr="Logo"/></p:nvPicPr><p:blipFill><a:blip r:embed="i"/></p:blipFill></p:pic>`),
      "ppt/slides/_rels/slide1.xml.rels": rels(["i", "../media/image1.png"]),
      "ppt/media/image1.png": png,
      "ppt/slides/slide2.xml": slide(shape('<p:ph type="sldNum"/>', "1") + shape('<p:ph idx="1"/>', "Point") + shape('<p:ph type="title"/>', "Title")),
    }),
  );
  expect(cut).toBe(false);
  expect(slides).toEqual([
    [
      { type: "heading", level: 2, runs: [{ text: "Title", bold: true }] },
      { type: "item", level: 0, runs: [{ text: "Point", bold: true }] },
    ],
    [{ type: "image", mime: "image/png", data: png, alt: "Logo" }],
  ]);
});

describe("files made to do harm", () => {
  it("refuses a DTD, tags that don't match, a cut-off file and absurd nesting", () => {
    for (const bad of ['<!DOCTYPE a [<!ENTITY b "bb">]><a>&b;</a>', "<a><b></a></b>", "<a>", "<a", "<a".repeat(5), "<a>".repeat(500) + "</a>".repeat(500)]) expect(() => parseXml(bad), bad.slice(0, 20)).toThrow("not valid XML");
  });

  it("reads long hostile text in one pass", () => {
    const started = performance.now();
    parseXml(`<a ${"b".repeat(2_000_000)}>${"&".repeat(1_000_000)}</a>`);
    parseXml(`<a>${"<b/>".repeat(200_000)}</a>`);
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it("stops before unpacking a zip bomb", () => {
    const bomb = zipSync({ "word/document.xml": new Uint8Array(MAX_XML_BYTES + 1) });
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => wordPreview(bomb)).toThrow(TooLarge);
  });

  it("never unpacks more than a zip entry says it holds", () => {
    const lying = zipSync({ "word/document.xml": new Uint8Array(1_000_000).fill(65) });
    // The size the archive's directory gives, made small.
    const at = lying.findIndex((_, i) => lying[i] === 0x50 && lying[i + 1] === 0x4b && lying[i + 2] === 1 && lying[i + 3] === 2);
    new DataView(lying.buffer, lying.byteOffset).setUint32(at + 24, 10, true);
    let got = 0;
    try {
      got = unpack(lying, () => true, null).get("word/document.xml")?.length ?? 0;
    } catch {
      // refused: as good
    }
    expect(got).toBeLessThanOrEqual(10);
  });

  it("says a file that isn't what its name says can't be read", () => {
    for (const read of [wordPreview, excelPreview, slidesPreview]) {
      expect(() => read(strToU8("hello"))).toThrow("not a valid Office file");
      expect(() => read(zip({ "a.txt": "x" }))).toThrow(/^not /);
    }
  });
});

it("knows what to show a file as, and its text", () => {
  expect(["a.PDF", "x/b.docx", "c.xlsm", "d.pptx", "e.svg", "README.md", "f.ts", "Makefile", "g.constructor", ".env"].map(previewKind)).toEqual(["pdf", "word", "excel", "powerpoint", "image", "markdown", "text", "text", "text", "text"]);
  expect([looksBinary(new Uint8Array([1, 0, 2])), looksBinary(strToU8("héllo")), looksBinary(new Uint8Array([0xff, 0xfe, 65, 0]))]).toEqual([true, false, false]);
  expect([previewText(new Uint8Array([0xff, 0xfe, 65, 0])), previewText(strToU8("\ufeffhé"))]).toEqual(["A", "hé"]);
});

it("takes a Markdown file's pictures from the project only", () => {
  expect(["img/a%20b.png?raw=1", "../a.png", "/logo.svg"].map((s) => pictureInProject("docs/x.md", s))).toEqual(["docs/img/a b.png", "docs/../a.png", "logo.svg"]);
  for (const s of ["https://x.test/a.png", "//x.test/a.png", "/\\x.test/a.png", "file:///a.png", "data:image/png;base64,AA", "C:/a.png", "%zz.png", "a.txt", ""]) expect(pictureInProject("x.md", s), s).toBeNull();
});
