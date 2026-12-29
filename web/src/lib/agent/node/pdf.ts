import { pdfPages } from "@/lib/documents/pdf-text";

/** Characters of one PDF that are read: what fits in the largest windows, and a bound on a huge or hostile file. */
const MAX_CHARS = 1_000_000;

/** pdf.js, loaded once. */
async function load() {
  // It runs its worker's code here when it finds it under this name, instead of loading a file a bundle doesn't have.
  // @ts-expect-error -- pdf.js ships no types for its worker, which is only handed back to it.
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
  // As it loads it warns that it can't draw without a canvas package. Only text is read, and ngtr's screen is the terminal.
  const { warn } = console;
  console.warn = (...args: unknown[]) => (/^Warning: Cannot (?:load|access|polyfill)/.test(String(args[0])) ? undefined : warn.apply(console, args));
  try {
    return await import("pdfjs-dist/legacy/build/pdf.mjs");
  } finally {
    console.warn = warn;
  }
}
let library: ReturnType<typeof load> | null = null;

type Doc = Awaited<ReturnType<Awaited<ReturnType<typeof load>>["getDocument"]>["promise"]>;

/** Opens a PDF for `read`, and closes it. Nothing in the file is ever run (no scripts, no compiled functions, no fetches). */
export async function withPdf<T>(data: Uint8Array, read: (doc: Doc) => Promise<T>): Promise<T> {
  const pdfjs = await (library ??= load());
  // A copy: pdf.js takes the bytes it is given over.
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0, useSystemFonts: false, disableFontFace: true, isEvalSupported: false } as Parameters<typeof pdfjs.getDocument>[0]);
  try {
    return await read(await task.promise);
  } finally {
    await task.destroy();
  }
}

/**
 * A PDF's text for NeuralGTR Code's `read_file` and ngtr's `@file` (docs/product/code.md#pictures-and-pdfs): each page
 * under a `--- page n ---` line. Null when it has no text (a scan). pdf.js in Node, loaded only when a PDF is read; its
 * worker runs in this process.
 */
export async function pdfText(data: Uint8Array): Promise<string | null> {
  return withPdf(data, async (doc) => {
    const pages = await pdfPages(doc, MAX_CHARS);
    if (!pages.some(Boolean)) return null;
    const text = pages.map((p, i) => `--- page ${i + 1} of ${doc.numPages} ---\n${p || "(no text on this page)"}`).join("\n\n");
    return pages.length < doc.numPages ? `${text}\n\n(Pages ${pages.length + 1} to ${doc.numPages} aren't read: the file is too long.)` : text;
  });
}
