/**
 * The file a preview in NeuralGTR Code's Files tab shows (docs/product/code.md#file-previews). The page names a project
 * by its id and a file by its path; here the path is resolved inside the project (symlinks included), only an ordinary
 * file is read, never more of it than its kind's limit, and only its bytes go to the page. Window only: the agent host
 * and paired devices have no way to this call.
 */

import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";

import { ipcMain } from "../app-host/system.js";

import { PREVIEW_BYTES, cutsLongFiles, looksBinary, previewKind, type PreviewAnswer } from "@/lib/documents/preview";

import { isAppUrl } from "../policy.js";
import { ToolError, isInside } from "./rules.js";
import { locate, type Project } from "./tools.js";

export async function readPreview(project: Project, file: string, since: unknown): Promise<PreviewAnswer> {
  const { root, abs } = locate(project, file);
  const real = await realpath(abs).catch(() => null);
  if (!real) throw new ToolError(`${file} doesn't exist.`);
  if (!isInside(await realpath(root), real)) throw new ToolError(`${file} points outside the project folder.`);
  // The checked path itself is opened, never a link put there since, and a pipe or device can't hold the call up.
  const handle = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const s = await handle.stat();
    if (!s.isFile()) throw new ToolError(`${file} isn't a file.`);
    if (since === s.mtimeMs) return { state: "unchanged" };
    const kind = previewKind(file);
    const limit = PREVIEW_BYTES[kind];
    if (s.size > limit && !cutsLongFiles(kind)) return { state: "none", why: "large", size: s.size, limit };
    const buffer = Buffer.alloc(Math.min(s.size, limit));
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    const data = new Uint8Array(buffer.buffer, buffer.byteOffset, read);
    if (cutsLongFiles(kind) && looksBinary(data)) return { state: "none", why: "binary", size: s.size, limit };
    return { state: "file", kind, size: s.size, changed: s.mtimeMs, data, cut: s.size > read };
  } finally {
    await handle.close();
  }
}

/** `project`: the open project with that id, or a ToolError (host.ts). */
export function installFilePreview(project: (id: unknown) => Project): void {
  ipcMain.handle("code:preview-file", async (e, a: unknown) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    const arg = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
    try {
      return { ok: true, value: await readPreview(project(arg.project), String(arg.path ?? ""), arg.since) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}
