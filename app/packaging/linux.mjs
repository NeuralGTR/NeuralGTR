// The Linux packages for this computer's processor: `node app/packaging/linux.mjs` makes the .deb, .rpm, AppImage and
// .tar.xz. Then `linux.mjs flatpak`, `linux.mjs snap` and `linux.mjs aur` make those from the same files. Needs Debian
// or Ubuntu with rpmbuild, mksquashfs, patchelf, libatomic1 and libgomp1; those three flatpak-builder, snapcraft and makepkg. The .rpm is signed with the key named by
// NEURALGTR_LINUX_REPO_KEY when that is set. Building needs libwebkit2gtk-4.1-dev and libasound2-dev.
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { writeAur } from "./aur.mjs";
import { listEngine, putEngine } from "./engine-files.mjs";
import { ABOUT, buildShared, desktop, here, ID, NAME, out, packageName, packages, pinned, PROGRAM, PROGRAM_BEFORE, program, resources, run, version } from "./stage.mjs";

const arch = process.arch;
/** The oldest C and C++ libraries it runs with: those of the system CI builds it on, and that the pinned llama-server needs. */
const [glibc, libstdcxx] = arch === "arm64" ? ["2.39", "14"] : ["2.35", "12"];
/** The installed files, as they are below /. */
const root = path.join(out, "linux", "root");
const files = path.join(here, "linux");
const PLAIN = `${PROGRAM}-plain`;
const lib = path.join(root, "usr", "lib", PROGRAM);
const place = (from, ...to) => {
  const at = path.join(...to);
  mkdirSync(path.dirname(at), { recursive: true });
  copyFileSync(from, at);
};

/**
 * How ALSA reaches the desktop's sound service, where websites' sound goes too. Without it ALSA takes the sound card itself, which plays nothing while
 * another program has it. Kubuntu 24.04, for one, comes without. The first of a line is what is installed where neither is, so the second of these
 * lines never names what would take PulseAudio away.
 */
const soundDeb = "pipewire-alsa | pulseaudio, libasound2-plugins | pipewire-alsa";
const soundRpm = "(pipewire-alsa or alsa-plugins-pulseaudio)";

/**
 * Two libraries a desktop may not have, without which nothing starts: Node needs libatomic, llama-server libgomp. An AppImage
 * or an archive can't ask for them, so every package brings them. llama-server looks beside itself; Node is told to.
 */
function ownLibraries(resources) {
  const system = `/usr/lib/${arch === "arm64" ? "aarch64" : "x86_64"}-linux-gnu`;
  const bin = path.join(resources, "bin");
  copyFileSync(path.join(system, "libatomic.so.1"), path.join(bin, "libatomic.so.1"));
  copyFileSync(path.join(system, "libgomp.so.1"), path.join(resources, "llama", "libgomp.so.1"));
  copyFileSync("/usr/share/doc/libgomp1/copyright", path.join(bin, "gcc-libraries-LICENSE.txt"));
  run("patchelf", ["--set-rpath", "$ORIGIN", path.join(bin, "node")]);
  run(path.join(bin, "node"), ["--version"]);
}

async function makeRoot() {
  buildShared();
  rmSync(path.join(out, "linux"), { recursive: true, force: true });
  await resources(arch, path.join(lib, "resources"));
  ownLibraries(path.join(lib, "resources"));
  await putEngine(path.join(lib, "resources"), arch);
  const built = listEngine(path.join(lib, "resources"));
  // The same file is built twice, so each is taken before the other. The whole one runs in packages with the engine and without.
  for (const [name, plain] of [[PROGRAM, false], [PLAIN, true]]) {
    copyFileSync(program(arch, { plain, ...(!plain && { built }) }), path.join(lib, name));
    chmodSync(path.join(lib, name), 0o755);
  }
  copyFileSync(path.join(files, "start.sh"), path.join(lib, "start"));
  chmodSync(path.join(lib, "start"), 0o755);
  const share = path.join(root, "usr", "share");
  mkdirSync(path.join(root, "usr", "bin"), { recursive: true });
  symlinkSync(`../lib/${PROGRAM}/start`, path.join(root, "usr", "bin", PROGRAM));
  place(path.join(files, `${PROGRAM}.desktop`), share, "applications", `${ID}.desktop`);
  place(path.join(files, `${ID}.metainfo.xml`), share, "metainfo", `${ID}.metainfo.xml`);
  place(path.join(desktop, "assets", "icon-512.png"), share, "icons", "hicolor", "512x512", "apps", `${ID}.png`);
  // Everyone may read what root installs, whatever this computer's settings are.
  run("chmod", ["-R", "u+rwX,go+rX,go-w", root]);
}

/**
 * For packages that ask the system for WebKitGTK and ALSA: only the whole program. The others can't, so they carry one
 * without web pages and sound too, and `start` picks the one that runs.
 */
function onlyWhole(usr) {
  for (const f of [PLAIN, "start"]) rmSync(path.join(usr, "lib", PROGRAM, f));
  const link = path.join(usr, "bin", PROGRAM);
  rmSync(link);
  symlinkSync(`../lib/${PROGRAM}/${PROGRAM}`, link);
}

/** For the .deb and the .rpm, which take the place of 0.7.0's: its command, and its program for an entry that starts it at login. */
function namesBefore(usr) {
  symlinkSync(PROGRAM, path.join(usr, "bin", PROGRAM_BEFORE));
  symlinkSync(PROGRAM, path.join(usr, "lib", PROGRAM, PROGRAM_BEFORE));
}

/**
 * For the .deb and the .rpm: the address of the repository that their scripts add, and its key. Only a release's feed is
 * at a website that has one, so a trial's package adds none.
 */
function ownRepository(usr) {
  const feed = process.env.NGTR_UPDATE_FEED;
  if (!feed?.startsWith("https://")) return;
  const to = path.join(usr, "lib", PROGRAM, "linux-repo");
  mkdirSync(to);
  copyFileSync(path.join(here, "linux", "neuralgtr.asc"), path.join(to, "key.asc"));
  writeFileSync(path.join(to, "origin"), new URL(feed).origin + "\n");
}

function tar() {
  // xz: gzip looks back only 32 KB and misses what repeats across such large files.
  run("tar", ["-cJf", path.join(packages, packageName(arch, "tar.xz")), "--owner=0", "--group=0", `--transform=s,^\\.,${PROGRAM}-${version},S`, "-C", root, "."]);
}

function deb() {
  const dir = path.join(out, "linux", "deb");
  cpSync(root, dir, { recursive: true, verbatimSymlinks: true });
  onlyWhole(path.join(dir, "usr"));
  namesBefore(path.join(dir, "usr"));
  copyFileSync(path.join(files, "apparmor-browser"), path.join(dir, "usr", "lib", PROGRAM, "apparmor-browser"));
  ownRepository(path.join(dir, "usr"));
  const size = Number(String(run("du", ["-sk", dir], { stdio: "pipe" })).split("\t")[0]);
  mkdirSync(path.join(dir, "DEBIAN"));
  writeFileSync(
    path.join(dir, "DEBIAN", "control"),
    `Package: ${PROGRAM}
Version: ${version.replace("-", "~")}
Architecture: ${arch === "arm64" ? "arm64" : "amd64"}
Maintainer: Cemal Shabinas
Installed-Size: ${size}
Section: utils
Priority: optional
Homepage: https://github.com/NeuralGTR/NeuralGTR
Depends: libc6 (>= ${glibc}), libgcc-s1, libstdc++6 (>= ${libstdcxx}), libx11-6, libx11-xcb1, libxcursor1, libxi6, libxkbcommon0, libxkbcommon-x11-0, libwayland-client0, libwebkit2gtk-4.1-0, libgtk-3-0t64 | libgtk-3-0, libasound2t64 | libasound2, libvulkan1 | libgl1, libnss3, libnspr4, libatk1.0-0t64 | libatk1.0-0, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libatspi2.0-0t64 | libatspi2.0-0, libcups2t64 | libcups2, libdbus-1-3, libexpat1, libgbm1, libcairo2, libpango-1.0-0, libudev1, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxrandr2
Breaks: ${PROGRAM_BEFORE} (<< 0.7.1~)
Replaces: ${PROGRAM_BEFORE} (<< 0.7.1~)
Recommends: bubblewrap, git, mesa-vulkan-drivers, xdg-desktop-portal, hunspell | aspell, espeak-ng, ${soundDeb}, libavcodec62 | libavcodec61 | libavcodec60 | libavcodec59 | libavcodec58
Description: ${NAME}
 ${ABOUT}
`,
  );
  for (const script of ["postinst", "postrm"]) {
    copyFileSync(path.join(files, `deb-${script}`), path.join(dir, "DEBIAN", script));
    chmodSync(path.join(dir, "DEBIAN", script), 0o755);
  }
  run("chmod", ["-R", "go-w", dir]);
  run("dpkg-deb", ["--root-owner-group", "--build", dir, path.join(packages, packageName(arch, "deb"))]);
  rmSync(dir, { recursive: true, force: true });
}

function rpm() {
  const dir = path.join(out, "linux", "rpm");
  mkdirSync(dir, { recursive: true });
  const inside = path.join(dir, "root");
  cpSync(root, inside, { recursive: true, verbatimSymlinks: true });
  onlyWhole(path.join(inside, "usr"));
  namesBefore(path.join(inside, "usr"));
  ownRepository(path.join(inside, "usr"));
  const script = (name) => readFileSync(path.join(files, name), "utf8");
  const spec = path.join(dir, "app.spec");
  const machine = arch === "arm64" ? "aarch64" : "x86_64";
  writeFileSync(
    spec,
    `Name: ${PROGRAM}
Version: ${version.replace("-", "~")}
Release: 1
Summary: ${NAME}
License: AGPL-3.0-only
URL: https://github.com/NeuralGTR/NeuralGTR
# Named here: the programs it carries would otherwise ask for, and offer, things of their own.
AutoReqProv: no
Requires: glibc >= ${glibc}, libgcc, libstdc++ >= ${libstdcxx}, libX11, libX11-xcb, libXcursor, libXi, libxkbcommon, libxkbcommon-x11, libwayland-client
# By the libraries' own names: each distribution calls the packages something else.
Requires: libwebkit2gtk-4.1.so.0()(64bit), libgtk-3.so.0()(64bit), libasound.so.2()(64bit)
# Chromium's.
Requires: libnss3.so()(64bit), libnspr4.so()(64bit), libatk-1.0.so.0()(64bit), libatk-bridge-2.0.so.0()(64bit), libatspi.so.0()(64bit), libcups.so.2()(64bit), libdbus-1.so.3()(64bit), libexpat.so.1()(64bit), libgbm.so.1()(64bit), libcairo.so.2()(64bit), libpango-1.0.so.0()(64bit), libudev.so.1()(64bit), libxcb.so.1()(64bit), libXcomposite.so.1()(64bit), libXdamage.so.1()(64bit), libXext.so.6()(64bit), libXfixes.so.3()(64bit), libXrandr.so.2()(64bit)
# What it was called in 0.7.0: dnf puts this one in its place.
Obsoletes: ${PROGRAM_BEFORE} < 0.7.1~
Provides: ${PROGRAM_BEFORE} = ${version.replace("-", "~")}
Recommends: bubblewrap, git, mesa-vulkan-drivers, xdg-desktop-portal, hunspell, espeak-ng, ${soundRpm}, libavcodec-free, libavcodec-freeworld
%global __os_install_post %{nil}
%global debug_package %{nil}
%global _build_id_links none
# Debian's rpmbuild takes gzip when nothing is said. Whatever has a glibc new enough for the app reads zstd.
%global _binary_payload w19.zstdio

%description
${ABOUT}

%install
cp -a ${inside}/. %{buildroot}/

%post
${script("rpm-post")}
%postun
${script("rpm-postun")}
%posttrans
${script("rpm-posttrans")}
%files
%defattr(-,root,root)
/usr/bin/${PROGRAM}
/usr/bin/${PROGRAM_BEFORE}
/usr/lib/${PROGRAM}
/usr/share/applications/${ID}.desktop
/usr/share/metainfo/${ID}.metainfo.xml
/usr/share/icons/hicolor/512x512/apps/${ID}.png
`,
  );
  const file = packageName(arch, "rpm");
  run("rpmbuild", ["-bb", "--target", machine, "--define", `_topdir ${dir}/top`, "--define", `_rpmdir ${packages}`, "--define", `_rpmfilename ${file}`, spec]);
  rmSync(dir, { recursive: true, force: true });
  const key = process.env.NEURALGTR_LINUX_REPO_KEY;
  if (key) run("rpmsign", ["--define", `_gpg_name ${key}`, "--addsign", path.join(packages, file)]);
}

async function appImage() {
  const dir = path.join(out, "linux", "AppDir");
  cpSync(root, dir, { recursive: true, verbatimSymlinks: true });
  symlinkSync(`usr/lib/${PROGRAM}/start`, path.join(dir, "AppRun"));
  copyFileSync(path.join(files, `${PROGRAM}.desktop`), path.join(dir, `${ID}.desktop`));
  copyFileSync(path.join(desktop, "assets", "icon-512.png"), path.join(dir, `${ID}.png`));
  symlinkSync(`${ID}.png`, path.join(dir, ".DirIcon"));
  const squash = path.join(out, "linux", "app.squashfs");
  run("mksquashfs", [dir, squash, "-root-owned", "-noappend", "-comp", "zstd", "-quiet", "-no-progress"]);
  const file = path.join(packages, packageName(arch, "AppImage"));
  // An AppImage is the program that mounts it, then what it mounts.
  writeFileSync(file, readFileSync(await pinned("appimage", `linux-${arch}`)));
  writeFileSync(file, readFileSync(squash), { flag: "a" });
  chmodSync(file, 0o755);
  rmSync(dir, { recursive: true, force: true });
  rmSync(squash);
}

const needRoot = () => {
  if (!existsSync(path.join(lib, PROGRAM))) throw new Error("Run linux.mjs without a word after it first.");
};

function flatpak() {
  needRoot();
  const from = path.join(out, "flatpak-source");
  rmSync(from, { recursive: true, force: true });
  mkdirSync(from, { recursive: true });
  cpSync(lib, path.join(from, PROGRAM), { recursive: true, verbatimSymlinks: true });
  for (const f of [PLAIN, "start"]) rmSync(path.join(from, PROGRAM, f));
  copyFileSync(path.join(files, `${PROGRAM}.desktop`), path.join(from, `${ID}.desktop`));
  copyFileSync(path.join(files, `${ID}.metainfo.xml`), path.join(from, `${ID}.metainfo.xml`));
  copyFileSync(path.join(desktop, "assets", "icon-512.png"), path.join(from, "icon-512.png"));
  const repo = path.join(out, "flatpak", "repo");
  run("flatpak-builder", ["--user", "--force-clean", "--install-deps-from=flathub", `--state-dir=${out}/flatpak/state`, `--repo=${repo}`, path.join(out, "flatpak", "build"), path.join(files, `${ID}.yml`)]);
  run("flatpak", ["build-bundle", repo, path.join(packages, packageName(arch, "flatpak")), ID]);
}

function snap() {
  needRoot();
  const dir = path.join(out, "snap");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(root, path.join(dir, "root"), { recursive: true, verbatimSymlinks: true });
  copyFileSync(path.join(desktop, "assets", "icon-512.png"), path.join(dir, "icon-512.png"));
  writeFileSync(path.join(dir, "snapcraft.yaml"), readFileSync(path.join(files, "snapcraft.yaml"), "utf8").replaceAll("@VERSION@", version));
  // It writes only below the folder it runs in.
  const file = packageName(arch, "snap");
  run("snapcraft", ["pack", "--destructive-mode", "--output", file], { cwd: dir });
  copyFileSync(path.join(dir, file), path.join(packages, file));
}

/** The folder makepkg runs in, with the .deb beside its PKGBUILD. */
function aur() {
  const dir = path.join(out, "aur");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeAur(dir, version, packages);
  copyFileSync(path.join(packages, packageName(arch, "deb")), path.join(dir, packageName(arch, "deb")));
  console.log(dir);
}

const more = { flatpak, snap, aur };
const [what] = process.argv.slice(2);
mkdirSync(packages, { recursive: true });
if (what) {
  if (!more[what]) throw new Error(`There is no ${what} package: ${Object.keys(more).join(", ")}, or none for the others.`);
  more[what]();
} else {
  await makeRoot();
  tar();
  deb();
  rpm();
  await appImage();
}
