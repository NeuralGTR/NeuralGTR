/**
 * What the native app is given for Word, Excel and PowerPoint files, recorded for the Rust side's tests
 * (app/crates/ngtr-app/tests/office.rs). After a change on purpose: `npx vitest run src/app-host/office.test.ts -u`,
 * then `cargo test` in app/.
 */

import path from "node:path";

import { expect, it } from "vitest";

import { toLine } from "@/lib/workspace/wire";

import { writeZip } from "../code/zip";
import { officeOf, type Office, type OfficeKind } from "./office";

const zip = (files: Record<string, string | Buffer>) => writeZip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })));
const rels = (...r: [id: string, target: string][]) => `<Relationships>${r.map(([id, to]) => `<Relationship Id="${id}" Target="${to}"/>`).join("")}</Relationships>`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

const p = (runs: string, look = "") => `<w:p>${look && `<w:pPr>${look}</w:pPr>`}${runs}</w:p>`;
const r = (text: string, look = "") => `<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const cell = (text: string) => `<w:tc>${p(r(text))}</w:tc>`;
const picture = (id: string, alt: string) => `<w:r><w:drawing><wp:docPr descr="${alt}"/><a:blip r:embed="${id}"/></w:drawing></w:r>`;

const word = zip({
  "word/document.xml": `<w:document><w:body>
    ${p(r("Shop plan"), '<w:pStyle w:val="Heading1"/>')}
    ${p(r("The shop adds ") + r("tax", "<w:b/>") + r(" to the ") + r("total", "<w:i/>") + r(", not to ") + r("gift cards", '<w:u w:val="single"/>') + r(" or shipping", "<w:strike/>") + r("."))}
    ${p(r("Costs"), '<w:pStyle w:val="Heading2"/>')}
    ${p(r("Rent and power"), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')}
    ${p(r("Paid each month"), '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>')}
    <w:tbl><w:tr>${cell("What")}${cell("Cost")}</w:tr><w:tr>${cell("Rent")}${cell("900")}</w:tr></w:tbl>
    ${p(picture("good", "The front door"))}
    ${p(picture("bad", "A damaged one"))}
  </w:body></w:document>`,
  "word/_rels/document.xml.rels": rels(["good", "media/a.png"], ["bad", "media/b.png"]),
  "word/media/a.png": PNG,
  "word/media/b.png": "no picture",
});

const rows = (n: number) => Array.from({ length: n }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>Item ${i + 1}</t></is></c><c r="C${i + 2}"><v>${(i + 1) * 5}</v></c></row>`).join("");
const sheet = (inside: string) => `<worksheet><sheetData>${inside}</sheetData></worksheet>`;
const excel = zip({
  "xl/workbook.xml": '<workbook><sheets><sheet name="Costs" r:id="r1"/><sheet name="Notes" r:id="r2"/><sheet name="Empty" r:id="r3"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": rels(["r1", "worksheets/sheet1.xml"], ["r2", "worksheets/sheet2.xml"], ["r3", "worksheets/sheet3.xml"]),
  "xl/worksheets/sheet1.xml": sheet(rows(200)),
  "xl/worksheets/sheet2.xml": sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>${"A long note that goes on. ".repeat(6).trim()}</t></is></c></row>`),
  "xl/worksheets/sheet3.xml": sheet(""),
});

const shape = (type: string, text: string) => `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const slide = (inside: string) => `<p:sld><p:cSld><p:spTree>${inside}</p:spTree></p:cSld></p:sld>`;
const powerpoint = zip({
  "ppt/presentation.xml": '<p:presentation><p:sldIdLst><p:sldId r:id="r1"/><p:sldId r:id="r2"/></p:sldIdLst></p:presentation>',
  "ppt/_rels/presentation.xml.rels": rels(["r1", "slides/slide1.xml"], ["r2", "slides/slide2.xml"]),
  "ppt/slides/slide1.xml": slide(shape("title", "Opening day") + shape("body", "Doors at nine")),
  "ppt/slides/slide2.xml": slide(shape("title", "After that")),
});

it("gives the native app what it draws", async () => {
  const files: [OfficeKind, Buffer][] = [["word", word], ["excel", excel], ["powerpoint", powerpoint]];
  const all = files.map(([kind, data]) => officeOf(kind, data) as Office);
  expect(all[0]).toMatchObject({ kind: "word", cut: false, blocks: [{ type: "heading" }, { type: "text" }, { type: "heading" }, { type: "item" }, { type: "item", level: 1 }, { type: "table" }, { type: "image" }, { type: "image" }] });
  expect(all[1]).toMatchObject({ sheets: [{ name: "Costs", columns: 3 }, { name: "Notes" }, { rows: [] }] });
  expect(all[2]).toMatchObject({ slides: [[{ type: "heading" }, {}], [{}]] });
  const sent = all.map((data) => (JSON.parse(toLine({ t: "notice", channel: "x", data })) as { data: unknown }).data);
  await expect(sent.map((s) => JSON.stringify(s)).join("\n") + "\n").toMatchFileSnapshot(path.join(import.meta.dirname, "../../../app/fixtures/office.json"));
});

it("says what is wrong with a file it can't read", () => {
  expect(officeOf("word", Buffer.from("PK"))).toBe("unreadable");
  expect(officeOf("excel", word)).toBe("unreadable");
  expect(officeOf("word", zip({ "word/document.xml": "<a>" + " ".repeat(60 * 1024 * 1024) }))).toBe("large");
});
