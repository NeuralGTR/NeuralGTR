/**
 * Local models in the desktop app (docs/product/local-models.md): the page's calls, the native dialogs, the MLX engine
 * and the local API's settings in the keychain, around local-core.ts, which has the list, the downloads and the gateway
 * (and which `ngtr models serve` runs too, docs/product/local-models.md#running-on-a-server).
 *
 * The page sends repository ids, quantization names and model ids, never paths or file addresses it made up; the rules
 * are in local-rules.ts. Weights are never bundled with the app.
 */

import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { keychainAvailable, readSealed, writeSealed } from "./keychain.js";

import { localConnectionId } from "@/lib/models/local-label";
import { decodeDeviceConnections, encodeDeviceConnections } from "@/lib/models/providers";

import { systemLocale, translator } from "./i18n.js";
import { isAppUrl } from "./policy.js";
import { createLocalCore, findLlamaServer } from "./local-core.js";
import { enginesIn } from "./local-engines.js";
import { installMlx, mlxAvailable, mlxOutdated, mlxPython, removeMlx } from "./local-mlx.js";
import { LocalApi } from "./local-api.js";
import { changeFrom, settingsFrom, type ApiSettings } from "./local-api-rules.js";
import type { Fit } from "./local-rules.js";

const locale = () => systemLocale(app.getPreferredSystemLanguages());
const t = translator("desktop.localModels", locale);

const send = (channel: string, data?: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, data);
};
const broadcast = () => send("local-models:changed");

/**
 * llama-server: the one bundled with the app (resources/llama, docs/product/local-models.md#the-bundled-llama-server; from
 * source, build/llama/<arch> after `npm run llama`), else the user's own (Homebrew, winget, a package).
 */
export function llamaServer(): string | null {
  const exe = process.platform === "win32" ? "llama-server.exe" : "llama-server";
  // From source this file runs as dist/main.js, so build/ is beside dist/.
  return findLlamaServer(app.isPackaged ? path.join(process.resourcesPath, "llama", exe) : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "llama", process.arch, exe));
}

/** The window the question is asked over: the one that started the download, else any. */
let asking: BrowserWindow | null = null;

/**
 * Whether to download a model that is too big for this computer's memory (it would fail to load or stall the computer).
 * Asked in the main process so every way to start a download gets the same question.
 */
async function askTooBig({ name, size, fit }: { name: string; size: number; fit: Fit }): Promise<boolean> {
  const values = { name, device: process.platform === "darwin" ? "mac" : "other", need: Math.ceil(fit.need / 1e9), memory: Math.round(fit.memory / 1024 ** 3), size: Math.ceil(size / 1e9) };
  const opts = {
    type: "warning" as const,
    message: t("tooBig", values),
    detail: t("tooBigDetail", values),
    buttons: [t("downloadAnyway"), t("cancel")],
    defaultId: 1,
    cancelId: 1,
  };
  const { response } = asking ? await dialog.showMessageBox(asking, opts) : await dialog.showMessageBox(opts);
  return response === 0;
}

const core = createLocalCore({
  dataDir: () => app.getPath("userData"),
  locale,
  llamaServer,
  engines: enginesIn(() => path.join(app.getPath("userData"), "engines"), locale),
  mlx: { available: mlxAvailable, python: mlxPython, outdated: mlxOutdated, install: installMlx, remove: removeMlx },
  changed: broadcast,
  progress: (d) => send("local-models:progress", d),
  askTooBig,
});
const runner = core.runner;

// ---- The local API for other apps (local-api.ts) ----

const ta = translator("desktop.localApi", locale);
const apiFile = () => path.join(app.getPath("userData"), "local-api.json");

/** Its settings, the key among them, encrypted with the system keychain; off when there is none to read them with. */
async function apiSettings(): Promise<ApiSettings> {
  try {
    const text = await readSealed(apiFile());
    return settingsFrom(text === null ? null : JSON.parse(text));
  } catch {
    return settingsFrom(null);
  }
}
async function saveApiSettings(s: ApiSettings): Promise<void> {
  if (!keychainAvailable()) throw new Error(ta("noKeychain"));
  await writeSealed(apiFile(), JSON.stringify(s));
}
const newApiKey = () => `ngtr-local-${randomBytes(32).toString("base64url")}`;

const api = new LocalApi({
  gateway: () => runner.gateway,
  models: core.apiModels,
  changed: () => send("local-api:changed"),
  words: {
    notAllowed: (reason) =>
      ({ host: ta("refused.host"), origin: ta("refused.origin"), key: ta("refused.key"), path: ta("refused.path"), method: ta("refused.method") })[reason] ?? ta("refused.key"),
    down: () => ta("down"),
  },
});

/** What Settings shows: the state, the address, the key (the page is the app's own window), the allowed pages. */
async function apiStatus() {
  const s = await apiSettings();
  return { state: api.status, on: s.on, port: s.port, key: s.key, origins: s.origins, url: `http://127.0.0.1:${s.port}/v1`, keychain: keychainAvailable() };
}

/**
 * This device's saved connections with the local models' pointed at this launch's gateway, whose address and key are
 * new each time: an automation can then use a local model before the window has opened.
 */
export function withGateway(providers: string | null): string | null {
  const gateway = runner.gateway;
  if (!providers || !gateway) return providers;
  const list = decodeDeviceConnections(providers);
  const ids = new Set(core.load().map((m) => localConnectionId(m.id)));
  return list.some((c) => ids.has(c.id)) ? encodeDeviceConnections(list.map((c) => (ids.has(c.id) ? { ...c, baseUrl: gateway.url, key: gateway.key } : c))) : providers;
}

export function stopLocalModels(): void {
  void api.close();
  core.close();
}

/** Answers the page's calls, and opens the gateway the local models' connections point at. */
export async function installLocalModels(): Promise<void> {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, a: Record<string, unknown>) => Promise<unknown>) =>
    ipcMain.handle(channel, async (e, arg: unknown) => {
      if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
      try {
        return { ok: true, value: await fn(e, (arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });
  const status = () => core.status();

  handle("local-models:status", async () => status());

  handle("local-models:search", async (_e, a) => core.search(typeof a.query === "string" ? a.query.trim() : "", a.engine === "mlx" && mlxAvailable() ? "mlx" : "llama"));

  handle("local-models:files", async (_e, a) => core.files(a.repo as string, a.engine === "mlx" ? "mlx" : "llama"));

  handle("local-models:add-file", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: t("addTitle"), buttonLabel: t("addButton"), properties: ["openFile"] as "openFile"[], filters: [{ name: t("addFilter"), extensions: ["gguf"] }] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return status();
    core.addFile(file);
    return status();
  });

  handle("local-models:download", async (e, a) => {
    asking = BrowserWindow.fromWebContents(e.sender);
    const id = await core.startDownload(a);
    return { id, status: await status() };
  });

  handle("local-models:cancel-downloads", async () => {
    core.cancelDownload();
    return true;
  });

  handle("local-models:dismiss", async () => {
    core.dismiss();
    return true;
  });

  handle("local-models:use-found", async (_e, a) => {
    const id = core.useFound(a.id);
    return { id, status: await status() };
  });

  handle("local-models:install-mlx", async () => {
    await core.installMlx();
    return status();
  });

  handle("local-models:remove-mlx", async () => {
    await core.removeMlx();
    return status();
  });

  handle("local-models:settings", async (_e, a) => {
    core.setIdleMinutes(a.idleMinutes);
    return status();
  });

  handle("local-models:set-fast", async (_e, a) => {
    await core.setFast(a.id, a.on !== false);
    return status();
  });

  handle("local-models:start", async (_e, a) => {
    await core.start(a.id);
    return status();
  });

  handle("local-models:speed", async (_e, a) => {
    await core.speed(a.id);
    return status();
  });

  handle("local-models:stop", async (_e, a) => {
    await runner.stop(String(a.id));
    return status();
  });

  handle("local-models:remove", async (_e, a) => {
    await core.remove(a.id);
    return status();
  });

  // The optional GPU engines (docs/product/local-models.md#faster-gpu-engines).
  handle("local-models:install-engine", async (_e, a) => {
    await core.installEngine(a.name);
    return status();
  });

  handle("local-models:use-engine", async (_e, a) => {
    await core.useEngine(a.name === null ? null : a.name);
    return status();
  });

  handle("local-models:remove-engine", async (_e, a) => {
    await core.removeEngine(a.name);
    return status();
  });

  handle("local-api:status", async () => apiStatus());

  handle("local-api:set", async (_e, a) => {
    const current = await apiSettings();
    const next = changeFrom(a, current);
    if ("error" in next) throw new Error(next.error === "port" ? ta("badPort") : ta("badOrigin", { value: next.value ?? "" }));
    // The key is made the first time it is turned on, and kept after.
    const s = next.on && !next.key ? { ...next, key: newApiKey() } : next;
    await saveApiSettings(s);
    await api.apply(s);
    return apiStatus();
  });

  handle("local-api:new-key", async () => {
    const s = { ...(await apiSettings()), key: newApiKey() };
    await saveApiSettings(s);
    await api.apply(s);
    return apiStatus();
  });

  void core.hardware();
  await runner.listen();
  await api.apply(await apiSettings());
}
