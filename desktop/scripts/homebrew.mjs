// The Homebrew tap's formula and cask for a release (docs/product/desktop.md#homebrew), from the release's
// SHA256SUMS.txt: `node scripts/homebrew.mjs <release folder> <tap folder>` writes <tap>/Formula/ngtr.rb and
// <tap>/Casks/neuralgtr.rb from the copies in packaging/homebrew/, with this version, ngtr's .tgz checksum and the Mac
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

let cask = readFileSync(path.join(root, "packaging", "homebrew", "Casks", "neuralgtr.rb"), "utf8");
if (!/^\s*arch arm: "arm64", intel: "x64"$/m.test(cask)) cask = cask.replace(/^(\s*)version "/m, `$1arch arm: "arm64", intel: "x64"\n\n$1version "`);
cask = cask
  .replace(/^(\s*version )"[^"]+"$/m, `$1"${version}"`)
  // The checksum line(s) and the url, whether they are the universal app's or already one per processor.
  .replace(
    /^([ \t]*)sha256 [\s\S]*?\n\s*?([ \t]*)url "[^"]+",/m,
    (_m, i, j) =>
      `${i}sha256 arm:   "${sum(`NeuralGTR-darwin-arm64-${version}.zip`)}",\n${i}       intel: "${sum(`NeuralGTR-darwin-x64-${version}.zip`)}"\n\n` +
      `${j}url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-darwin-#{arch}-#{version}.zip",`,
  );

for (const [dir, name, text] of [["Formula", "ngtr.rb", formula], ["Casks", "neuralgtr.rb", cask]]) {
  mkdirSync(path.join(tap, dir), { recursive: true });
  writeFileSync(path.join(tap, dir, name), text);
}
console.log(`homebrew: ngtr and neuralgtr ${version} in ${tap}`);
