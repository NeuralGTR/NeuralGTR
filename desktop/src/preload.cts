/**
 * Preload for the app window (sandboxed, CommonJS). Exposes only what the page needs to know it is
 * in the desktop app, and turns native menu commands into `neuralgtr:<command>` window events
 * (web/src/lib/desktop-app.ts). No Node or Electron APIs reach the page.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("neuralgtrDesktop", Object.freeze({ platform: process.platform }));

ipcRenderer.on("command", (_event: unknown, name: unknown) => {
  if (typeof name === "string" && /^[a-z-]{1,32}$/.test(name)) window.dispatchEvent(new Event(`neuralgtr:${name}`));
});
