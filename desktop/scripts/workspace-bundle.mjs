// How the worker with the native app's chats is bundled (web/src/lib/workspace/worker.ts): by build-main.mjs into
// dist/, and by src/app-host/workspace.test.ts, which runs it. CommonJS, so the app's modules load only once the
// thread looks like a page to them.
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "web");

/** @type {import("esbuild").BuildOptions} */
export const workspaceBundle = {
  entryPoints: [path.join(web, "src", "lib", "workspace", "worker.ts")],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  alias: { "@": path.join(web, "src"), "server-only": path.join(web, "node_modules", "server-only", "empty.js") },
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "empty" },
  // Drawing a PDF's pages, which only a real page does: the host reads files itself (src/app-host/attachments.ts).
  logOverride: { "empty-import-meta": "silent" },
  sourcemap: true,
  logLevel: "warning",
};
