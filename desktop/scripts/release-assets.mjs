// Gathers a release's files into out/release/<version>/ under the names the GitHub Release and the update feed use
// (docs/product/desktop.md#publishing-a-release, web/src/lib/changelog/update-feed.ts):
//   node scripts/release-assets.mjs <folder of the Desktop builds run's artifacts (gh run download)>
// The Mac zip and disk image come from this computer's notarized build (out/make), ngtr's .tgz from npm.
// Windows' Squirrel files get the processor in their names (RELEASES-<arch>, NeuralGTR-<v>-<arch>-full.nupkg), since
// one release holds both; the feed serves each under the name Squirrel asks for. SHA256SUMS.txt lists every file.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [ci] = process.argv.slice(2);
if (!ci || !existsSync(ci)) {
  console.error("usage: node scripts/release-assets.mjs <artifacts folder from `gh run download <run id>`>");
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const out = path.join(root, "out", "release", version);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/** Copies `from` to the release as `name`; a missing file stops the script, so a release is never short of a package. */
function put(from, name = path.basename(from)) {
  if (!existsSync(from)) throw new Error(`missing: ${from}`);
  copyFileSync(from, path.join(out, name));
}
const one = (dir, test) => {
  const hit = existsSync(dir) ? readdirSync(dir).find(test) : undefined;
  if (!hit) throw new Error(`nothing matching in ${dir}`);
  return path.join(dir, hit);
};

put(path.join(root, "out", "make", "zip", "darwin", "universal", `NeuralGTR-darwin-universal-${version}.zip`));
// The Mac download (the website's button); the zip above is for the update feed.
put(path.join(root, "out", "make", "NeuralGTR.dmg"), `NeuralGTR-${version}-universal.dmg`);
for (const arch of ["x64", "arm64"]) {
  const sq = path.join(ci, "neuralgtr-Windows", "squirrel.windows", arch);
  put(path.join(sq, `NeuralGTR-${version} Setup.exe`), `NeuralGTR-${version}-${arch}-Setup.exe`);
  put(path.join(sq, `NeuralGTR-${version}-full.nupkg`), `NeuralGTR-${version}-${arch}-full.nupkg`);
  const list = readFileSync(path.join(sq, "RELEASES"), "utf8");
  if (!list.includes(`NeuralGTR-${version}-full.nupkg`)) throw new Error(`${arch} RELEASES doesn't name NeuralGTR-${version}-full.nupkg`);
  put(path.join(sq, "RELEASES"), `RELEASES-${arch}`);
  put(one(path.join(ci, "neuralgtr-Windows", "zip", "win32", arch), (f) => f.endsWith(`${version}.zip`)));
  const linux = path.join(ci, "neuralgtr-Linux");
  put(one(path.join(linux, "deb", arch), (f) => f.endsWith(".deb")));
  put(one(path.join(linux, "rpm", arch), (f) => f.endsWith(".rpm")));
  put(one(path.join(linux, "AppImage", arch), (f) => f.endsWith(".AppImage")));
  put(one(path.join(linux, "zip", "linux", arch), (f) => f.endsWith(`${version}.zip`)));
}
put(path.join(ci, "neuralgtr-Linux", "flatpak", "NeuralGTR.flatpak"), `NeuralGTR-${version}-x64.flatpak`);
put(one(path.join(ci, "neuralgtr-snap"), (f) => f.endsWith(".snap")));

const tgz = await fetch(`https://registry.npmjs.org/@neuralgtr/ngtr/-/ngtr-${version}.tgz`);
if (!tgz.ok) throw new Error(`ngtr ${version} isn't on npm yet (${tgz.status}): publish it first`);
writeFileSync(path.join(out, `neuralgtr-ngtr-${version}.tgz`), Buffer.from(await tgz.arrayBuffer()));

const files = readdirSync(out).sort();
const sums = files.map((f) => `${createHash("sha256").update(readFileSync(path.join(out, f))).digest("hex")}  ${f}`);
writeFileSync(path.join(out, "SHA256SUMS.txt"), sums.join("\n") + "\n");
console.log(sums.join("\n"));
console.log(`\n${files.length + 1} files in ${path.relative(process.cwd(), out)}`);
