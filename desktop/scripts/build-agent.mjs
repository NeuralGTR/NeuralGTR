// Bundles NeuralGTR Code's agent host (web/src/lib/agent, entry node/host-main.ts) into build/agent-host/host.cjs,
// which the main process runs in a utility process when Run Code in the background is on (src/code/agent-host.ts)
// and forge.config.js ships as a resource. docs/product/agent-host.md
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "..", "..", "web");

await build({
  entryPoints: [path.join(web, "src", "lib", "agent", "node", "host-main.ts")],
  outfile: path.resolve(here, "..", "build", "agent-host", "host.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  alias: { "@": path.join(web, "src") },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});
console.log("agent host -> build/agent-host/host.cjs");
