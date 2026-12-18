// Pins the MLX engine the app installs on request on Apple silicon (docs/product/local-models.md#the-mlx-engine) into
// mlx-engine.json: uv's release for macOS with its SHA-256, the Python version, and mlx-lm with every package it needs,
// each at one version with its files' SHA-256. Run it with the weekly update check (needs uv): `node scripts/pin-mlx.mjs`.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PYTHON = "3.13";
const ARCHIVE = "uv-aarch64-apple-darwin.tar.gz";
/** The oldest macOS the packages are chosen for; MLX has no build for an older one. */
const MACOS = "14.0";

const get = async (url) => {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`pin-mlx: ${url} answered ${res.status}`);
  return res.json();
};

const release = await get("https://api.github.com/repos/astral-sh/uv/releases/latest");
const digest = /^sha256:([0-9a-f]{64})$/.exec(release.assets.find((a) => a.name === ARCHIVE)?.digest ?? "")?.[1];
if (!digest) throw new Error(`pin-mlx: uv ${release.tag_name} lists no SHA-256 for ${ARCHIVE}`);
const version = (await get("https://pypi.org/pypi/mlx-lm/json")).info.version;
const python = execFileSync("uv", ["python", "list", "--only-downloads", "--output-format", "json", PYTHON], { encoding: "utf8" });
const patch = JSON.parse(python).find((p) => p.implementation === "cpython" && p.variant === "default").version;

const tmp = mkdtempSync(path.join(os.tmpdir(), "pin-mlx-"));
try {
  writeFileSync(path.join(tmp, "in.txt"), `mlx-lm==${version}\n`);
  const args = ["pip", "compile", "in.txt", "--generate-hashes", "--no-annotate", "--no-header", "--python-version", PYTHON, "--python-platform", "aarch64-apple-darwin", "--only-binary", ":all:", "--quiet", "--output-file", "out.txt"];
  execFileSync("uv", args, { cwd: tmp, env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: MACOS }, stdio: "inherit" });
  // One line per package: `name==version --hash=sha256:… --hash=…`.
  const requirements = readFileSync(path.join(tmp, "out.txt"), "utf8").replace(/\s*\\\n\s*/g, " ").split("\n").filter((l) => /^[a-z0-9]/i.test(l));
  const pin = {
    $comment: "The MLX engine the app installs on request on Apple silicon (docs/product/local-models.md#the-mlx-engine). Written by scripts/pin-mlx.mjs; bump with the weekly update check.",
    mlxLm: version,
    python: patch,
    uv: { version: release.tag_name, file: ARCHIVE, sha256: digest },
    requirements,
  };
  writeFileSync(path.join(root, "mlx-engine.json"), `${JSON.stringify(pin, null, 2)}\n`);
  console.log(`mlx-lm ${version}, Python ${patch}, uv ${release.tag_name}, ${requirements.length} packages`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
