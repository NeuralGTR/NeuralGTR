/** Reading a PDF's text with pdf.js, shared by attachments (lib/chat/attachments.ts) and Code's read_file (lib/agent/node/pdf.ts). */

interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: readonly object[] }> }>;
}

/** Each page's text, in order, until `maxChars` are read. */
export async function pdfPages(doc: PdfDoc, maxChars: number): Promise<string[]> {
  const pages: string[] = [];
  let chars = 0;
  for (let i = 1; i <= doc.numPages && chars < maxChars; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    const text = items.map((item) => ("str" in item ? `${String(item.str)}${"hasEOL" in item && item.hasEOL ? "\n" : " "}` : "")).join("");
    pages.push(text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim());
    chars += text.length;
  }
  return pages;
}
