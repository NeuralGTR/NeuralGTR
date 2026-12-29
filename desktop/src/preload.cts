/**
 * Preload for the app window (sandboxed, CommonJS). Exposes only what the page needs: that it is in the
 * desktop app, the native menu commands (as `neuralgtr:<command>` window events, web/src/lib/desktop/desktop-app.ts),
 * and a fixed list of calls to the main process for NeuralGTR Code and local models
 * (web/src/lib/desktop/desktop-bridge.ts). No Node or Electron APIs reach the page; the main process checks every
 * call again.
 */
import { CALLS, EVENTS } from "./bridge-calls";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer, webUtils } = require("electron");


contextBridge.exposeInMainWorld(
  "neuralgtrDesktop",
  Object.freeze({
    platform: process.platform,
    /** What this window is: "main" (chats and Code) or "code" (sessions only); said by the main process as it makes it (windows.ts). */
    window: process.argv.includes("--neuralgtr-window=code") ? "code" : "main",
    /** The Language setting as the page loads ("de", ..., or null for Automatic); kept by the main process (app-locale.ts). */
    language: ipcRenderer.sendSync("language:current") ?? null,
    /** Calls the main process; resolves to { ok: true, value } or { ok: false, error }. */
    call: (channel: string, arg?: unknown) => (CALLS.has(channel) ? ipcRenderer.invoke(channel, arg) : Promise.resolve({ ok: false, error: "Unknown call." })),
    /**
     * Folders the user dropped on the Code folders dialog, kept by the main process (docs/product/code.md#projects-with-several-folders).
     * Takes only File objects: Electron gives the path of a real dropped file, so the page can't name a path itself.
     */
    dropFolders: (files: unknown) => {
      const list = Array.isArray(files) ? files : [];
      const paths = list.filter((f) => f instanceof File).map((f) => webUtils.getPathForFile(f)).filter((p: string) => !!p);
      return paths.length ? ipcRenderer.invoke("code:stage-dropped", { paths }) : Promise.resolve({ ok: true, value: [] });
    },
    /** Listens to a main-process event; returns a function that stops listening. */
    on: (channel: string, fn: (data: unknown) => void) => {
      if (!EVENTS.has(channel) || typeof fn !== "function") return () => {};
      const listener = (_e: unknown, data: unknown) => fn(data);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
  }),
);

ipcRenderer.on("command", (_event: unknown, name: unknown) => {
  if (typeof name === "string" && /^[a-z-]{1,32}$/.test(name)) window.dispatchEvent(new Event(`neuralgtr:${name}`));
});
