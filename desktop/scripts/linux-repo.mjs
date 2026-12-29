// The Linux package repositories' metadata for one release (docs/product/desktop.md#linux-repositories), written into
// the release folder as files the website serves at /linux/apt and /linux/rpm (web/src/lib/changelog/linux-repo.ts):
//   node scripts/linux-repo.mjs <release folder> [native]
// With `native` it makes the native app's own, of its packages alone, under /linux/native/apt and /linux/native/rpm, and its files
// begin with `native-` (docs/product/desktop-core.md#linux-repositories).
// Run by release-assets.mjs on Linux, with the signing key already in gpg's keyring and its fingerprint in
// NEURALGTR_LINUX_REPO_KEY. It signs the .rpm files in place (rpmsign), then writes the apt repository (apt-ftparchive:
// Packages for amd64 and arm64, Release, InRelease, Release.gpg) as `apt-<path with / as _>` and the dnf repository
// (createrepo_c, fixed file names, repomd.xml.asc) as `rpm-repodata_<file>`. Needs apt-utils, createrepo-c, rpm and gpg.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, zstdDecompressSync } from "node:zlib";

import { checkRpms, debLists } from "./linux-repo-lists.mjs";

const [out, whose] = process.argv.slice(2);
const native = whose === "native";
const key = process.env.NEURALGTR_LINUX_REPO_KEY;
if (!out || !key || (whose && !native)) {
  console.error("usage: NEURALGTR_LINUX_REPO_KEY=<fingerprint> node scripts/linux-repo.mjs <release folder> [native]");
  process.exit(1);
}
/** The native app's packages have the system in their name, the Electron app's don't: neither repository gives the other's. */
const files = readdirSync(out).filter((f) => /^NeuralGTR-\d.*-linux-/.test(f) === native);
const [program, before] = native ? ["neuralgtr-native", "native-"] : ["neuralgtr", ""];
const debs = files.filter((f) => f.endsWith(".deb"));
const rpms = files.filter((f) => f.endsWith(".rpm"));
if (!debs.length || !rpms.length) throw new Error(`linux-repo: no .deb or .rpm in ${out}`);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"], ...opts });
const gpg = ["--batch", "--yes", "--pinentry-mode", "loopback", "--local-user", key];

// The packages themselves are signed too, so dnf's gpgcheck holds for each file.
for (const f of rpms) run("rpmsign", ["--addsign", "--define", `_gpg_name ${key}`, path.join(out, f)], { stdio: "inherit" });

const work = mkdtempSync(path.join(os.tmpdir(), "neuralgtr-repo-"));
try {
  // apt: the layout apt reads (pool/ and dists/stable/), built in a temporary folder, then flattened into the release.
  const pool = path.join(work, "apt", "pool", "main", "n", program);
  mkdirSync(pool, { recursive: true });
  for (const f of debs) copyFileSync(path.join(out, f), path.join(pool, f));
  const stable = path.join(work, "apt", "dists", "stable");
  const lists = debLists(String(run("apt-ftparchive", ["packages", "pool"], { cwd: path.join(work, "apt") })), debs, program, ["amd64", "arm64"]);
  for (const [arch, packages] of Object.entries(lists)) {
    const dir = path.join(stable, "main", `binary-${arch}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "Packages"), packages);
    run("gzip", ["-9n", "-k", path.join(dir, "Packages")]);
  }
  const release = run("apt-ftparchive", [
    "-o", "APT::FTPArchive::Release::Origin=NeuralGTR",
    "-o", "APT::FTPArchive::Release::Label=NeuralGTR",
    "-o", "APT::FTPArchive::Release::Suite=stable",
    "-o", "APT::FTPArchive::Release::Codename=stable",
    "-o", "APT::FTPArchive::Release::Architectures=amd64 arm64",
    "-o", "APT::FTPArchive::Release::Components=main",
    "release", ".",
  ], { cwd: stable });
  writeFileSync(path.join(stable, "Release"), release);
  run("gpg", [...gpg, "--clearsign", "--output", path.join(stable, "InRelease"), path.join(stable, "Release")]);
  run("gpg", [...gpg, "--armor", "--detach-sign", "--output", path.join(stable, "Release.gpg"), path.join(stable, "Release")]);
  for (const rel of ["Release", "InRelease", "Release.gpg", ...["amd64", "arm64"].flatMap((a) => [`main/binary-${a}/Packages`, `main/binary-${a}/Packages.gz`])]) {
    copyFileSync(path.join(stable, rel), path.join(out, `${before}apt-${rel.replaceAll("/", "_")}`));
  }

  // dnf: one repository for both processors (dnf picks by arch), fixed file names so the website can map them.
  const rpmDir = path.join(work, "rpm");
  mkdirSync(rpmDir, { recursive: true });
  for (const f of rpms) copyFileSync(path.join(out, f), path.join(rpmDir, f));
  run("createrepo_c", ["--simple-md-filenames", "--no-database", rpmDir], { stdio: "inherit" });
  const repodata = path.join(rpmDir, "repodata");
  // How it is packed depends on createrepo_c's version.
  const primary = readdirSync(repodata).find((f) => f.startsWith("primary.xml"));
  const packed = readFileSync(path.join(repodata, primary));
  checkRpms(String(primary.endsWith(".zst") ? zstdDecompressSync(packed) : gunzipSync(packed)), rpms, program);
  run("gpg", [...gpg, "--armor", "--detach-sign", "--output", path.join(repodata, "repomd.xml.asc"), path.join(repodata, "repomd.xml")]);
  for (const f of readdirSync(repodata)) copyFileSync(path.join(repodata, f), path.join(out, `${before}rpm-repodata_${f}`));
  // A file named in repomd.xml but missing would break every dnf: check they all made it.
  for (const href of readFileSync(path.join(repodata, "repomd.xml"), "utf8").matchAll(/href="repodata\/([^"]+)"/g)) {
    if (!readdirSync(out).includes(`${before}rpm-repodata_${href[1]}`)) throw new Error(`linux-repo: repomd.xml names ${href[1]}, which wasn't written`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`linux-repo: apt and rpm metadata for ${debs.length} .deb and ${rpms.length} .rpm, signed with ${key}`);
