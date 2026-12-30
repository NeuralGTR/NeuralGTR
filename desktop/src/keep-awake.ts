/**
 * Keeps the computer from sleeping while NeuralGTR works, as Settings → General says (keep-awake-rules.ts,
 * docs/product/desktop.md#keeping-the-computer-awake). Each part that works says so by name (Code's turns, the local
 * models); the blocker follows whether any of them is working and the setting, in `<userData>/keep-awake.json`.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain, powerSaveBlocker } from "./app-host/system.js";

import { AWAKE_MODES, awakeModeFrom, blockerFor, type AwakeMode } from "./keep-awake-rules.js";
import { isAppUrl } from "./policy.js";

const file = () => path.join(app.getPath("userData"), "keep-awake.json");
const busy = new Set<string>();
let mode: AwakeMode | null = null;
let held: { id: number; type: string } | null = null;

function currentMode(): AwakeMode {
  if (mode) return mode;
  try {
    mode = awakeModeFrom(JSON.parse(readFileSync(file(), "utf8")));
  } catch {
    mode = awakeModeFrom(null);
  }
  return mode;
}

function apply(): void {
  const want = blockerFor(currentMode(), busy.size > 0);
  if (want === (held?.type ?? null)) return;
  if (held) powerSaveBlocker.stop(held.id);
  held = want ? { id: powerSaveBlocker.start(want), type: want } : null;
}

/** A part of the app started or stopped working. */
export function setWorking(reason: string, on: boolean): void {
  if (on === busy.has(reason)) return;
  if (on) busy.add(reason);
  else busy.delete(reason);
  apply();
}

/** The setting's calls from Settings; only the app's own window may make them. Answers as the page's bridge expects. */
export function installKeepAwake(): void {
  ipcMain.handle("keep-awake:get", (e) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    return { ok: true, value: { mode: currentMode() } };
  });
  ipcMain.handle("keep-awake:set", (e, a: unknown) => {
    if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
    const next = a && typeof a === "object" ? (a as { mode?: unknown }).mode : undefined;
    if (!AWAKE_MODES.includes(next as AwakeMode)) return { ok: false, error: "Invalid setting." };
    try {
      writeFileSync(file(), JSON.stringify({ mode: next }));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    mode = next as AwakeMode;
    apply();
    return { ok: true, value: { mode } };
  });
}
