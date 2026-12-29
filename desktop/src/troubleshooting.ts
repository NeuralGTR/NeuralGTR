/**
 * Help → Troubleshooting (docs/operations/troubleshooting.md): the log folder, a bug report that is private by default,
 * and a CPU profile or heap snapshot of the agent host. Nothing here sends anything anywhere; each item writes a file
 * the person picks and can read before sharing.
 */

import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { BrowserWindow, app, dialog, shell, type MenuItemConstructorOptions, type MessageBoxOptions } from "electron";

import type { Diagnose } from "@/lib/agent/node/diagnostics";

import { tailLog } from "./log-file.js";
import { updatesEnabled } from "./updates.js";
import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";

const t = translator("desktop.troubleshooting", appLocale);

export const mainLogFile = () => path.join(app.getPath("logs"), "main.log");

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
    message: t("bugReport"),
    detail: t("bugReportDetail"),
    checkboxLabel: t("includeTitles"),
    checkboxChecked: false,
    buttons: [t("saveEllipsis"), t("cancel")],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "report", app: "NeuralGTR Desktop", facts: facts(), log: tailLog(mainLogFile()), titles: choice.checkboxChecked }, 20_000);
  if (!r.ok) return failed(t("bugReportFailed"), r.error);
  await saveTo(`neuralgtr-bug-report-${stamp()}.md`, { name: "Markdown", extensions: ["md"] }, String(r.value));
}

async function cpuProfile(): Promise<void> {
  const choice = await box({
    type: "info",
    message: t("profile"),
    detail: t("profileDetail", { seconds: PROFILE_MS / 1000 }),
    buttons: [t("start"), t("cancel")],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "cpu-profile", ms: PROFILE_MS }, PROFILE_MS + 20_000);
  if (!r.ok) return failed(t("profileFailed"), r.error);
  await saveTo(`agent-host-${stamp()}.cpuprofile`, { name: t("cpuProfile"), extensions: ["cpuprofile"] }, String(r.value));
}

async function heapSnapshot(): Promise<void> {
  const choice = await box({
    type: "warning",
    message: t("heap"),
    detail: t("heapDetail"),
    buttons: [t("save"), t("cancel")],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const r = await askHost({ what: "heap-snapshot", dir: app.getPath("logs") }, 120_000);
  if (!r.ok) return failed(t("heapFailed"), r.error);
  shell.showItemInFolder(String(r.value));
}

const ITEMS = {
  logs: async () => void (await shell.openPath(app.getPath("logs"))),
  report: bugReport,
  profile: cpuProfile,
  heap: heapSnapshot,
};

/** Does what an item says, asking and telling in dialogs. False when there is no such item. */
export function troubleshoot(item: unknown): boolean {
  if (typeof item !== "string" || !Object.hasOwn(ITEMS, item)) return false;
  void ITEMS[item as keyof typeof ITEMS]().catch((e: unknown) => failed(t("failed"), e instanceof Error ? e.message : String(e)));
  return true;
}

export function troubleshootingItems(): MenuItemConstructorOptions[] {
  const run = (item: keyof typeof ITEMS) => () => void troubleshoot(item);
  return [
    { label: t("showLogs"), click: run("logs") },
    { label: t("saveBugReport"), click: run("report") },
    { type: "separator" },
    { label: t("profileMenu"), click: run("profile") },
    { label: t("heapMenu"), click: run("heap") },
  ];
}
