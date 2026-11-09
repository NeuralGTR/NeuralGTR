import { createId } from "@/lib/conversation-store";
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

/** Reads a dropped/picked file into text. Throws a user-facing Error for unsupported files. */
export async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const isPdf = file.type === "application/pdf" || extension(file.name) === "pdf";
  if (file.type.startsWith("image/")) throw new Error(`${file.name}: images need a vision model; GTR models read text only for now.`);
  if (!isPdf && !isText(file)) throw new Error(`${file.name}: unsupported file type. Attach text, code, or PDF files.`);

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
  };
}

/** What the model sees for a message: attached files first, then the user's text. */
export function messageText(m: Pick<ChatMessage, "content" | "attachments">): string {
  if (!m.attachments?.length) return m.content;
  const files = m.attachments.map(
    (a) => `<attachment name="${a.name.replace(/"/g, "'")}">\n${a.text}${a.truncated ? "\n[truncated]" : ""}\n</attachment>`,
  );
  return [...files, m.content].filter(Boolean).join("\n\n");
}

/** Rough token estimate (~4 characters per token for English text). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
