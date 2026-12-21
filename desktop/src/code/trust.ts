/**
 * Approvals of files that come with a project and make the app run commands: its hooks (.neuralgtr/hooks.json)
 * and MCP servers (.neuralgtr/mcp.json, .mcp.json); and of every plugin, yours or a project's (plugins.ts), keyed by
 * where it lives and its folder; and of an automation's command (automation-command.ts), per automation; and of a project's custom command that runs commands (its !`…` blocks), per command. The user approves the exact file in a native dialog, here in the main process;
 * the approval is stored as the file's hash per project, so any change is asked about again. "Don't run" holds
 * for that file until the app quits. docs/product/code.md#hooks, #mcp-servers
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { BrowserWindow, app, dialog, type IpcMainInvokeEvent } from "electron";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";

const say = translator("desktop.dialogs", appLocale);

export type TrustKind = "hooks" | "mcp" | "plugin" | "command" | "references" | "automation";

const file = () => path.join(app.getPath("userData"), "code-hooks-trust.json");
// Hooks were stored under the bare project id before MCP servers needed approval too.
const key = (kind: TrustKind, projectId: string) => (kind === "hooks" ? projectId : `${kind}:${projectId}`);

function read(): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(file(), "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const isTrusted = (kind: TrustKind, projectId: string, hash: string) => read()[key(kind, projectId)] === hash;

export function forget(kind: TrustKind, projectId: string): void {
  const t = read();
  delete t[key(kind, projectId)];
  writeFileSync(file(), JSON.stringify(t, null, 2));
}

const declined = new Set<string>();
const asking = new Map<string, Promise<boolean>>();

/** Asks once per file (one dialog at a time, even when several tools ask at once); true when the user allowed it. */
export async function approveFile(
  e: IpcMainInvokeEvent | null,
  kind: TrustKind,
  projectId: string,
  hash: string,
  text: { message: string; detail: string; allow: string },
  /** The user just asked for this themself (saving an automation), so an earlier "Don't run" doesn't answer it. */
  again = false,
): Promise<boolean> {
  if (isTrusted(kind, projectId, hash)) return true;
  const k = `${kind}:${projectId}:${hash}`;
  if (declined.has(k) && !again) return false;
  let q = asking.get(k);
  if (!q) {
    q = (async () => {
      const win = e ? BrowserWindow.fromWebContents(e.sender) : null;
      const opts = { type: "warning" as const, message: text.message, detail: text.detail.slice(0, 4000), buttons: [text.allow, say("dontRun")], defaultId: 1, cancelId: 1, noLink: true };
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
      if (r.response === 0) writeFileSync(file(), JSON.stringify({ ...read(), [key(kind, projectId)]: hash }, null, 2));
      else declined.add(k);
      return r.response === 0;
    })().finally(() => asking.delete(k));
    asking.set(k, q);
  }
  return q;
}
