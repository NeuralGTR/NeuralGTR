// Builds the extension into dist/ (load it unpacked from there), or with --zip also dist.zip for the web store.
// NEURALGTR_EXTENSION_SERVER sets the NeuralGTR server a fresh install's side-panel chat signs in to (src/account.ts);
// without it, a local dev server at http://localhost:3000. People can change it in the panel (More → Server).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const server = (process.env.NEURALGTR_EXTENSION_SERVER ?? "").trim().replace(/\/+$/, "");
if (server && !/^https?:\/\/[^/\s]+$/.test(server)) throw new Error(`NEURALGTR_EXTENSION_SERVER must be an origin like https://neuralgtr.example, not ${server}`);
const dist = path.join(root, "dist");
rmSync(dist, { recursive: true, force: true });
cpSync(path.join(root, "public"), dist, { recursive: true });

// The manifest's version follows package.json.
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const manifestPath = path.join(dist, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.version = pkg.version;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

// The manifest's words (__MSG_name__) come from the `manifest` group of the extension's catalog, in Chrome's _locales
// format, one folder per catalog language (docs/product/i18n.md#the-browser-extension). Chrome reads only the folder
// names it knows, and its name for Simplified Chinese is zh_CN.
const CHROME_LOCALES = { "zh-Hans": "zh_CN" };
const messagesDir = path.resolve(root, "../web/src/messages");
for (const locale of readdirSync(messagesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
  const catalog = path.join(messagesDir, locale, "extension.json");
  if (!existsSync(catalog)) continue;
  const words = JSON.parse(readFileSync(catalog, "utf8")).manifest;
  const folder = path.join(dist, "_locales", CHROME_LOCALES[locale] ?? locale.replace("-", "_"));
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "messages.json"), `${JSON.stringify(Object.fromEntries(Object.entries(words).map(([k, v]) => [k, { message: v }])), null, 2)}\n`);
}

await build({
  entryPoints: {
    background: "src/background.ts",
    settings: "src/pages/settings.ts",
    approve: "src/pages/approve.ts",
    panel: "src/pages/panel.ts",
  },
  absWorkingDir: root,
  outdir: dist,
  bundle: true,
  format: "esm",
  target: "chrome125",
  alias: { "@": path.resolve(root, "../web/src") },
  define: { __NEURALGTR_SERVER__: JSON.stringify(server) },
  legalComments: "none",
  logLevel: "warning",
});
// The bridge is a classic content script, not a module.
await build({ entryPoints: { bridge: "src/bridge.ts" }, absWorkingDir: root, outdir: dist, bundle: true, format: "iife", target: "chrome125", logLevel: "warning" });

if (process.argv.includes("--zip")) {
  rmSync(path.join(root, "dist.zip"), { force: true });
  execFileSync("zip", ["-qr", path.join(root, "dist.zip"), "."], { cwd: dist });
  console.log("dist.zip");
}
console.log(`Built the extension ${pkg.version} into dist/`);
