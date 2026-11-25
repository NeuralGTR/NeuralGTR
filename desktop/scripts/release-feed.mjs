// Writes the macOS update feed for a release (docs/product/desktop.md#updates):
//   node scripts/release-feed.mjs <feed base URL> [notes]
// reads out/make/zip/darwin/<arch>/*.zip made by `npm run make` and writes out/feed/darwin-<arch>/RELEASES.json
// next to a copy of the zip. Upload out/feed/ to the feed's storage as is (both files, same paths).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [base, notes = ""] = process.argv.slice(2);
if (!base || !base.startsWith("https://")) {
  console.error("usage: node scripts/release-feed.mjs https://updates.example.com/desktop [release notes]");
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const zips = path.join(root, "out", "make", "zip", "darwin");
if (!existsSync(zips)) throw new Error(`No macOS zips in ${zips}; run npm run make first.`);
for (const arch of readdirSync(zips)) {
  const zip = readdirSync(path.join(zips, arch)).find((f) => f.endsWith(".zip") && f.includes(version));
  if (!zip) continue;
  const outDir = path.join(root, "out", "feed", `darwin-${arch}`);
  mkdirSync(outDir, { recursive: true });
  copyFileSync(path.join(zips, arch, zip), path.join(outDir, zip));
  const url = `${base.replace(/\/+$/, "")}/darwin-${arch}/${encodeURIComponent(zip)}`;
  const release = { version, updateTo: { version, pub_date: new Date().toISOString(), notes, name: `NeuralGTR ${version}`, url } };
  writeFileSync(path.join(outDir, "RELEASES.json"), JSON.stringify({ currentRelease: version, releases: [release] }, null, 2) + "\n");
  console.log(`darwin-${arch}: ${zip}`);
}
