/**
 * Help → Troubleshooting (docs/operations/troubleshooting.md): the log folder, a bug report that is private by default,
 * and a CPU profile or heap snapshot of the agent host. Nothing here sends anything anywhere; each item writes a file
 * the person picks and can read before sharing.
 */

import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { BrowserWindow, app, dialog, shell, type MenuItemConstructorOptions, type MessageBoxOptions } from "electron";

import { tailLog } from "./log-file.js";
import { updatesEnabled } from "./updates.js";

export const mainLogFile = () => path.join(app.getPath("logs"), "main.log");

/** web/src/lib/agent/node/diagnostics.ts Diagnose */
type Diagnose =
  | { what: "cpu-profile"; ms: number }
  | { what: "heap-snapshot"; dir: string }
  | { what: "report"; app: string; facts: Record<string, unknown>; log: string; titles: boolean };
type Result = { ok: true; value: unknown } | { ok: false; error: string };

let host: ((d: Diagnose) => Promise<Result>) | null = null;
/** The agent host's `diagnose` (desktop/src/code/agent-host.ts), set once it is installed. */
export const useDiagnostics = (ask: (d: Diagnose) => Promise<Result>) => void (host = ask);

const PROFILE_MS = 10_000;

/** Asks the agent host, giving up after `ms` (a host that hangs is one reason to be here). */
async function askHost(d: Diagnose, ms: number): Promise<Result> {
  if (!host) return { ok: false, error: "The agent host hasn't started yet." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Result>((resolve) => (timer = setTimeout(() => resolve({ ok: false, error: `The agent host didn't answer within ${ms / 1000} seconds.` }), ms)));
  try {
    return await Promise.race([host(d), late]);
  } finally {
    clearTimeout(timer);
  }
}

const box = (o: MessageBoxOptions) => {
  const w = BrowserWindow.getFocusedWindow();
  return w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o);
};
const failed = (what: string, error: string) => void box({ type: "error", message: what, detail: error });

async function saveTo(defaultName: string, filter: { name: string; extensions: string[] }, text: string): Promise<void> {
  const w = BrowserWindow.getFocusedWindow();
  const o = { defaultPath: path.join(app.getPath("downloads"), defaultName), filters: [filter] };
  const { canceled, filePath } = w ? await dialog.showSaveDialog(w, o) : await dialog.showSaveDialog(o);
  if (canceled || !filePath) return;
  writeFileSync(filePath, text, { mode: 0o600 });
  shell.showItemInFolder(filePath);
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

/** The app's versions and switches, nothing secret (the agent host adds its network settings, without passwords). */
const facts = () => ({
  version: app.getVersion(),
  packaged: app.isPackaged,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: `${process.platform} ${process.arch}`,
  os: os.release(),
  updates: updatesEnabled(),
});

async function bugReport(): Promise<void> {
  const choice = await box({
    type: "info",
    message: "Save a bug report",
    detail:
      "It holds the app's version, settings without secrets, what the agent host is doing and recent log lines. No chats, files or keys, and nothing is sent: you get a file to read and share yourself.",
    checkboxLabel: "Include session titles",
    checkboxChecked: false,
    buttons: ["Save…", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "report", app: "NeuralGTR Desktop", facts: facts(), log: tailLog(mainLogFile()), titles: choice.checkboxChecked }, 20_000);
  if (!r.ok) return failed("The bug report couldn't be made.", r.error);
  await saveTo(`neuralgtr-bug-report-${stamp()}.md`, { name: "Markdown", extensions: ["md"] }, String(r.value));
}

async function cpuProfile(): Promise<void> {
  const choice = await box({
    type: "info",
    message: "Profile the agent host",
    detail: `For the next ${PROFILE_MS / 1000} seconds the agent host records where its time goes. Start, then do the slow thing in Code. Open the file in a browser's developer tools (Performance).`,
    buttons: ["Start", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "cpu-profile", ms: PROFILE_MS }, PROFILE_MS + 20_000);
  if (!r.ok) return failed("The profile couldn't be made.", r.error);
  await saveTo(`agent-host-${stamp()}.cpuprofile`, { name: "CPU profile", extensions: ["cpuprofile"] }, String(r.value));
}

async function heapSnapshot(): Promise<void> {
  const choice = await box({
    type: "warning",
    message: "Save the agent host's memory",
    detail: "A heap snapshot holds everything the agent host has in memory, your sessions' text included. Share it only with someone you'd show those sessions to.",
    buttons: ["Save", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "heap-snapshot", dir: app.getPath("logs") }, 120_000);
  if (!r.ok) return failed("The snapshot couldn't be saved.", r.error);
  shell.showItemInFolder(String(r.value));
}

export function troubleshootingItems(): MenuItemConstructorOptions[] {
  const run = (f: () => Promise<void>) => () => void f().catch((e: unknown) => failed("Something went wrong.", e instanceof Error ? e.message : String(e)));
  return [
    { label: "Show Logs", click: () => void shell.openPath(app.getPath("logs")) },
    { label: "Save Bug Report…", click: run(bugReport) },
    { type: "separator" },
    { label: "Profile the Agent Host…", click: run(cpuProfile) },
    { label: "Save Agent Host Memory…", click: run(heapSnapshot) },
  ];
}
