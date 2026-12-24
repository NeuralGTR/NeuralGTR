/**
 * Exporting a Code session and importing one, for the native app (docs/product/code.md#exporting-and-importing-a-session):
 * the web app's own file and its cleaning (web/src/lib/agent/session-export.ts), through the system's own dialogs.
 */

import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import type { HostView } from "@/lib/agent/protocol";
import { exportSession, importSession } from "@/lib/agent/session-export";
import { fileSlug } from "@/lib/chat/chat-export";
import { translator } from "@/lib/i18n/core";

import { app, dialog } from "./electron.js";
import { inPlace } from "./elsewhere.js";

/** Far above any real session: a wrong file isn't read into memory whole. */
const MOST = 256 * 1024 * 1024;
const filters = [{ name: "JSON", extensions: ["json"] }];

/** `strip`: a copy fit to share, without secrets, file contents and paths. Whether a file was saved. */
export async function saveSession(a: Record<string, unknown>): Promise<boolean> {
  const { sessions } = (await inPlace("agent:snapshot", {})) as HostView;
  const id = String(a.id ?? "");
  if (!Object.hasOwn(sessions, id)) throw new Error("There is no such session.");
  const session = sessions[id];
  const strip = a.strip !== false;
  const projects = (await inPlace("code:projects", {})) as { id: string; root: string }[];
  // The project's folder and its worktree's.
  const roots = projects.filter((p) => p.id === session.projectId || p.id === session.workProjectId).map((p) => p.root);
  const name = `${fileSlug(session.title) || "session"}${strip ? "-shared" : ""}.json`;
  const picked = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath("downloads"), name), filters });
  if (picked.canceled || !picked.filePath) return false;
  await writeFile(picked.filePath, JSON.stringify(exportSession(session, { strip, roots, now: Date.now() }), null, 2), { mode: 0o600 });
  return true;
}

/** The new session's id in this project, null when no file was picked. */
export async function openSessionFile(a: Record<string, unknown>): Promise<string | null> {
  const project = String(a.project ?? "");
  const projects = (await inPlace("code:projects", {})) as { id: string }[];
  if (!projects.some((p) => p.id === project)) throw new Error("There is no such project.");
  const picked = await dialog.showOpenDialog({ filters, properties: ["openFile"] });
  const file = picked.filePaths[0];
  if (picked.canceled || !file) return null;
  const text = await stat(file)
    .then((s) => (s.isFile() && s.size <= MOST ? readFile(file, "utf8") : Promise.reject(new Error("Not a session."))))
    .catch(() => Promise.reject(new Error(translator("code")("codeWorkspace.cantRead", { name: path.basename(file) }))));
  const session = importSession(text, project, Date.now());
  await inPlace("agent:command", { type: "session.create", session });
  return session.id;
}
