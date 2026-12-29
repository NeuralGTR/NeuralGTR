// Bundles the desktop main process (src/main.ts) into dist/main.js, the window's preload (src/preload.cts) into
// dist/preload.cjs, and the native app's host (src/app-host/) into dist/app-host.js, dist/app-host-child.cjs and dist/app-host-chats.cjs. Bundled like ngtr and the agent host, the main process imports the web app's code by its `@/`
// alias instead of keeping copies of it (docs/product/desktop.md#shared-code). Type checking is `npm run lint`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";

import { common, nativeHost, nativeHostChild } from "./native-host.mjs";
import { workspaceBundle } from "./workspace-bundle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const program = {
  ...common,
  format: "esm",
  // Bundled CommonJS packages (undici) call require() for Node's own modules, which an ES module doesn't have.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
};
await build({ ...program, entryPoints: [path.join(root, "src", "main.ts")], outfile: path.join(root, "dist", "main.js") });
await build({ ...common, entryPoints: [path.join(root, "src", "preload.cts")], outfile: path.join(root, "dist", "preload.cjs"), format: "cjs" });

await build({ ...program, ...nativeHost, outfile: path.join(root, "dist", "app-host.js") });
await build({ ...nativeHostChild, outfile: path.join(root, "dist", "app-host-child.cjs") });
// What draws diagrams in a page of the native app (src/app-host/diagrams.ts).
const mermaid = readFileSync(path.join(root, "node_modules", "mermaid", "dist", "mermaid.min.js"));
writeFileSync(path.join(root, "dist", "app-host-mermaid.txt"), gzipSync(mermaid, { level: 9 }).toString("base64"));
await build({ ...workspaceBundle, outfile: path.join(root, "dist", "app-host-chats.cjs") });
console.log("main process -> dist/main.js, preload -> dist/preload.cjs, native app's host -> dist/app-host.js");
