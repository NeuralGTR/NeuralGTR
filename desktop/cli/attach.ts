/**
 * Files in a message (docs/product/desktop.md#ngtr): `--file <path>`, `@path` mentions with an optional line range
 * (`@src/a.ts#20-45`, `@src/a.ts#L37-42`, `@src/a.ts#L12`), and pasted images. Each becomes an attachment the agent
 * loop sends with the message (lib/chat/attachment-content.ts): text for files, a data URL for images.
 */

import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Attachment } from "@/types/chat";

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CHARS = 100_000;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export const isImagePath = (p: string) => Object.hasOwn(IMAGE_TYPES, path.extname(p).slice(1).toLowerCase());

/** One `@path` in a message: where it is, the path as typed, and the lines asked for (1-based, inclusive). */
export interface Mention {
  start: number;
  end: number;
  path: string;
  from?: number;
  to?: number;
}

// `@` at the start or after a space; a path of non-space characters; then `#20-45`, `#L20-L45` or `#L20`.
const MENTION = /(^|\s)@((?:\\ |[^\s#"'`])+)(?:#L?(\d+)(?:-L?(\d+))?)?/g;

/** The `@path` mentions in a message, in order. An e-mail address (`a@b.c`) isn't one: it has no space before the @. */
export function findMentions(text: string): Mention[] {
  const out: Mention[] = [];
  for (const m of text.matchAll(MENTION)) {
    const start = m.index + m[1].length;
    const from = m[3] ? Number(m[3]) : undefined;
    const to = m[4] ? Number(m[4]) : from;
    out.push({ start, end: m.index + m[0].length, path: m[2].replace(/\\ /g, " "), ...(from ? { from, to: Math.max(from, to ?? from) } : {}) });
  }
  return out;
}

/** The name an attachment shows: the path, and its lines when only some were sent. */
export const mentionName = (rel: string, from?: number, to?: number) => (from ? `${rel}#${from === to ? `L${from}` : `${from}-${to}`}` : rel);

const id = () => Math.random().toString(36).slice(2, 12);

/**
 * A file as an attachment: an image as a data URL, anything else as text (lines `from`..`to` only when given, with a
 * note of which). A binary file, one too big, or a PDF (ngtr has no PDF reader) is refused with a reason.
 */
export async function fileAttachment(file: string, name: string, lines?: { from: number; to: number }): Promise<Attachment> {
  const info = await stat(file).catch(() => null);
  if (!info) throw new Error(`${name}: no such file.`);
  if (info.isDirectory()) throw new Error(`${name} is a folder; mention files in it instead.`);
  const ext = path.extname(file).slice(1).toLowerCase();
  if (isImagePath(file)) {
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`${name} is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
    const data = await readFile(file);
    return { id: id(), name, size: info.size, kind: "image", text: "", truncated: false, dataUrl: `data:${IMAGE_TYPES[ext]};base64,${data.toString("base64")}` };
  }
  if (ext === "pdf") throw new Error(`${name}: ngtr doesn't read PDFs; attach it in the app, or convert it to text.`);
  if (info.size > MAX_TEXT_BYTES && !lines) throw new Error(`${name} is over 2 MB; mention the lines you need (@${name}#1-200).`);
  const buf = await readFile(file);
  if (buf.subarray(0, 8000).includes(0)) throw new Error(`${name} looks binary; only text files and images can be attached.`);
  let text = buf.toString("utf8");
  if (lines) {
    const all = text.split("\n");
    if (lines.from > all.length) throw new Error(`${name} has ${all.length} lines; there is no line ${lines.from}.`);
    const to = Math.min(lines.to, all.length);
    text = `(Lines ${lines.from}-${to} of ${all.length}.)\n${all.slice(lines.from - 1, to).join("\n")}`;
  }
  const truncated = text.length > MAX_CHARS;
  return { id: id(), name, size: Buffer.byteLength(text), kind: "text", text: truncated ? text.slice(0, MAX_CHARS) : text, truncated };
}

/** A typed path: `~/x` is the home folder, a relative one is from the project. */
export const resolvePath = (root: string, p: string) => (p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : path.resolve(root, p));

/** Shown in place of a path inside the project: relative to it; else as typed. */
const display = (root: string, abs: string, typed: string) => {
  const rel = path.relative(root, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : typed;
};

/**
 * The attachments for a message's `@path` mentions, and the errors for the ones that couldn't be read (the message is
 * still sent; the mention stays in its text). Each file is attached once, the last range asked for winning.
 */
export async function mentionAttachments(text: string, root: string): Promise<{ attachments: Attachment[]; errors: string[] }> {
  const attachments: Attachment[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const m of findMentions(text)) {
    const abs = resolvePath(root, m.path);
    // Something that only looks like a mention (@here, @someone) and isn't a file is left alone.
    if (!(await stat(abs).catch(() => null))) continue;
    const key = `${abs}#${m.from ?? ""}-${m.to ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const rel = display(root, abs, m.path);
      attachments.push(await fileAttachment(abs, mentionName(rel, m.from, m.to), m.from ? { from: m.from, to: m.to ?? m.from } : undefined));
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { attachments, errors };
}

// ---------- completion ----------

const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", "out", "target", ".venv", "__pycache__", ".cache"]);

/**
 * The project's files for `@` completion, relative and with `/`: `git ls-files` (tracked and untracked, minus what is
 * ignored) where it is a repository, else a walk that skips the usual build folders. At most `max` files.
 */
export async function projectFiles(root: string, max = 20_000): Promise<string[]> {
  const fromGit = await new Promise<string[] | null>((resolve) =>
    execFile("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root, timeout: 5000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout.split("\n").filter(Boolean).slice(0, max))),
  );
  if (fromGit) return fromGit;
  const out: string[] = [];
  const walk = async (dir: string, rel: string) => {
    if (out.length >= max) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith(".")) await walk(path.join(dir, e.name), `${rel}${e.name}/`);
      } else if (e.isFile()) out.push(`${rel}${e.name}`);
    }
  };
  await walk(root, "");
  return out;
}

/** The `@word` the cursor is in, if any: where it starts and what is typed after the @. */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const m = /(^|\s)@([^\s#]*)$/.exec(before);
  return m ? { start: m.index + m[1].length, query: m[2] } : null;
}

/**
 * Files matching what is typed after @, best first: the file name starting with it, then the name containing it, then
 * the path containing it, then its letters in order (fuzzy). Shorter paths first within each group.
 */
export function matchFiles(files: readonly string[], query: string, max = 50): string[] {
  const q = query.toLowerCase();
  if (!q) return [...files].sort((a, b) => a.length - b.length).slice(0, max);
  const scored: [number, string][] = [];
  const fuzzy = new RegExp(q.split("").map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*"));
  for (const f of files) {
    const lower = f.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    const score = base.startsWith(q) ? 0 : base.includes(q) ? 1 : lower.includes(q) ? 2 : fuzzy.test(lower) ? 3 : -1;
    if (score >= 0) scored.push([score, f]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length).slice(0, max).map(([, f]) => f);
}

// ---------- pasted images ----------

/**
 * A path pasted into the box (what dragging a file onto most terminals types), when it is one image file: quotes and
 * backslash-escaped spaces taken off. Null for anything else.
 */
export function pastedImagePath(pasted: string): string | null {
  let t = pasted.trim();
  if (/^file:\/\//.test(t)) t = decodeURIComponent(t.replace(/^file:\/\//, ""));
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) t = t.slice(1, -1);
  t = t.replace(/\\ /g, " ");
  if (!t || /\n/.test(t) || !isImagePath(t)) return null;
  return t;
}

/**
 * The clipboard's image, saved as a PNG in the temp folder, or null when it holds none or the system has no tool
 * for it: osascript on macOS, wl-paste or xclip on Linux, PowerShell on Windows.
 */
export async function clipboardImage(): Promise<string | null> {
  const out = path.join(os.tmpdir(), `ngtr-paste-${process.pid}-${Date.now()}.png`);
  const run = (cmd: string, args: string[]) => new Promise<boolean>((resolve) => execFile(cmd, args, { timeout: 5000, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 }, (err) => resolve(!err)));
  const shell = (script: string) => new Promise<boolean>((resolve) => execFile("/bin/sh", ["-c", script], { timeout: 5000 }, (err) => resolve(!err)));
  const q = JSON.stringify(out);
  let ok: boolean;
  if (process.platform === "darwin")
    ok = await run("osascript", ["-e", "set png to (the clipboard as «class PNGf»)", "-e", `set f to open for access POSIX file ${q} with write permission`, "-e", "write png to f", "-e", "close access f"]);
  else if (process.platform === "win32")
    ok = await run("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms; $i=[System.Windows.Forms.Clipboard]::GetImage(); if ($i) { $i.Save('${out.replace(/'/g, "''")}') } else { exit 1 }`]);
  else ok = (await shell(`wl-paste --type image/png > ${q} 2>/dev/null && [ -s ${q} ]`)) || (await shell(`xclip -selection clipboard -t image/png -o > ${q} 2>/dev/null && [ -s ${q} ]`));
  if (!ok) return null;
  return (await stat(out).catch(() => null))?.size ? out : null;
}

/** The completed `@word`: the file's path (spaces escaped) and a space after it, the cursor after that. */
export function completeMention(text: string, cursor: number, start: number, file: string): { text: string; cursor: number } {
  const put = `@${file.replace(/ /g, "\\ ")} `;
  const rest = text.slice(cursor).replace(/^\S*/, "");
  return { text: text.slice(0, start) + put + rest.replace(/^ /, ""), cursor: start + put.length };
}

// ---------- ! shell mode ----------

/**
 * A command run with `!` (docs/product/desktop.md#ngtr): its output, as the attachment that goes with the next message,
 * so it stays in the session and the agent sees what you saw.
 */
export function shellAttachment(command: string, output: string, exitCode?: number): Attachment {
  const text = `$ ${command}\n${output.trimEnd()}${exitCode ? `\n(exit code ${exitCode})` : ""}`;
  const truncated = text.length > MAX_CHARS;
  return { id: id(), name: `$ ${command.length > 60 ? `${command.slice(0, 59)}…` : command}`, size: Buffer.byteLength(text), kind: "text", text: truncated ? text.slice(0, MAX_CHARS) : text, truncated };
}

/** Pasted text as it goes into the box: line breaks kept (as \n), tabs as spaces, other control characters dropped. */
// eslint-disable-next-line no-control-regex -- removing terminal control characters
export const cleanPaste = (t: string) => t.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "");
