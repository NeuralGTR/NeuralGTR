/**
 * Files in a message (docs/product/code.md#ngtr): `--file <path>`, `@path` mentions (parsed by lib/agent/mentions.ts,
 * shared with the desktop app's composer), and pasted images. Each becomes an attachment the agent
 * loop sends with the message (lib/chat/attachment-content.ts): text for files, a data URL for images, scaled down
 * like the app's.
 */

import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { findMentions, mentionName } from "@/lib/agent/mentions";
import type { Attachment } from "@/types/chat";

import { imageDataUrl, imageType, isPdf, MAX_IMAGE_BYTES, MAX_PDF_BYTES, readPdf } from "../src/code/media-files.js";

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_CHARS = 100_000;

const id = () => Math.random().toString(36).slice(2, 12);

/**
 * A file as an attachment: an image as a data URL, anything else as text (lines `from`..`to` only when given, with a
 * note of which), a PDF's text included. A binary file, one too big, or a PDF with no text is refused with a reason.
 */
export async function fileAttachment(file: string, name: string, lines?: { from: number; to: number }): Promise<Attachment> {
  const info = await stat(file).catch(() => null);
  if (!info) throw new Error(`${name}: no such file.`);
  if (info.isDirectory()) throw new Error(`${name} is a folder; mention files in it instead.`);
  const mime = imageType(file);
  if (mime) {
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`${name} is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
    const dataUrl = await imageDataUrl(await readFile(file), mime, name);
    return { id: id(), name, size: info.size, kind: "image", text: "", truncated: false, dataUrl };
  }
  const pdf = isPdf(file);
  if (pdf && info.size > MAX_PDF_BYTES) throw new Error(`${name} is over ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
  if (!pdf && info.size > MAX_TEXT_BYTES && !lines) throw new Error(`${name} is over 2 MB; mention the lines you need (@${name}#1-200).`);
  const buf = await readFile(file);
  if (!pdf && buf.subarray(0, 8000).includes(0)) throw new Error(`${name} looks binary; only text files and images can be attached.`);
  let text = pdf ? await readPdf(buf, name) : buf.toString("utf8");
  if (lines) {
    const all = text.split("\n");
    if (lines.from > all.length) throw new Error(`${name} has ${all.length} lines; there is no line ${lines.from}.`);
    const to = Math.min(lines.to, all.length);
    text = `(Lines ${lines.from}-${to} of ${all.length}.)\n${all.slice(lines.from - 1, to).join("\n")}`;
  }
  const truncated = text.length > MAX_CHARS;
  return { id: id(), name, size: Buffer.byteLength(text), kind: pdf ? "pdf" : "text", text: truncated ? text.slice(0, MAX_CHARS) : text, truncated };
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
 * still sent; the mention stays in its text). A name in `attached` (a pasted picture) already goes with it. Each file is attached once, the last range asked for winning.
 */
export async function mentionAttachments(text: string, root: string, attached: readonly string[] = []): Promise<{ attachments: Attachment[]; errors: string[] }> {
  const attachments: Attachment[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const m of findMentions(text)) {
    if (attached.includes(m.path)) continue;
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
  if (!t || /\n/.test(t) || !imageType(t)) return null;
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

// ---------- ! shell mode ----------

/**
 * A command run with `!` (docs/product/code.md#ngtr): its output, as the attachment that goes with the next message,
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
