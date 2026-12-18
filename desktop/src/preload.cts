/**
 * Preload for the app window (sandboxed, CommonJS). Exposes only what the page needs: that it is in the
 * desktop app, the native menu commands (as `neuralgtr:<command>` window events, web/src/lib/desktop/desktop-app.ts),
 * and a fixed list of calls to the main process for NeuralGTR Code and local models
 * (web/src/lib/desktop/desktop-bridge.ts). No Node or Electron APIs reach the page; the main process checks every
 * call again.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const CALLS = new Set([
  "code:info",
  "approvals:list",
  "approvals:forget",
  "code:managed-policy",
  "code:plugins",
  "code:plugin-forget",
  "code:projects",
  "code:add-project",
  "code:add-folder",
  "code:pick-folder",
  "code:remove-folder",
  "code:new-scratch",
  "code:remove-project",
  "code:set-sandbox",
  "code:worktree-create",
  "code:worktree-status",
  "code:worktree-merge",
  "code:worktree-remove",
  "code:set-network",
  "code:reveal",
  "code:open",
  "code:editors",
  "code:open-editor",
  "code:instructions",
  "code:references",
  "code:files",
  "code:custom",
  "code:agents",
  "code:command",
  "code:command-run",
  "code:nested-instructions",
  "code:skill-get",
  "code:skill-load",
  "code:skill-save",
  "code:skill-delete",
  "code:skill-import",
  "code:skill-export",
  "code:catalogs",
  "code:catalog-add",
  "code:catalog-refresh",
  "code:catalog-remove",
  "code:tool",
  "code:abort",
  "code:background-ended",
  "code:checkpoint",
  "code:restore",
  "code:diff-since",
  "code:commit",
  "code:hooks",
  "code:hooks-save-user",
  "code:hooks-untrust",
  "code:hooks-turn-end",
  "code:mcp-tools",
  "code:mcp-call",
  "code:browser",
  "code:browser-view",
  "code:mcp-servers",
  "code:mcp-save-user",
  "code:mcp-untrust",
  "code:mcp-restart",
  "code:mcp-sign-in",
  "mcp:form-answer",
  "chat:mcp-tools",
  "chat:mcp-call",
  "code:terminal-open",
  "code:terminal-state",
  "code:terminal-input",
  "code:terminal-keys",
  "code:terminal-resize",
  "code:terminal-interrupt",
  "code:terminal-clear",
  "code:terminal-close",
  "computer:tool",
  "screen:status",
  "screen:done",
  "screen:permissions",
  "screen:open-settings",
  "screen:settings",
  "screen:set-settings",
  "screen:restart",
  "screen:show-app",
  "agent:command",
  "agent:snapshot",
  "agent:config",
  "agent:providers",
  "agent:providers-get",
  "account:status",
  "account:sign-in",
  "account:reopen",
  "account:cancel",
  "account:sign-out",
  "account:set-feature",
  "plan:status",
  "plan:sign-in",
  "plan:reopen",
  "plan:cancel",
  "plan:sign-out",
  "plan:welcomed",
  "counting:get",
  "counting:set",
  "updates:status",
  "updates:check",
  "updates:restart",
  "phone:list",
  "phone:pair",
  "phone:cancel",
  "phone:set",
  "phone:remove",
  "phone:set-listed",
  "phone:set-trust",
  "anywhere:get",
  "anywhere:set",
  "local-models:status",
  "local-models:add-file",
  "local-models:download",
  "local-models:cancel-downloads",
  "local-models:dismiss",
  "local-models:search",
  "local-models:files",
  "local-models:start",
  "local-models:stop",
  "local-models:remove",
  "local-models:use-found",
  "local-models:install-mlx",
  "local-models:remove-mlx",
  "local-models:settings",
  "local-models:set-fast",
  "local-models:speed",
  "local-models:install-engine",
  "local-models:use-engine",
  "local-models:remove-engine",
  "local-models:install-engine",
  "local-models:use-engine",
  "local-models:remove-engine",
  "local-api:status",
  "local-api:set",
  "local-api:new-key",
]);
const EVENTS = new Set(["local-models:changed", "local-models:progress", "local-api:changed", "code:terminal", "code:browser-state", "agent:event", "agent:rules", "agent:reset", "phone:changed", "phone:paired", "account:changed", "plan:changed", "mcp:form", "screen:setup", "screen:live", "updates:changed"]);

contextBridge.exposeInMainWorld(
  "neuralgtrDesktop",
  Object.freeze({
    platform: process.platform,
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
