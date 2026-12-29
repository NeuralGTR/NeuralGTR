/**
 * Approvals of files that come with a project and make the app run commands: its hooks (.neuralgtr/hooks.json)
 * and MCP servers (.neuralgtr/mcp.json, .mcp.json); and of every plugin, yours or a project's (plugins.ts), keyed by
 * where it lives and its folder; and of an automation's command (automation-command.ts), per automation; and of a skill an MCP server offers (mcp-skills.ts), per project, server and skill, by the digests of its files; and of a project's custom command that runs commands (its !`…` blocks), per command. The user approves the exact file in a native dialog, here in the main process;
 * the approval is stored as the file's hash per project, so any change is asked about again. "Don't run" holds
 * for that file until the app quits. docs/product/code.md#hooks, #mcp-servers
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { BrowserWindow, app, dialog, type IpcMainInvokeEvent } from "electron";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";

import { CODE_TRUST_FILE } from "./rules.js";

const say = translator("desktop.dialogs", appLocale);

export type TrustKind = "hooks" | "mcp" | "plugin" | "command" | "references" | "automation" | "mcp-skill";

const file = () => path.join(app.getPath("userData"), CODE_TRUST_FILE);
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

/** Whether the user approved another file than this one, or than none (`null`), and hasn't taken it back. */
export const isChanged = (kind: TrustKind, projectId: string, hash: string | null) => ![undefined, hash].includes(read()[key(kind, projectId)]);

/** Records what the user just allowed in a question of its own (installing a plugin), once its files are in place. */
export const trust = (kind: TrustKind, projectId: string, hash: string): void => writeFileSync(file(), JSON.stringify({ ...read(), [key(kind, projectId)]: hash }, null, 2));

export function forget(kind: TrustKind, projectId: string): void {
  const t = read();
  delete t[key(kind, projectId)];
  writeFileSync(file(), JSON.stringify(t, null, 2));
}

/** Everything approved for a project that is removed: another one must never find it under the same id. */
export function forgetProject(projectId: string): void {
  const t = read();
  // `<project>` for hooks, else `<kind>:<project>`, alone or followed by which command, plugin or skill.
  const left = Object.entries(t).filter(([k]) => k !== projectId && k.slice(k.indexOf(":") + 1).split(/[:/]/)[0] !== projectId);
  if (left.length < Object.keys(t).length) writeFileSync(file(), JSON.stringify(Object.fromEntries(left), null, 2));
}

const declined = new Set<string>();
const asking = new Map<string, Promise<boolean>>();

/** Asks once per file (one dialog at a time, even when several tools ask at once); true when the user allowed it. */
export async function approveFile(
  e: IpcMainInvokeEvent | null,
  kind: TrustKind,
  projectId: string,
  hash: string,
  text: {
    message: string;
    detail: string;
    allow: string;
    /** For text too long to show: it can be allowed only after it was opened to read, and `detail` says so. */
    read?: { label: string; open: () => Promise<void>; detail: string };
  },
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
      const ask = (detail: string, yes: string) => {
        const opts = { type: "warning" as const, message: text.message, detail: detail.slice(0, 6000), buttons: [yes, say("dontRun")], defaultId: 1, cancelId: 1, noLink: true };
        return win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
      };
      let r = await ask(text.detail, text.read?.label ?? text.allow);
      if (text.read && r.response === 0) {
        await text.read.open();
        r = await ask(text.read.detail, text.allow);
      }
      if (r.response === 0) writeFileSync(file(), JSON.stringify({ ...read(), [key(kind, projectId)]: hash }, null, 2));
      else declined.add(k);
      return r.response === 0;
    })().finally(() => asking.delete(k));
    asking.set(k, q);
  }
  return q;
}
