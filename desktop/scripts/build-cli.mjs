// Bundles `ngtr` (cli/ngtr.ts: the agent host from web/src/lib/agent with the desktop app's tools, src/code) into
// build/cli/ngtr.cjs, a single Node script: `node build/cli/ngtr.cjs`, or `npm link` for the `ngtr` command.
// docs/product/desktop.md#ngtr
import { chmodSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..", "..", "web");
const { version } = JSON.parse(readFileSync(path.resolve(here, "..", "package.json"), "utf8"));
const outfile = path.resolve(here, "..", "build", "cli", "ngtr.cjs");

await build({
  entryPoints: [path.resolve(here, "..", "cli", "ngtr.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
  // `--standalone` uses the web app's server-side provider code in this process (cli/standalone.ts); `server-only`
  // only guards against bundling it into a page, so it is an empty module here.
  alias: { "@": path.join(web, "src"), "server-only": path.join(web, "node_modules", "server-only", "empty.js") },
  define: { "process.env.NODE_ENV": '"production"', __NGTR_VERSION__: JSON.stringify(`v${version}`) },
  logLevel: "warning",
});
chmodSync(outfile, 0o755);
console.log("ngtr -> build/cli/ngtr.cjs");
