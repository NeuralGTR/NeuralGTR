// Gathers a release's files into out/release/<version>/ under the names the GitHub Release and the update feed use
// (docs/product/desktop.md#publishing-a-release, web/src/lib/changelog/update-feed.ts):
//   node scripts/release-assets.mjs <folder of the Desktop builds run's artifacts (actions/download-artifact or gh run download)>
// The release job of .github/workflows/desktop-builds.yml runs it on a version tag. The Mac zips and disk images (Apple
// silicon and Intel) come from the run's macOS artifact, or from this computer's build (out/make) when the run has none;
// ngtr's .tgz from the run's `ngtr` artifact, or from npm. Windows' Squirrel files get the processor in their names
// (RELEASES-<arch>, NeuralGTR-<v>-<arch>-full.nupkg and -delta.nupkg), since one release holds both; the feed serves
// each under the name Squirrel asks for. With NEURALGTR_LINUX_REPO_KEY set (on Linux) it signs the .rpm files and adds
// the Linux repositories' metadata (scripts/linux-repo.mjs). SHA256SUMS.txt lists every file.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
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

const mac = existsSync(path.join(ci, "neuralgtr-macOS")) ? path.join(ci, "neuralgtr-macOS") : path.join(root, "out", "make");
for (const arch of ["arm64", "x64"]) {
  // The update feed's zip and the website's download, one of each per processor.
  put(path.join(mac, "zip", "darwin", arch, `NeuralGTR-darwin-${arch}-${version}.zip`));
  put(path.join(mac, `NeuralGTR-${arch}.dmg`), `NeuralGTR-${version}-${arch}.dmg`);
}
for (const arch of ["x64", "arm64"]) {
  const sq = path.join(ci, "neuralgtr-Windows", "squirrel.windows", arch);
  put(path.join(sq, `NeuralGTR-${version} Setup.exe`), `NeuralGTR-${version}-${arch}-Setup.exe`);
  put(path.join(sq, `NeuralGTR-${version}-full.nupkg`), `NeuralGTR-${version}-${arch}-full.nupkg`);
  // Only the changes since the release before, when the build had one to compare with (remoteReleases, forge.config.js).
  const delta = path.join(sq, `NeuralGTR-${version}-delta.nupkg`);
  if (existsSync(delta)) put(delta, `NeuralGTR-${version}-${arch}-delta.nupkg`);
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

const packed = path.join(ci, "ngtr", `neuralgtr-ngtr-${version}.tgz`);
if (existsSync(packed)) put(packed);
else {
  const tgz = await fetch(`https://registry.npmjs.org/@neuralgtr/ngtr/-/ngtr-${version}.tgz`);
  if (!tgz.ok) throw new Error(`ngtr ${version} is neither in ${path.dirname(packed)} nor on npm (${tgz.status})`);
  writeFileSync(path.join(out, `neuralgtr-ngtr-${version}.tgz`), Buffer.from(await tgz.arrayBuffer()));
}

if (process.env.NEURALGTR_LINUX_REPO_KEY) execFileSync(process.execPath, [path.join(root, "scripts", "linux-repo.mjs"), out], { stdio: "inherit" });
else console.warn("NEURALGTR_LINUX_REPO_KEY isn't set: no Linux repository metadata in this release.");

const files = readdirSync(out).sort();
const sums = files.map((f) => `${createHash("sha256").update(readFileSync(path.join(out, f))).digest("hex")}  ${f}`);
writeFileSync(path.join(out, "SHA256SUMS.txt"), sums.join("\n") + "\n");
console.log(sums.join("\n"));
console.log(`\n${files.length + 1} files in ${path.relative(process.cwd(), out)}`);
