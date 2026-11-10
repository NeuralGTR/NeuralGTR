import { createId } from "@/lib/conversation-store";
import { selectExcerpts } from "@/lib/search/rank";
import type { Attachment, ChatMessage } from "@/types/chat";

/** Largest file we read, and the most characters we keep from one file. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CHARS_PER_FILE = 100_000;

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
  for (let i = 1; i <= doc.numPages && chars < MAX_CHARS_PER_FILE; i++) {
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

/** Folders we never read in a folder upload (dependencies, build output, version control). */
const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.next|dist|build|__pycache__|\.venv|venv|target)(\/|$)/;
export const MAX_FOLDER_FILES = 200;

/** The files of a picked folder worth reading: text, code and PDFs outside dependency folders. */
export function folderFiles(files: File[]): File[] {
  return files
    .filter((f) => !SKIP_DIRS.test(f.webkitRelativePath) && !f.name.startsWith("."))
    .filter((f) => f.type === "application/pdf" || extension(f.name) === "pdf" || isText(f))
    .slice(0, MAX_FOLDER_FILES);
}

/**
 * Reads a dropped/picked file into an attachment. Throws a user-facing Error for
 * unsupported files. Images need a model that can see (`images: true`).
 */
export async function readAttachment(file: File, opts: { images?: boolean } = {}): Promise<Attachment> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const isPdf = file.type === "application/pdf" || extension(file.name) === "pdf";
  const path = file.webkitRelativePath || undefined;
  if (file.type.startsWith("image/")) {
    if (!opts.images)
      throw new Error(`${file.name}: this model can't see images. Serve it with its vision file (scripts/serve/gguf.sh).`);
    return { id: createId(), name: file.name, size: file.size, kind: "image", text: "", truncated: false, dataUrl: await imageDataUrl(file) };
  }
  if (!isPdf && !isText(file)) throw new Error(`${file.name}: unsupported file type. Attach images, text, code, or PDF files.`);

  const raw = isPdf ? await pdfText(file) : await file.text();
  if (!raw.trim()) throw new Error(`${file.name} has no readable text${isPdf ? " (scanned PDFs are not supported yet)" : ""}.`);
  const truncated = raw.length > MAX_CHARS_PER_FILE;
  return {
    id: createId(),
    name: file.name,
    size: file.size,
    kind: isPdf ? "pdf" : "text",
    text: truncated ? raw.slice(0, MAX_CHARS_PER_FILE) : raw,
    truncated,
    ...(path ? { path } : {}),
  };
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
  const docs = m.attachments?.filter((a) => a.kind !== "image") ?? [];
  if (!docs.length) return m.content;
  const files = docs.map((a) => {
    const name = (a.path ?? a.name).replace(/"/g, "'");
    return `<attachment name="${name}">\n${a.text}${a.truncated ? "\n[truncated]" : ""}\n</attachment>`;
  });
  return [...files, m.content].filter(Boolean).join("\n\n");
}

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/** The OpenAI message content: a string, or text plus image parts when images are attached. */
export function messageContent(m: Pick<ChatMessage, "content" | "attachments" | "codeRun">): string | ContentPart[] {
  const text = messageText(m);
  const images = m.attachments?.filter((a) => a.kind === "image" && a.dataUrl) ?? [];
  if (!images.length) return text;
  return [...images.map((a) => ({ type: "image_url" as const, image_url: { url: a.dataUrl! } })), { type: "text" as const, text }];
}

/** The documents (non-image attachments) of a chat, in order. */
export const documentsOf = (history: ChatMessage[]) => history.flatMap((m) => m.attachments?.filter((a) => a.kind !== "image") ?? []);

/** The history with each document's text replaced by its excerpt (`excerpts[i]` for `documentsOf(history)[i]`). */
export function withExcerpts(history: ChatMessage[], excerpts: string[]): ChatMessage[] {
  const byId = new Map(documentsOf(history).map((a, i) => [a.id, excerpts[i]]));
  return history.map((m) =>
    m.attachments?.length
      ? {
          ...m,
          attachments: m.attachments.map((a) =>
            byId.has(a.id) ? { ...a, text: byId.get(a.id) || "(no part of this file matches the question)", truncated: true } : a,
          ),
        }
      : m,
  );
}

/**
 * Chat with documents: when attached documents are too big for the model's context,
 * keeps only the passages that answer `question` (BM25, the same ranking as web
 * search), at most `budget` characters across all documents in the chat.
 * `lib/retrieval.ts` adds embeddings on top of this when an embedding server runs.
 */
export function fitDocuments(history: ChatMessage[], question: string, budget: number): ChatMessage[] {
  const docs = documentsOf(history);
  if (docs.reduce((n, a) => n + a.text.length, 0) <= budget) return history;
  return withExcerpts(
    history,
    selectExcerpts(
      docs.map((a) => a.text),
      question,
      budget,
    ),
  );
}

/** Rough token estimate (~4 characters per token for English text). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
