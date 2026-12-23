/**
 * Files attached to a message in the native app (docs/product/desktop-core.md#attachments): read here by the web app's
 * own rules (web/src/lib/chat/attachments.ts), with pictures and scanned pages drawn by the app (native.ts).
 */

import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";

import { withPdf } from "@/lib/agent/node/pdf";
import type { ModelInfo } from "@/lib/chat/api-client";
import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";
import { errorSummary, MAX_FULL_CHARS, MAX_SCANNED_PAGES, readAttachments, SCANNED_PAGE_SIDE, type FileReading } from "@/lib/chat/attachments";
import { imageDescriber } from "@/lib/chat/image-describe";
import { MAX_MENTIONED, namePictures } from "@/lib/chat/image-mentions";
import { pdfPages } from "@/lib/documents/pdf-text";
import { modelTitle } from "@/lib/models/model-strengths";
import type { Attachment } from "@/types/chat";

import { ask } from "./native.js";
import { translator } from "@/lib/i18n/core";

/** What a browser says a file is, by its ending: `readAttachments` goes by it. */
const TYPES: Record<string, string> = {
  ...Object.fromEntries("png gif webp bmp avif heic heif tiff".split(" ").map((e) => [e, `image/${e}`])),
  ...Object.fromEntries("mp4 webm mpeg ogv".split(" ").map((e) => [e, `video/${e}`])),
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  tif: "image/tiff",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  pdf: "application/pdf",
  zip: "application/zip",
};
const typeOf = (name: string) => TYPES[path.extname(name).slice(1).toLowerCase()] ?? "";

const jpegUrl = (jpeg: Uint8Array) => `data:image/jpeg;base64,${Buffer.from(jpeg).toString("base64")}`;

/** No `keep`: nothing here looks a document's whole text up again, so a long one says that it was cut. */
export const reading: FileReading = {
  async picture(file) {
    try {
      return jpegUrl((await ask("picture.fit", { data: Buffer.from(await file.arrayBuffer()), side: MAX_IMAGE_SIDE })).jpeg);
    } catch {
      throw new Error(translator("chat")("attachmentChip.unreadable", { name: file.name }));
    }
  },
  async pdf(file, images) {
    const data = new Uint8Array(await file.arrayBuffer());
    try {
      return await withPdf(data, async (doc) => {
        const text = (await pdfPages(doc, MAX_FULL_CHARS)).join("\n\n");
        const drawn = !text.trim() && images ? (await ask("pdf.draw", { data: Buffer.from(data), pages: MAX_SCANNED_PAGES, side: SCANNED_PAGE_SIDE })).jpegs : [];
        return { text, pages: drawn.map(jpegUrl), numPages: doc.numPages };
      });
    } catch {
      throw new Error(translator("chat")("attachmentChip.unreadable", { name: file.name }));
    }
  },
};

export async function fileAt(at: string): Promise<File> {
  const name = path.basename(at);
  // As a browser gives a folder dropped on a page: a file of no kind, which is refused by its name.
  if ((await stat(at)).isDirectory()) return new File([], name);
  // Read only when it is needed, so a huge file is refused by its size.
  const type = typeOf(name);
  return new File([await openAsBlob(at, { type })], name, { type });
}

export interface ReadFiles {
  attachments: Attachment[];
  /** The pictures to name in the message, as the composer writes them where the cursor is. */
  mention: string[];
  /** One line for what couldn't be attached. */
  error: string | null;
}

/** `files`: full paths, or a picture that was copied, with its bytes. `taken`: the names pictures already have. */
export async function readFiles(a: Record<string, unknown>): Promise<ReadFiles> {
  const errors: string[] = [];
  const picked: File[] = [];
  for (const f of Array.isArray(a.files) ? (a.files as unknown[]) : []) {
    if (f instanceof Uint8Array) {
      // The name a browser gives one.
      picked.push(new File([new Uint8Array(f)], "image.png", { type: "image/png" }));
    } else if (typeof f === "string" && path.isAbsolute(f)) {
      try {
        picked.push(await fileAt(f));
      } catch {
        errors.push(`${path.basename(f)} could not be read.`);
      }
    }
  }
  const files = namePictures(picked, Array.isArray(a.taken) ? a.taken.filter((n): n is string => typeof n === "string") : []);
  const attachments: Attachment[] = [];
  errors.push(...(await readAttachments(files, { images: a.images === true, reading, onRead: (x) => attachments.push(x) })));
  const read = new Set(attachments.filter((x) => x.kind === "image").map((x) => x.name));
  const mention = files.filter((f) => read.has(f.name)).map((f) => f.name);
  return { attachments, mention: mention.length > MAX_MENTIONED ? [] : mention, error: errorSummary(errors) };
}

/** The models, each with its name and the one of ours that describes pictures for it, when it can't see them itself. */
export const withDescribers = (models: ModelInfo[]) => models.map((m) => ({ ...m, title: modelTitle(m), describer: imageDescriber(models, m.id) }));
