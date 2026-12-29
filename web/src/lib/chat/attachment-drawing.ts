/**
 * Attached pictures and PDFs in the page: drawn on a canvas and read with pdf.js in a worker (lib/chat/attachments.ts
 * decides what is taken and how much). The native app's host has its own (desktop/src/app-host/attachments.ts).
 */

import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";
import { MAX_FULL_CHARS, MAX_SCANNED_PAGES, SCANNED_PAGE_SIDE, type PdfRead } from "@/lib/chat/attachments";
import { pdfPages } from "@/lib/documents/pdf-text";

/** A PDF's text, or, when it has none and `images` is on, its first pages drawn as JPEGs. */
export async function readPdf(file: File, images: boolean): Promise<PdfRead> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const text = (await pdfPages(doc, MAX_FULL_CHARS)).join("\n\n");
    const pages: string[] = [];
    if (!text.trim() && images) {
      for (let i = 1; i <= Math.min(doc.numPages, MAX_SCANNED_PAGES); i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: SCANNED_PAGE_SIDE / Math.max(base.width, base.height) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: "#fff" }).promise;
        pages.push(canvas.toDataURL("image/jpeg", 0.85));
        page.cleanup();
      }
    }
    return { text, pages, numPages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

/** A picture as a JPEG data URL, at most MAX_IMAGE_SIDE on its longer side, on white. */
export async function pictureUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not read the image.");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background in JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}
