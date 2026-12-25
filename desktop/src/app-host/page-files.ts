/**
 * The project's files that a page of the user's own may have in the browser engine (docs/product/desktop-core.md#the-browser-engine).
 * All of the project is one site to the browser, so a page of a project from a stranger could read what is beside it and send it
 * away. It gets what pages are made of, and nothing hidden but beside itself: no settings, keys or data, unless the user opened that.
 * `place` in app/crates/ngtr-app/src/web_pages.rs has the same rules for the system's web view, until the engine takes its place.
 */

import { constants, type ReadStream } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";

/** On macOS, a link anywhere on the way stops it, not only at its end. Node has no name for it. */
const NO_LINKS = process.platform === "darwin" ? 0x2000_0000 : (constants.O_NOFOLLOW ?? 0);

const LARGE = 200 * 1024 * 1024;

/** What pages are made of. */
const KINDS: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  pdf: "application/pdf",
};
/** Only for the file that the user opened. */
const ITSELF: Record<string, string> = { json: "application/json", map: "application/json", xml: "text/xml", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8" };

const inside = (folder: string, file: string) => file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/** Where a file is that a page opened with `first` may have, and its kind. Both are paths in the project, with `/`. */
export async function pageFile(folder: string, first: string, wanted: string): Promise<{ file: string; kind: string; size: number } | null> {
  const root = await realpath(folder).catch(() => null);
  if (root === null) return null;
  // Links in it that lead out of the project give nothing.
  const real = async (name: string) => {
    const parts = name.split("/");
    if (parts.some((p) => !p || p === "." || p === ".." || p.includes("\0") || (path.sep === "\\" && /[\\:]/.test(p)))) return null;
    const there = await realpath(path.join(root, ...parts)).catch(() => null);
    return there !== null && inside(root, there) ? there : null;
  };
  const [file, opened] = [await real(wanted), await real(first)];
  if (file === null) return null;
  const itself = file === opened;
  const beside = opened !== null && inside(path.dirname(opened), file) ? path.dirname(opened) : root;
  if (!itself && path.relative(beside, file).split(path.sep).some((p) => p.startsWith("."))) return null;
  const ending = path.extname(file).slice(1).toLowerCase();
  if (!ending) return null;
  const of = (kinds: Record<string, string>) => (Object.hasOwn(kinds, ending) ? kinds[ending] : undefined);
  const kind = of(KINDS) ?? (itself ? (of(ITSELF) ?? "application/octet-stream") : undefined);
  const about = kind === undefined ? null : await stat(file).catch(() => null);
  return kind !== undefined && about?.isFile() && about.size <= LARGE ? { file, kind, size: about.size } : null;
}

/** The same, ready to send. */
export async function readPageFile(folder: string, first: string, wanted: string): Promise<{ kind: string; size: number; bytes: ReadStream } | null> {
  const found = await pageFile(folder, first, wanted);
  if (!found) return null;
  // It was judged as what it is, so a link that has come in its place since, or in that of a folder it is in, isn't followed.
  const at = await open(found.file, constants.O_RDONLY | NO_LINKS).catch(() => null);
  if (!at) return null;
  // Elsewhere what was opened is looked at once more. Linux says where that is; Windows says it of the path only.
  const there = process.platform === "darwin" ? found.file : await realpath(process.platform === "linux" ? `/proc/self/fd/${at.fd}` : found.file).catch(() => null);
  if (there !== found.file) {
    await at.close();
    return null;
  }
  return { kind: found.kind, size: found.size, bytes: at.createReadStream({ end: Math.max(0, found.size - 1) }) };
}
