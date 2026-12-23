// Bundles the desktop main process (src/main.ts) into dist/main.js, the window's preload (src/preload.cts) into
// dist/preload.cjs, and the native app's host (src/app-host/) into dist/app-host.js, dist/app-host-child.cjs and dist/app-host-chats.cjs. Bundled like ngtr and the agent host, the main process imports the web app's code by its `@/`
// alias instead of keeping copies of it (docs/product/desktop.md#shared-code). Type checking is `npm run lint`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";

import { workspaceBundle } from "./workspace-bundle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const web = path.resolve(root, "..", "web");

const common = {
  bundle: true,
  platform: "node",
  target: "node22",
  external: ["electron"],
  // `server-only` is an empty module here, as for ngtr: the ChatGPT plan's requests run the web app's Responses
  // translation in the main process (src/chatgpt-plan.ts).
  alias: { "@": path.join(web, "src"), "server-only": path.join(web, "node_modules", "server-only", "empty.js") },
  define: { "process.env.NODE_ENV": '"production"' },
  sourcemap: true,
  // src/mlx-cache.py, handed to MLX's Python as text.
  loader: { ".py": "text" },
  logLevel: "warning",
};

const program = {
  ...common,
  format: "esm",
  // Bundled CommonJS packages (undici) call require() for Node's own modules, which an ES module doesn't have.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
};
await build({ ...program, entryPoints: [path.join(root, "src", "main.ts")], outfile: path.join(root, "dist", "main.js") });
await build({ ...common, entryPoints: [path.join(root, "src", "preload.cts")], outfile: path.join(root, "dist", "preload.cjs"), format: "cjs" });

// The native app's host (docs/product/desktop-core.md#the-app-host): the main process's modules in plain Node, with the
// host's own files where they need Electron. Nothing else may import it: `electron` isn't there to load.
const appHost = path.join(root, "src", "app-host");
const native = {
  name: "native",
  setup(b) {
    b.onResolve({ filter: /^electron$/ }, () => ({ path: path.join(appHost, "electron.ts") }));
    b.onResolve({ filter: /\/(screen-system|browser)\.js$/ }, (a) =>
      path.resolve(a.resolveDir, a.path).startsWith(path.join(root, "src", "code") + path.sep) ? { path: path.join(appHost, `${path.basename(a.path, ".js")}.ts`) } : null,
    );
  },
};
await build({ ...program, external: [], plugins: [native], entryPoints: [path.join(appHost, "main.ts")], outfile: path.join(root, "dist", "app-host.js") });
await build({ ...common, entryPoints: [path.join(appHost, "child.ts")], outfile: path.join(root, "dist", "app-host-child.cjs"), format: "cjs" });
// What draws diagrams in a page of the native app (src/app-host/diagrams.ts).
const mermaid = readFileSync(path.join(root, "node_modules", "mermaid", "dist", "mermaid.min.js"));
writeFileSync(path.join(root, "dist", "app-host-mermaid.txt"), gzipSync(mermaid, { level: 9 }).toString("base64"));
await build({ ...workspaceBundle, outfile: path.join(root, "dist", "app-host-chats.cjs") });
console.log("main process -> dist/main.js, preload -> dist/preload.cjs, native app's host -> dist/app-host.js");
