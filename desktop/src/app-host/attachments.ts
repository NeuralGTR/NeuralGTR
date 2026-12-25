/**
 * Files attached to a message in the native app (docs/product/desktop-core.md#attachments): read here by the web app's
 * own rules (web/src/lib/chat/attachments.ts), with pictures and scanned pages drawn by the app (native.ts).
 */

import { openAsBlob } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { withPdf } from "@/lib/agent/node/pdf";
import type { ModelInfo } from "@/lib/chat/api-client";
import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";
import { errorSummary, folderFiles, MAX_FOLDER_FILES, MAX_FULL_CHARS, MAX_SCANNED_PAGES, readAttachments, SCANNED_PAGE_SIDE, SKIP_DIRS, type FileReading } from "@/lib/chat/attachments";
import { imageDescriber } from "@/lib/chat/image-describe";
import { MAX_MENTIONED, namePictures } from "@/lib/chat/image-mentions";
import { pdfPages } from "@/lib/documents/pdf-text";
import { modelTitle } from "@/lib/models/model-strengths";
import type { Attachment } from "@/types/chat";

import { translator } from "@/lib/i18n/core";

import { ask } from "./native.js";
import { videoLength } from "./video-length.js";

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

/** No `keep`: only the chats' thread can look a whole text up again (chats.ts); without it a long document says that it was cut. */
export const reading: FileReading = {
  async video(file) {
    const seconds = await videoLength(file).catch(() => null);
    if (seconds === null) throw new Error(translator("desktop")("host.videoLength", { name: file.name }));
    return { seconds, url: async () => `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}` };
  },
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

/** The files of a folder, up to `most`, each with its path from the folder on, as a browser gives a picked folder's. */
export async function filesIn(folder: string, most: number): Promise<File[]> {
  const out: File[] = [];
  const walk = async (at: string, shown: string): Promise<void> => {
    if (SKIP_DIRS.test(`${shown}/`)) return;
    const entries = await readdir(at, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= most) return;
      const next = path.join(at, e.name);
      // A link is not followed: it could lead out of the folder, or round in it.
      if (e.isDirectory()) await walk(next, `${shown}/${e.name}`);
      else if (e.isFile()) {
        const file = await fileAt(next).catch(() => null);
        if (file) out.push(Object.defineProperty(file, "webkitRelativePath", { value: `${shown}/${e.name}` }));
      }
    }
  };
  await walk(folder, path.basename(folder));
  return out;
}

export interface ReadFiles {
  attachments: Attachment[];
  /** The pictures to name in the message, as the composer writes them where the cursor is. */
  mention: string[];
  /** One line for what couldn't be attached. */
  error: string | null;
}

/**
 * `files`: full paths, or a picture that was copied, with its bytes. `taken`: the names pictures already have.
 * `folders`: a folder is read too (chats), its text, code and PDF files, as the composer reads one dropped on it.
 * `videos`: whether the model watches them; left out where they aren't taken. They need `keep`, which holds what a message can't.
 */
export async function readFiles(a: Record<string, unknown>, keep?: FileReading["keep"]): Promise<ReadFiles> {
  const errors: string[] = [];
  let picked: File[] = [];
  let folder = false;
  for (const f of Array.isArray(a.files) ? (a.files as unknown[]) : []) {
    if (f instanceof Uint8Array) {
      // The name a browser gives one.
      picked.push(new File([new Uint8Array(f)], "image.png", { type: "image/png" }));
    } else if (typeof f === "string" && path.isAbsolute(f)) {
      try {
        if (a.folders === true && (await stat(f)).isDirectory()) {
          folder = true;
          picked.push(...(await filesIn(f, MAX_FOLDER_FILES * 4)));
        } else picked.push(await fileAt(f));
      } catch {
        errors.push(`${path.basename(f)} could not be read.`);
      }
    }
  }
  if (folder) {
    picked = folderFiles(picked);
    if (!picked.length) return { attachments: [], mention: [], error: translator("composer")("attach.emptyFolder") };
  }
  const files = namePictures(picked, Array.isArray(a.taken) ? a.taken.filter((n): n is string => typeof n === "string") : []);
  const attachments: Attachment[] = [];
  errors.push(...(await readAttachments(files, {
      images: a.images === true,
      ...(typeof a.videos === "boolean" ? { video: a.videos } : {}),
      reading: keep ? { ...reading, keep } : reading,
      onRead: (x) => attachments.push(x),
    })));
  const read = new Set(attachments.filter((x) => x.kind === "image").map((x) => x.name));
  const mention = files.filter((f) => read.has(f.name)).map((f) => f.name);
  return { attachments, mention: mention.length > MAX_MENTIONED ? [] : mention, error: folder && picked.length === MAX_FOLDER_FILES ? translator("composer")("attach.folderCapped", { count: MAX_FOLDER_FILES }) : errorSummary(errors) };
}

/** The models, each with its name and the one of ours that describes pictures for it, when it can't see them itself. */
export const withDescribers = (models: ModelInfo[]) => models.map((m) => ({ ...m, title: modelTitle(m), describer: imageDescriber(models, m.id) }));
