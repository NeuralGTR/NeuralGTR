import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { readAttachments } from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";
import { MAX_SHEET_ROWS, docxText, xlsxText } from "@/lib/chat/office-text";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const pkg = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const para = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${run(t)}</w:p>`;
const docx = (body: string) =>
  pkg({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    "word/styles.xml": "<w:styles/>",
  });

describe("Word documents", () => {
  it("reads headings, paragraphs, list items, tabs and entities in order", () => {
    const text = docxText(
      docx(
        para("Quarterly report", "Title") +
          para("Revenue", "Heading2") +
          `<w:p>${run("Up 4% &amp; ")}${run("steady")}<w:r><w:tab/><w:t>next</w:t></w:r></w:p>` +
          '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr>' +
          run("first point") +
          "</w:p><w:p/>",
      ),
    );
    expect(text).toBe("# Quarterly report\n\n## Revenue\n\nUp 4% & steady\tnext\n\n- first point");
  });

  it("turns tables into Markdown tables without reading their paragraphs twice", () => {
    const cell = (t: string) => `<w:tc><w:tcPr/>${para(t)}</w:tc>`;
    const text = docxText(
      docx(para("Before") + `<w:tbl><w:tblPr/><w:tr>${cell("Name")}${cell("Score")}</w:tr><w:tr>${cell("Ana | B")}${cell("9")}</w:tr></w:tbl>` + para("After")),
    );
    expect(text).toBe("Before\n\n| Name | Score |\n| --- | --- |\n| Ana \\| B | 9 |\n\nAfter");
  });

  it("rejects files that aren't Word documents", () => {
    expect(() => docxText(pkg({ "x.txt": "hi" }))).toThrow(/not a Word document/);
    expect(() => docxText(strToU8("plain text"))).toThrow(/not a valid Office file/);
  });
});

const xlsx = (sheets: { name: string; rows: string }[], shared: string[] = []) =>
  pkg({
    "xl/workbook.xml": `<workbook xmlns:r="r"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="ws" Target="worksheets/data${i + 1}.xml"/>`).join("")}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/data${i + 1}.xml`, `<worksheet><sheetData>${s.rows}</sheetData></worksheet>`])),
  });

describe("Excel workbooks", () => {
  it("reads every sheet by its name through the workbook's relationships, with shared, inline, number and boolean cells", () => {
    const text = xlsxText(
      xlsx(
        [
          {
            name: "Sales &amp; costs",
            rows:
              '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
              '<row r="2"><c r="A2" t="inlineStr"><is><t>North</t></is></c><c r="B2"><f>SUM(1,2)</f><v>3.5</v></c></row>' +
              '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3" t="b"><v>1</v></c></row>',
          },
          { name: "Empty", rows: "" },
        ],
        ["Region", "Total", "South"],
      ),
    );
    expect(text).toBe("## Sales & costs\n\n| Region | Total |  |\n| --- | --- | --- |\n| North | 3.5 |  |\n| South |  | TRUE |\n\n## Empty\n\n(empty)");
  });

  it("caps rows and says how many were left out", () => {
    const rows = Array.from({ length: MAX_SHEET_ROWS + 3 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join("");
    const text = xlsxText(xlsx([{ name: "Big", rows }]));
    expect(text).toContain(`| ${MAX_SHEET_ROWS - 1} |`);
    expect(text).not.toContain(`| ${MAX_SHEET_ROWS} |`);
    expect(text.endsWith("3 more rows not shown.")).toBe(true);
  });
});

describe("attaching Office files", () => {
  it("reads .docx and .xlsx files as text attachments, and explains a broken one", async () => {
    const files = [
      new File([docx(para("Hello from Word"))], "notes.docx"),
      new File([xlsx([{ name: "S", rows: '<row r="1"><c r="A1"><v>7</v></c></row>' }])], "data.xlsx"),
      new File([strToU8("not a zip")], "broken.docx"),
    ];
    const attachments: Attachment[] = [];
    const errors = await readAttachments(files, { onRead: (a) => attachments.push(a) });
    attachments.sort((a, b) => files.findIndex((f) => f.name === a.name) - files.findIndex((f) => f.name === b.name));
    expect(attachments.map((a) => [a.name, a.kind, a.text])).toEqual([
      ["notes.docx", "text", "Hello from Word"],
      ["data.xlsx", "text", "## S\n\n| 7 |\n| --- |"],
    ]);
    expect(errors).toEqual([expect.stringMatching(/^broken\.docx could not be read/)]);
  });
});
