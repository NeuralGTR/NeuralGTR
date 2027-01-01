/**
 * Local models in the desktop app (docs/product/local-models.md): the page's calls, the native dialogs, the MLX engine
 * and the local API's settings in the keychain, around local-core.ts, which has the list, the downloads and the gateway
 * (and which `ngtr models serve` runs too, docs/product/local-models.md#running-on-a-server).
 *
 * The page sends repository ids, quantization names and model ids, never paths or file addresses it made up; the rules
 * are in local-rules.ts. Weights are never bundled with the app.
 */

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, dialog, ipcMain, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from "./app-host/system.js";
import { keychainAvailable, readSealed, writeSealed } from "./keychain.js";

import { localConnectionId } from "@/lib/models/local-label";
import { decodeDeviceConnections, encodeDeviceConnections } from "@/lib/models/providers";

import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";
import { isAppUrl } from "./policy.js";
import { createLocalCore, findLlamaServer } from "./local-core.js";
import { SHARED_EXT } from "./local-custom.js";
import { enginesIn } from "./local-engines.js";
import { currentCatalog, watchCatalog } from "./local-catalog.js";
import { setWorking } from "./keep-awake.js";
import { installMlx, mlxAvailable, mlxOutdated, mlxPython, removeMlx } from "./local-mlx.js";
import { LocalApi } from "./local-api.js";
import { changeFrom, settingsFrom, type ApiSettings } from "./local-api-rules.js";
import { hfOrigin, type Fit } from "./local-rules.js";
import { ImportFailure, findQuantize, findUv, readSource, runImport } from "./local-convert.js";
import { IDLE as IMPORT_IDLE, busy as importBusy, transition as importTransition, view as importView, type ImportEvent, type ImportState, type Source } from "./local-convert-machine.js";
import { DEFAULT_QUANT, quantOk, repoFromLink, type ImportQuant, type SourceFile } from "./local-convert-rules.js";

const locale = appLocale;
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
  // From source this file runs as dist/app-host.js, so build/ is beside dist/.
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
  catalog: currentCatalog,
  working: (on) => setWorking("local-models", on),
});
const runner = core.runner;

// ---- Importing Safetensors weights (local-convert.ts; docs/product/local-models.md#importing-safetensors-weights) ----

/** One import at a time, its lifecycle in local-convert-machine.ts; the window gets every change as `local-models:import`. */
let importing: ImportState = IMPORT_IDLE;
let importAttempt = 0;
let importAbort: AbortController | null = null;
let importFiles: SourceFile[] = [];
const HF = hfOrigin(process.env.HF_ENDPOINT) ?? "https://huggingface.co";
const hfToken = () => process.env.HF_TOKEN?.trim() || undefined;
const importStatus = () => importView(importing, !!findUv());

function importDispatch(e: ImportEvent): void {
  const next = importTransition(importing, e);
  if (next === importing) return;
  importing = next;
  send("local-models:import", importStatus());
}

const importFailed = (attempt: number, e: unknown) =>
  importDispatch(e instanceof ImportFailure ? { type: "failed", attempt, error: e.error, detail: e.message === e.error ? "" : e.message } : { type: "failed", attempt, error: "convert", detail: e instanceof Error ? e.message : String(e) });

/** Reads the source's files and size for the window to show before anything is downloaded or made. */
async function checkImport(source: Source, quant: ImportQuant): Promise<void> {
  const attempt = ++importAttempt;
  importDispatch({ type: "check", attempt, source, quant });
  const now = importing as ImportState;
  if (now.status !== "checking" || now.attempt !== attempt) throw new Error(t("importBusy"));
  importAbort?.abort();
  const ctl = new AbortController();
  importAbort = ctl;
  try {
    const read = await readSource(source, { origin: HF, token: hfToken(), signal: ctl.signal });
    importFiles = read.files;
    importDispatch({ type: "checked", attempt, params: read.params, download: read.download, hw: await core.hardware() });
  } catch (e) {
    if (!ctl.signal.aborted) importFailed(attempt, e);
  }
}

/** Runs the checked import in the background; the finished model joins the list like a download. */
function startImport(): void {
  if (importing.status !== "checked") throw new Error(t("importNotChecked"));
  const { attempt, source, quant } = importing;
  importDispatch({ type: "start", attempt });
  // Refused (too little disk): the window already shows why.
  if ((importing as ImportState).status !== "working") return;
  const ctl = new AbortController();
  importAbort = ctl;
  void runImport({ attempt, source, quant, files: importFiles, work: path.join(app.getPath("userData"), "convert"), outDir: core.modelsDir(), uv: findUv(), quantize: findQuantize(llamaServer()), origin: HF, token: hfToken(), signal: ctl.signal, emit: importDispatch })
    .then((done) => {
      core.addFile(done.file, { repo: source.remote ? source.source : undefined, quant });
      importDispatch({ type: "done", attempt, ...done });
    })
    .catch((e) => {
      if (!ctl.signal.aborted) importFailed(attempt, e);
    })
    .finally(() => {
      if (importAbort === ctl) importAbort = null;
    });
}

function cancelImport(): void {
  importAbort?.abort();
  importAbort = null;
  importDispatch({ type: "cancel" });
}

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
  importAbort?.abort();
  void api.close();
  core.close();
}

/**
 * Answers the page's calls, opens the gateway the local models' connections point at, and keeps the recommended models
 * current from what `feed` serves (local-catalog.ts); `showWindow` brings the window forward when the user clicks a notification about them.
 */
export async function installLocalModels(showWindow: () => void, feed: string | null): Promise<void> {
  watchCatalog({
    feed,
    changed: broadcast,
    better: async () => (await core.status()).better,
    open: () => {
      showWindow();
      send("command", "local-models");
    },
  });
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

  handle("local-models:search", async (_e, a) => core.search(typeof a.query === "string" ? a.query.trim() : "", a.engine === "mlx" && mlxAvailable() ? "mlx" : "llama", a.job === "embed" || a.job === "speak" || a.job === "listen" ? a.job : "chat"));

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

  handle("local-models:clear-cache", async () => {
    await core.clearCache();
    return status();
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
    await core.setSettings({ idleMinutes: a.idleMinutes, loadWhen: a.loadWhen, loadIn: a.loadIn, context: a.context, speakWith: a.speakWith, speakVoice: a.speakVoice, listenWith: a.listenWith, cacheGb: a.cacheGb });
    return status();
  });

  // Where downloads go: picked in the native dialog here, never a path the page sends.
  handle("local-models:choose-folder", async (e) => {
    if (importBusy(importing)) throw new Error(t("importBusy"));
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: t("folderTitle"), buttonLabel: t("folderButton"), defaultPath: core.modelsDir(), properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const folder = picked.filePaths[0];
    if (!picked.canceled && folder) await core.setFolder(folder);
    return status();
  });

  handle("local-models:default-folder", async () => {
    if (importBusy(importing)) throw new Error(t("importBusy"));
    await core.setFolder(null);
    return status();
  });

  handle("local-models:show-folder", async () => {
    await mkdir(core.modelsDir(), { recursive: true });
    const error = await shell.openPath(core.modelsDir());
    if (error) throw new Error(error);
    return true;
  });

  handle("local-models:set-fast", async (_e, a) => {
    await core.setFast(a.id, a.on !== false);
    return status();
  });

  handle("local-models:set-images", async (_e, a) => {
    await core.setImages(a.id, a.on !== false);
    return status();
  });

  handle("local-models:get-images", async (_e, a) => {
    await core.getImages(a.id);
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

  // NeuralGTR's own use of speech and decision models; each loads its model first (local-use.ts checks what the page sent).
  handle("local-models:voices", async (_e, a) => core.voices(a.id));
  handle("local-models:speak", async (_e, a) => core.speakText(a));
  handle("local-models:transcribe", async (_e, a) => core.transcribeAudio(a));
  handle("local-models:decide", async (_e, a) => core.decideOn(a));

  handle("local-models:stop", async (_e, a) => {
    await runner.stop(String(a.id));
    return status();
  });

  handle("local-models:remove", async (_e, a) => {
    await core.remove(a.id);
    return status();
  });

  // Your own models (docs/product/local-models.md#your-own-models). Files are picked and written in native dialogs here; the page
  // names an adapter by the token it got for it.
  handle("local-models:custom-save", async (_e, a) => {
    const id = await core.saveCustom({ id: a.id, name: a.name, base: a.base, system: a.system, options: a.options, scale: a.scale, adapter: a.adapter });
    return { id, status: await status() };
  });

  const pickFile = async (e: IpcMainInvokeEvent, title: string, filter: { name: string; extensions: string[] }): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts: OpenDialogOptions = { title, properties: ["openFile"], filters: [filter] };
    const got = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return got.canceled ? null : (got.filePaths[0] ?? null);
  };

  handle("local-models:custom-adapter", async (e) => {
    const file = await pickFile(e, t("adapterTitle"), { name: t("addFilter"), extensions: ["gguf"] });
    return file && core.holdAdapter(file);
  });

  handle("local-models:custom-open", async (e) => {
    const file = await pickFile(e, t("sharedTitle"), { name: t("sharedFilter"), extensions: [SHARED_EXT] });
    return file && core.openShared(file);
  });

  handle("local-models:custom-share", async (e, a) => {
    const { name, data } = await core.shareCustom(a.id);
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { defaultPath: `${name.replace(/[/\\:*?"<>|]+/g, "-")}.${SHARED_EXT}`, filters: [{ name: t("sharedFilter"), extensions: [SHARED_EXT] }] };
    const got = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (got.canceled || !got.filePath) return false;
    await writeFile(got.filePath, data);
    return true;
  });

  // Importing Safetensors weights: the page names a repository (or a link to one) and never a path; a folder is picked
  // in the native dialog here.
  handle("local-models:import-status", async () => importStatus());

  handle("local-models:import-check", async (e, a) => {
    if (importBusy(importing)) throw new Error(t("importBusy"));
    const quant = quantOk(a.quant) ? (String(a.quant).toUpperCase() as ImportQuant) : DEFAULT_QUANT;
    let source: Source;
    if (a.folder === true) {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = { title: t("importTitle"), buttonLabel: t("importButton"), properties: ["openDirectory"] as "openDirectory"[] };
      const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      const folder = picked.filePaths[0];
      if (picked.canceled || !folder) return importStatus();
      source = { source: folder, remote: false };
    } else {
      const repo = typeof a.repo === "string" ? repoFromLink(a.repo, HF) : null;
      if (!repo) throw new Error(t("importNotARepo"));
      source = { source: repo, remote: true };
    }
    await checkImport(source, quant);
    return importStatus();
  });

  handle("local-models:import-quant", async (_e, a) => {
    if (!quantOk(a.quant)) throw new Error("Invalid size.");
    importDispatch({ type: "quant", quant: String(a.quant).toUpperCase() as ImportQuant });
    return importStatus();
  });

  handle("local-models:import-start", async () => {
    startImport();
    return importStatus();
  });

  handle("local-models:import-cancel", async () => {
    cancelImport();
    return importStatus();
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
  // Not while this file loads: the host has no data folder yet then.
  core.sweepCache();
  // On from the first start, with a key of its own; whatever was saved since holds, also a file that can't be read now.
  if (!existsSync(apiFile()) && keychainAvailable()) await saveApiSettings({ ...settingsFrom(null), on: true, key: newApiKey() }).catch(() => undefined);
  await api.apply(await apiSettings());
}
