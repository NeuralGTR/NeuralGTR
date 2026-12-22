/**
 * File previews in NeuralGTR Code's Files tab (docs/product/code.md#file-previews): which files are shown as what, how
 * much of one is read, and what the main process answers `code:preview-file` with (desktop/src/code/file-preview.ts).
 * Every file is untrusted: it is only ever read as data, and nothing in it runs or loads anything.
 */

export type PreviewKind = "pdf" | "word" | "excel" | "powerpoint" | "image" | "markdown" | "text";

const KINDS: Record<string, PreviewKind> = {
  pdf: "pdf",
  docx: "word",
  docm: "word",
  xlsx: "excel",
  xlsm: "excel",
  pptx: "powerpoint",
  pptm: "powerpoint",
  md: "markdown",
  markdown: "markdown",
};

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  // Only ever drawn by an <img>, where an SVG can't run scripts or load anything.
  svg: "image/svg+xml",
};

const extension = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";

/** The type of a picture the preview draws, by its name's ending; undefined for any other file. */
export function imageType(path: string): string | undefined {
  const ext = extension(path);
  return Object.hasOwn(IMAGE_TYPES, ext) ? IMAGE_TYPES[ext] : undefined;
}

/** What a file is shown as. Anything not known is text until its bytes say otherwise (`looksBinary`). */
export function previewKind(path: string): PreviewKind {
  const ext = extension(path);
  if (Object.hasOwn(KINDS, ext)) return KINDS[ext];
  return imageType(path) ? "image" : "text";
}

const MB = 1024 * 1024;
/** The biggest file shown, by kind. Text and Markdown show their beginning instead of being refused. */
export const PREVIEW_BYTES: Record<PreviewKind, number> = {
  pdf: 50 * MB,
  word: 25 * MB,
  excel: 25 * MB,
  powerpoint: 50 * MB,
  image: 25 * MB,
  markdown: 1 * MB,
  text: 1 * MB,
};
export const cutsLongFiles = (kind: PreviewKind) => kind === "text" || kind === "markdown";

/** Bytes that aren't text: a NUL in the first 8 KB, unless a byte order mark says UTF-16. */
export function looksBinary(bytes: Uint8Array): boolean {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return false;
  return bytes.subarray(0, 8192).includes(0);
}

/** A text file's text, by its byte order mark, else UTF-8. */
export function previewText(bytes: Uint8Array): string {
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(label).decode(bytes);
}

/** The main process's answer. `changed` is the file's time, sent back as `since` so an unchanged file isn't sent twice. */
export type PreviewAnswer =
  | { state: "file"; kind: PreviewKind; size: number; changed: number; data: Uint8Array; cut: boolean }
  | { state: "unchanged" }
  /** Not something that can be shown: `large` (over its kind's size) or `binary`. */
  | { state: "none"; why: "large" | "binary"; size: number; limit: number };

/**
 * The project file a Markdown file's picture names, as a path the main process can check; null for a picture on the
 * web (never loaded) or one written into the page.
 */
export function pictureInProject(markdownPath: string, src: string): string | null {
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || /^[/\\]{2}/.test(src)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(src.replace(/[?#].*$/, ""));
  } catch {
    return null;
  }
  if (!imageType(rel)) return null;
  if (rel.startsWith("/")) return rel.slice(1);
  const folder = markdownPath.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
  return folder ? `${folder}/${rel}` : rel;
}
