// dist/index.js (one module without dependencies, for Node and browsers) and dist/index.d.ts, whose types are the
// protocol's own from web/src/lib, gathered into one file.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { generateDtsBundle } from "dts-bundle-generator";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
mkdirSync(path.join(root, "dist"), { recursive: true });

await build({
  entryPoints: [path.join(root, "src/index.ts")],
  bundle: true,
  platform: "neutral",
  format: "esm",
  target: "es2022",
  outfile: path.join(root, "dist/index.js"),
  alias: { "@": path.resolve(root, "../web/src") },
  logLevel: "info",
});

const [types] = generateDtsBundle([{ filePath: path.join(root, "src/index.ts"), output: { noBanner: true, exportReferencedTypes: false } }], {
  preferredConfigPath: path.join(root, "tsconfig.json"),
});
writeFileSync(path.join(root, "dist/index.d.ts"), types);
