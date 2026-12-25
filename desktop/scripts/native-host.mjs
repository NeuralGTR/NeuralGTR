// How the native app's host is bundled (docs/product/desktop-core.md#the-app-host): by build-main.mjs into dist/, and by
// src/app-host/texts.test.ts, which reads what is in it. `common` is every bundle's of the main process.
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const web = path.resolve(root, "..", "web");
const appHost = path.join(root, "src", "app-host");

/** @type {import("esbuild").BuildOptions} */
export const common = {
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

// The native app's host (docs/product/desktop-core.md#the-app-host): the main process's modules in plain Node, with the
// host's own files where they need Electron. Nothing else may import it: `electron` isn't there to load.
const native = {
  name: "native",
  setup(b) {
    b.onResolve({ filter: /^electron$/ }, () => ({ path: path.join(appHost, "electron.ts") }));
    b.onResolve({ filter: /\/(screen-system|browser)\.js$/ }, (a) =>
      path.resolve(a.resolveDir, a.path).startsWith(path.join(root, "src", "code") + path.sep) ? { path: path.join(appHost, `${path.basename(a.path, ".js")}.ts`) } : null,
    );
  },
};

/** @type {import("esbuild").BuildOptions} */
export const nativeHost = { ...common, format: "esm", external: [], plugins: [native], entryPoints: [path.join(appHost, "main.ts")] };
/** Its own process, a CommonJS file.
 *  @type {import("esbuild").BuildOptions} */
export const nativeHostChild = { ...common, format: "cjs", entryPoints: [path.join(appHost, "child.ts")] };
