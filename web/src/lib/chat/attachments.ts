import { createId } from "@/lib/chat/conversation-store";
import { getFullText, putFullText } from "@/lib/chat/file-store";
import { focusPassages, pickExcerpts, rankPassages } from "@/lib/search/rank";
import type { Attachment, ChatMessage } from "@/types/chat";

/**
 * Largest file we read; the most characters a message keeps of one file (saved chats live in
 * localStorage); and the most we read and search through, kept in this browser (lib/chat/file-store.ts).
 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CHARS_PER_FILE = 100_000;
export const MAX_FULL_CHARS = 20_000_000;

const TEXT_EXTENSIONS = new Set(
  (
    "txt md markdown csv tsv json jsonl yaml yml toml ini cfg conf xml html htm css scss log env " +
    "py js mjs cjs ts tsx jsx java kt swift go rs c h cc cpp hpp cs rb php sh bash zsh sql r lua dart scala tex"
  ).split(" "),
);

const extension = (name: string) => name.toLowerCase().split(".").pop() ?? "";

function isText(file: File): boolean {
  return file.type.startsWith("text/") || /json|xml|yaml|javascript|typescript/.test(file.type) || TEXT_EXTENSIONS.has(extension(file.name));
}

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  let chars = 0;
  for (let i = 1; i <= doc.numPages && chars < MAX_FULL_CHARS; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("");
    pages.push(text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim());
    chars += text.length;
  }
  await task.destroy();
  return pages.join("\n\n");
}

/** Longest side of an image sent to the model; larger photos are scaled down (smaller requests and storage). */
export const MAX_IMAGE_SIDE = 1024;

async function imageDataUrl(file: File): Promise<string> {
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

/**
 * Videos (docs/product/web.md#video): the largest clip, the longest, and the most video one request carries.
 * A server reads one frame a second (VIDEO_FPS in deploy/modal/gtr_gpu.py), about 300 to 500 tokens each on
 * our video models, so two minutes fit their contexts. The cap per request keeps the body under the proxy's
 * limit (`proxyClientMaxBodySize` in next.config.ts) with room for the rest of the chat.
 */
export const MAX_VIDEO_BYTES = 16 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 120;
export const MAX_VIDEO_BYTES_PER_REQUEST = 16 * 1024 * 1024;

/** A video's length in seconds, read by the browser (rejects a file it can't play). */
function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      fn();
    };
    video.onloadedmetadata = () => done(() => resolve(video.duration));
    video.onerror = () => done(() => reject(new Error(`${file.name}: this browser can't open that video. Try an MP4 or WebM file.`)));
    video.src = url;
  });
}

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
    reader.readAsDataURL(file);
  });
}

/** Folders we never read in a folder upload (dependencies, build output, version control). */
const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.next|dist|build|__pycache__|\.venv|venv|target)(\/|$)/;
export const MAX_FOLDER_FILES = 200;

/** Largest zip archive we open (its files still follow MAX_FILE_BYTES each and MAX_FOLDER_FILES in all). */
export const MAX_ZIP_BYTES = 200 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export const isZip = (file: File) => extension(file.name) === "zip" || /^application\/(x-)?zip(-compressed)?$/.test(file.type);

/** Whether a path inside a zip is worth reading: text, code, PDFs (and images when the model sees). */
export function zipEntryWanted(path: string, opts: { images?: boolean } = {}): boolean {
  if (path.endsWith("/") || path.startsWith("__MACOSX/") || SKIP_DIRS.test(path)) return false;
  const name = path.split("/").pop() ?? "";
  if (!name || name.startsWith(".")) return false;
  const ext = extension(name);
  return ext === "pdf" || TEXT_EXTENSIONS.has(ext) || (!!opts.images && ext in IMAGE_TYPES);
}

/**
 * The files inside a zip archive, each with `webkitRelativePath` set to `archive.zip/path`, so the
 * model sees where it came from. Skips the same folders as a folder upload, files over
 * MAX_FILE_BYTES and anything that isn't text, code, PDF (or an image when `images`).
 */
export async function zipFiles(file: File, opts: { images?: boolean } = {}): Promise<File[]> {
  if (file.size > MAX_ZIP_BYTES) throw new Error(`${file.name} is larger than ${MAX_ZIP_BYTES / 1024 / 1024} MB.`);
  const { unzip } = await import("fflate");
  const data = new Uint8Array(await file.arrayBuffer());
  let kept = 0;
  const entries = await new Promise<Record<string, Uint8Array>>((ok, fail) =>
    unzip(
      data,
      {
        filter: (f) => {
          if (kept >= MAX_FOLDER_FILES || f.originalSize > MAX_FILE_BYTES || !zipEntryWanted(f.name, opts)) return false;
          kept++;
          return true;
        },
      },
      (err, out) => (err ? fail(new Error(`${file.name} could not be opened as a zip archive.`)) : ok(out)),
    ),
  );
  return Object.entries(entries).map(([path, bytes]) => {
    const name = path.split("/").pop()!;
    const ext = extension(name);
    const type = ext === "pdf" ? "application/pdf" : (IMAGE_TYPES[ext] ?? "");
    const inner = new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
    Object.defineProperty(inner, "webkitRelativePath", { value: `${file.name}/${path}` });
    return inner;
  });
}

/** Files read at once when many are attached together. */
const READ_CONCURRENCY = 4;

/**
 * Reads many files (zip archives are opened and their files read) into attachments, a few at a time.
 * Each attachment is handed to `onRead` as soon as it is ready; the problems come back as one
 * user-facing message per file (unsupported type, too big, unreadable).
 */
export async function readAttachments(
  files: Iterable<File>,
  opts: { images?: boolean; video?: boolean; onRead: (a: Attachment) => void; onStart?: (n: number) => void; onDone?: () => void },
): Promise<string[]> {
  const errors: string[] = [];
  const queue: File[] = [];
  for (const f of files) {
    if (!isZip(f)) {
      queue.push(f);
      continue;
    }
    try {
      const inner = await zipFiles(f, opts);
      if (!inner.length) errors.push(`${f.name}: no text, code or PDF files inside.`);
      queue.push(...inner);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  opts.onStart?.(queue.length);
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const file = queue[next++];
      try {
        opts.onRead(await readAttachment(file, opts));
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      } finally {
        opts.onDone?.();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, queue.length) }, worker));
  return errors;
}

/** One line for several read errors: the first in full, then how many more. */
export const errorSummary = (errors: string[]) =>
  errors.length <= 1 ? (errors[0] ?? null) : `${errors[0]} (and ${errors.length - 1} more file${errors.length > 2 ? "s" : ""} skipped)`;

/**
 * Files inside dropped folders (and dropped files), each with `webkitRelativePath` set to its path
 * so `folderFiles` can skip dependency and build folders as it does for a picked folder.
 */
export async function droppedFiles(entries: FileSystemEntry[]): Promise<File[]> {
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (out.length >= MAX_FOLDER_FILES * 4) return;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      Object.defineProperty(file, "webkitRelativePath", { value: path + entry.name });
      out.push(file);
      return;
    }
    if (SKIP_DIRS.test(`${path}${entry.name}/`)) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns the folder in batches; read until an empty batch.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walk(child, `${path}${entry.name}/`);
    }
  };
  for (const e of entries) await walk(e, "");
  return out;
}

/** The files of a picked folder worth reading: text, code, PDFs and zip archives outside dependency folders. */
export function folderFiles(files: File[]): File[] {
  return files
    .filter((f) => !SKIP_DIRS.test(f.webkitRelativePath) && !f.name.startsWith("."))
    .filter((f) => f.type === "application/pdf" || extension(f.name) === "pdf" || isText(f) || isZip(f))
    .slice(0, MAX_FOLDER_FILES);
}

/**
 * Reads a dropped/picked file into an attachment. Throws a user-facing Error for
 * unsupported files. Images need a model that can see (`images: true`), videos one that watches them
 * (`video: true`; `video` left out where videos aren't taken at all, such as Code).
 */
export async function readAttachment(file: File, opts: { images?: boolean; video?: boolean } = {}): Promise<Attachment> {
  if (file.type.startsWith("video/")) return readVideo(file, opts.video);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const isPdf = file.type === "application/pdf" || extension(file.name) === "pdf";
  const path = file.webkitRelativePath || undefined;
  if (file.type.startsWith("image/")) {
    if (!opts.images)
      throw new Error(`${file.name}: this model can't read images. Pick a model marked Images in the model picker.`);
    return { id: createId(), name: file.name, size: file.size, kind: "image", text: "", truncated: false, dataUrl: await imageDataUrl(file) };
  }
  if (!isPdf && !isText(file)) throw new Error(`${file.name}: unsupported file type. Attach images, text, code, PDF or zip files.`);

  const raw = (isPdf ? await pdfText(file) : await file.text()).slice(0, MAX_FULL_CHARS);
  if (!raw.trim()) throw new Error(`${file.name} has no readable text${isPdf ? " (scanned PDFs are not supported yet)" : ""}.`);
  const truncated = raw.length > MAX_CHARS_PER_FILE;
  const id = createId();
  // The message keeps the opening; the whole text stays in this browser for document search.
  if (truncated) await putFullText(id, raw);
  return {
    id,
    name: file.name,
    size: file.size,
    kind: isPdf ? "pdf" : "text",
    text: truncated ? raw.slice(0, MAX_CHARS_PER_FILE) : raw,
    truncated,
    ...(truncated ? { full: true } : {}),
    ...(path ? { path } : {}),
  };
}

async function readVideo(file: File, allowed: boolean | undefined): Promise<Attachment> {
  if (allowed === undefined) throw new Error(`${file.name}: videos can be attached in chats only.`);
  if (!allowed) throw new Error(`${file.name}: this model can't watch videos. Pick a model marked Video in the model picker.`);
  if (file.size > MAX_VIDEO_BYTES) throw new Error(`${file.name} is larger than ${MAX_VIDEO_BYTES / 1024 / 1024} MB, the most a video can be.`);
  const duration = await videoDuration(file);
  if (duration > MAX_VIDEO_SECONDS) throw new Error(`${file.name} is ${Math.round(duration)} seconds long. Videos can be up to ${MAX_VIDEO_SECONDS / 60} minutes.`);
  const id = createId();
  // The clip stays in this browser; the saved chat keeps only its name, size and length.
  await putFullText(id, await dataUrl(file));
  return { id, name: file.name, size: file.size, kind: "video", text: "", truncated: false, duration: Math.round(duration) };
}

/**
 * The history with each video put back from this browser (as `dataUrl`), newest first until
 * MAX_VIDEO_BYTES_PER_REQUEST: an older clip past that, or one this browser doesn't have (attached on another
 * device), goes without its picture and the model is told so. Only for sending: the result is never saved.
 */
export async function withVideos(history: ChatMessage[]): Promise<ChatMessage[]> {
  let room = MAX_VIDEO_BYTES_PER_REQUEST;
  const out = [...history];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (!m.attachments?.some((a) => a.kind === "video")) continue;
    const attachments = await Promise.all(
      m.attachments.map(async (a) => {
        if (a.kind !== "video" || a.size > room) return a;
        const url = await getFullText(a.id);
        if (!url) return a;
        room -= a.size;
        return { ...a, dataUrl: url };
      }),
    );
    out[i] = { ...m, attachments };
  }
  return out;
}

/**
 * The history with each cut-off document's whole text put back, where this browser has it
 * (lib/chat/file-store.ts). Only for searching the documents: the result is never saved.
 */
export async function withFullTexts(history: ChatMessage[]): Promise<ChatMessage[]> {
  return Promise.all(
    history.map(async (m) => {
      if (!m.attachments?.some((a) => a.full)) return m;
      const attachments = await Promise.all(
        m.attachments.map(async (a) => {
          const text = a.full ? await getFullText(a.id) : null;
          return text ? { ...a, text, truncated: false } : a;
        }),
      );
      return { ...m, attachments };
    }),
  );
}

/** What the model reads for code the app ran for it (the code tool). */
export function codeRunText(run: NonNullable<ChatMessage["codeRun"]>): string {
  // A tool result is just the output; the model knows it called the tool.
  if (run.toolCallId) return run.output || "(no output)";
  return `${run.ok ? "Output" : "Error"} of the Python code you wrote (run in the user's browser):\n\`\`\`\n${run.output || "(no output)"}\n\`\`\`\nUse this to answer the question. Do not run the same code again.`;
}

/** What the model reads for a message: attached documents first, then the user's text. Images are separate parts. */
export function messageText(m: Pick<ChatMessage, "content" | "attachments" | "codeRun">): string {
  if (m.codeRun) return codeRunText(m.codeRun);
  const docs = m.attachments?.filter(isDocument) ?? [];
  if (!docs.length) return m.content;
  const files = docs.map((a) => {
    const name = (a.path ?? a.name).replace(/"/g, "'");
    return `<attachment name="${name}">\n${a.text}${a.truncated ? "\n[truncated]" : ""}\n</attachment>`;
  });
  return [...files, m.content].filter(Boolean).join("\n\n");
}

/** Attachments the model reads as text (documents), as opposed to pictures and videos. */
const isDocument = (a: Attachment) => a.kind !== "image" && a.kind !== "video";

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } } | { type: "video_url"; video_url: { url: string } };

/** What the model reads in place of a video it can't have: this model doesn't watch videos, or the clip isn't sent. */
function videoNote(a: Attachment, watches: boolean): string {
  const name = a.name.replace(/"/g, "'");
  const why = !watches
    ? "the model answering now can't watch videos"
    : a.dataUrl
      ? ""
      : "this video isn't sent this time (it is on another device, or the chat's newer videos fill the space)";
  return `<video name="${name}"${a.duration ? ` seconds="${a.duration}"` : ""}>(${why}; say so if the question needs it)</video>`;
}

/**
 * The OpenAI message content: a string, or text plus image and video parts when they are attached. For a model
 * that can't see (`vision: false`), images go as their descriptions (lib/chat/image-describe.ts) instead; a video
 * goes as a part only to a model that watches videos (`video: true`) and when `withVideos` put it back.
 */
export function messageContent(
  m: Pick<ChatMessage, "content" | "attachments" | "codeRun">,
  opts: { vision?: boolean; video?: boolean } = {},
): string | ContentPart[] {
  const text = messageText(m);
  const videos = m.attachments?.filter((a) => a.kind === "video") ?? [];
  const sent = opts.video ? videos.filter((a) => a.dataUrl) : [];
  const notes = videos.filter((a) => !sent.includes(a)).map((a) => videoNote(a, !!opts.video));
  const withNotes = [...notes, text].filter(Boolean).join("\n\n");
  const images = m.attachments?.filter((a) => a.kind === "image" && a.dataUrl) ?? [];
  if (!images.length && !sent.length) return withNotes;
  const videoParts = sent.map((a) => ({ type: "video_url" as const, video_url: { url: a.dataUrl! } }));
  if (!images.length) return [...videoParts, { type: "text" as const, text: withNotes }];
  if (opts.vision === false) {
    const described = images.map((a) => {
      const name = a.name.replace(/"/g, "'");
      return a.description
        ? `<image name="${name}" described_by="${a.describedBy ?? "a vision model"}">\n${a.description}\n</image>`
        : `<image name="${name}">(this model can't see images, and no description was made)</image>`;
    });
    return [...described, "The user attached the images above. You see a description of each, written by another model, not the picture itself.", withNotes].filter(Boolean).join("\n\n");
  }
  return [...images.map((a) => ({ type: "image_url" as const, image_url: { url: a.dataUrl! } })), ...videoParts, { type: "text" as const, text: withNotes }];
}

/** The documents (non-image attachments) of a chat, in order. */
export const documentsOf = (history: ChatMessage[]) => history.flatMap((m) => m.attachments?.filter(isDocument) ?? []);

/** The history with each document's text replaced by its excerpt (`excerpts[i]` for `documentsOf(history)[i]`). */
export function withExcerpts(history: ChatMessage[], excerpts: string[]): ChatMessage[] {
  const byId = new Map(documentsOf(history).map((a, i) => [a.id, excerpts[i]]));
  return history.map((m) =>
    m.attachments?.length
      ? {
          ...m,
          attachments: m.attachments.map((a) =>
            byId.has(a.id) ? { ...a, text: excerptText(byId.get(a.id) ?? ""), truncated: true } : a,
          ),
        }
      : m,
  );
}

/**
 * Chat with documents: when attached documents are too big for the model's context,
 * keeps only the passages that answer `question` (BM25, the same ranking as web
 * search), at most `budget` characters across all documents in the chat.
 * `lib/chat/retrieval.ts` adds embeddings on top of this when an embedding server runs.
 */
export function fitDocuments(history: ChatMessage[], question: string, budget: number): ChatMessage[] {
  const docs = documentsOf(history);
  if (docs.reduce((n, a) => n + a.text.length, 0) <= budget) return history;
  const passages = focusPassages(rankPassages(docs.map((a) => a.text), question));
  return withExcerpts(history, pickExcerpts(docs.length, passages, excerptBudget(budget)));
}

/**
 * Most characters of excerpts sent from documents too big to send whole. Far less than the
 * context: a model finds an answer in a few dozen focused passages, and loses it (and starts
 * making things up) in hundreds of thousands of tokens of loosely matching text.
 */
export const MAX_EXCERPT_CHARS = 60_000;
export const excerptBudget = (budget: number) => Math.min(budget, MAX_EXCERPT_CHARS);

/** A cut document as the model reads it: what it is looking at, then the excerpts in file order. */
export function excerptText(excerpts: string): string {
  if (!excerpts.trim())
    return "[This file is too long to read whole, and no part of it matches the question. Say so; don't guess what it contains.]";
  return (
    "[This file is too long to read whole. Below are the parts that best match the question, in file order, separated by …. " +
    "Answer from them, quote names and dates as written, and say so if they don't contain the answer.]\n" +
    excerpts
  );
}

/**
 * The files in a paste: `files`, or the file items when a browser lists them only there
 * (some browsers do for files copied in the Finder or Explorer).
 */
export function pastedFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files.length) return Array.from(data.files);
  return Array.from(data.items ?? [])
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f);
}

/** Whether a paste lands in something that takes text itself (a field, an editor), so the page leaves it alone. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']") !== null;
}

/** Rough token estimate (~4 characters per token for English text). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/**
 * Characters per token assumed when cutting documents to fit. Lower than prose's ~4: logs,
 * code, tables and chat exports (a name and timestamp on every short line) pack more tokens
 * per character. Denser text still can overflow; then `contextOverflow` and `shrinkFor` retry.
 */
export const DOC_CHARS_PER_TOKEN = 3;

/** Characters of documents a request keeps: about 60% of the context left after the reply, times `scale`. */
export const documentBudget = (context: number, replyTokens: number, scale = 1) =>
  Math.max(4000, Math.floor((context - replyTokens) * DOC_CHARS_PER_TOKEN * 0.6 * scale));

export interface ContextOverflow {
  requested: number;
  limit: number;
}

/**
 * The token counts in a server's "request too big for the context" error, or null when it
 * is another error. Knows llama-server, OpenAI / vLLM and Anthropic wording.
 */
export function contextOverflow(error: unknown): ContextOverflow | null {
  const text = error instanceof Error ? error.message : String(error);
  const num = (s: string) => Number(s.replace(/,/g, ""));
  // llama-server: "request (318623 tokens) exceeds the available context size (262144 tokens)"
  let m = text.match(/request \(([\d,]+) tokens\) exceeds the available context size \(([\d,]+) tokens\)/i);
  if (m) return { requested: num(m[1]), limit: num(m[2]) };
  // OpenAI / vLLM: "maximum context length is 128000 tokens. However, your messages resulted in 150000 tokens"
  m = text.match(/maximum context length is ([\d,]+) tokens[\s\S]*?(?:resulted in|requested) ([\d,]+) tokens/i);
  if (m) return { requested: num(m[2]), limit: num(m[1]) };
  // Anthropic: "prompt is too long: 250000 tokens > 200000 maximum"
  m = text.match(/prompt is too long: ([\d,]+) tokens > ([\d,]+) maximum/i);
  if (m) return { requested: num(m[1]), limit: num(m[2]) };
  return null;
}

/** How much to scale the document budget after an overflow: the overshoot, with a 15% margin. */
export const shrinkFor = ({ requested, limit }: ContextOverflow) => Math.min(0.85, (limit / Math.max(requested, 1)) * 0.85);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
