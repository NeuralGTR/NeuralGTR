// Bundles the extension into dist/extension.cjs (VS Code loads CommonJS); `vscode` is given by VS Code at run time.
// The UI words come from web/src/messages (the `vscode` namespace), bundled through the `@/` alias.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");

// package.json's words (%key%) come from the `package` group of the extension's catalog, as VS Code's package.nls.json
// (and package.nls.<locale>.json for every other catalog language; docs/product/i18n.md#the-vs-code-extension).
const messagesDir = path.resolve(root, "../web/src/messages");
for (const locale of readdirSync(messagesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
  const catalog = path.join(messagesDir, locale, "vscode.json");
  if (!existsSync(catalog)) continue;
  const words = JSON.parse(readFileSync(catalog, "utf8")).package;
  const file = locale === "en" ? "package.nls.json" : `package.nls.${locale.toLowerCase()}.json`;
  writeFileSync(path.join(root, file), `${JSON.stringify(words, null, 2)}\n`);
}

await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vscode"],
  outfile: "dist/extension.cjs",
  alias: { "@": path.resolve(root, "../web/src") },
  logLevel: "info",
});
