// Bundles the extension into dist/extension.cjs (VS Code loads CommonJS); `vscode` is given by VS Code at run time.
import { build } from "esbuild";

await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vscode"],
  outfile: "dist/extension.cjs",
  logLevel: "info",
});
