// The Homebrew tap's formula and cask for a release (docs/product/desktop.md#homebrew), from the release's
// SHA256SUMS.txt: `node scripts/homebrew.mjs <release folder> <tap folder>` writes <tap>/Formula/ngtr.rb and
// <tap>/Casks/neuralgtr.rb from the copies in packaging/homebrew/ (the cask from app/packaging/ once the release has the native app), with this version, ngtr's .tgz checksum and the Mac
// zips' checksums (one per processor, Homebrew's `arch` form). The release-channels workflow runs it when a release is
// published, pushes the tap and proposes the same files back to this repository.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [release, tap] = process.argv.slice(2);
if (!release || !tap) {
  console.error("usage: node scripts/homebrew.mjs <release folder with SHA256SUMS.txt> <tap folder>");
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const sums = new Map(
  readFileSync(path.join(release, "SHA256SUMS.txt"), "utf8")
    .split("\n")
    .map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l.trim()))
    .filter(Boolean)
    .map((m) => [m[2], m[1]]),
);
const sum = (file) => {
  const s = sums.get(file);
  if (!s) throw new Error(`homebrew: ${file} isn't in SHA256SUMS.txt`);
  return s;
};

const formula = readFileSync(path.join(root, "packaging", "homebrew", "Formula", "ngtr.rb"), "utf8")
  .replace(/^(\s*url "https:\/\/registry\.npmjs\.org\/@neuralgtr\/ngtr\/-\/ngtr-)[^"]+(\.tgz")$/m, `$1${version}$2`)
  .replace(/^(\s*sha256 )"[0-9a-f]{64}"$/m, `$1"${sum(`neuralgtr-ngtr-${version}.tgz`)}"`);

/** A release with the native app gives that one, under the same name (docs/product/desktop-core.md#homebrew-and-winget). */
const native = sums.has(`NeuralGTR-${version}-macos-aarch64.zip`);
const zip = native ? (cpu) => `NeuralGTR-${version}-macos-${{ arm: "aarch64", intel: "x86_64" }[cpu]}.zip` : (cpu) => `NeuralGTR-darwin-${{ arm: "arm64", intel: "x64" }[cpu]}-${version}.zip`;
const from = native ? path.join(root, "..", "app", "packaging") : path.join(root, "packaging", "homebrew", "Casks");
const cask = readFileSync(path.join(from, "neuralgtr.rb"), "utf8")
  .replace(/^(\s*version )"[^"]+"$/m, `$1"${version}"`)
  .replace(/^([ \t]*)sha256 arm: .*\n\s*intel: .*$/m, (_m, i) => `${i}sha256 arm:   "${sum(zip("arm"))}",\n${i}       intel: "${sum(zip("intel"))}"`);

for (const [dir, name, text] of [["Formula", "ngtr.rb", formula], ["Casks", "neuralgtr.rb", cask]]) {
  mkdirSync(path.join(tap, dir), { recursive: true });
  writeFileSync(path.join(tap, dir, name), text);
}
console.log(`homebrew: ngtr and neuralgtr ${version} in ${tap}`);
