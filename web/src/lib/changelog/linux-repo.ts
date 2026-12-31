/**
 * The Linux package repositories (docs/product/desktop.md#linux-repositories): an apt repository at `/linux/apt` and a
 * dnf/yum repository at `/linux/rpm`, so the `.deb` and `.rpm` update with the system's own updates, as Chrome's and
 * VS Code's do. Nothing is stored on the website: the release job (desktop/scripts/linux-repo.mjs) writes the signed
 * metadata as files of the GitHub Release, and every path here redirects to a file of the latest stable release that has
 * the repository. One without it (docs/product/desktop-switch.md) is passed over, or every `apt update` would fail. The
 * signing key never leaves CI; apt and dnf check the metadata's signature and the packages' checksums themselves.
 *
 * - apt: `dists/stable/<path>` → the release file `apt-<path with / as _>`; `pool/main/n/neuralgtr/<file>.deb` → that
 *   `.deb`.
 * - Those are the Electron app's. Today's app has its own at `/linux/desktop/apt` and `/linux/desktop/rpm`, with `neuralgtr-desktop` in
 *   the pool's path and `desktop-` before the names of the metadata's files (docs/product/desktop-core.md#linux-repositories). 0.7.0 called
 *   all three "native" and asks at `/linux/native/`: it gets the same, so that its system's updates bring the package of the new name.
 * - rpm: `repodata/<file>` → the release file `rpm-repodata_<file>`; `<file>.rpm` → that `.rpm`.
 */

import type { Release } from "./changelog";

export type RepoAnswer = { kind: "redirect"; url: string } | { kind: "not-found" };

/** One path segment of a file name a release can hold: no slashes, dots-only or empty names. */
const NAME = /^(?!\.+$)[A-Za-z0-9._+-]+$/;

/** What the files of the app's metadata begin with, and the package in the pool: today's and 0.7.0's. */
const OWN = [{ before: "desktop-", program: "neuralgtr-desktop" }, { before: "native-", program: "neuralgtr-native" }];

/** The release file a repository path is, or null when the path isn't one. */
function releaseFile(repo: string, path: string[], program = "neuralgtr"): string | null {
  if (!path.every((p) => NAME.test(p))) return null;
  if (repo === "apt") {
    if (path[0] === "dists" && path[1] === "stable" && path.length > 2) return `apt-${path.slice(2).join("_")}`;
    if (path.length === 5 && path.slice(0, 4).join("/") === `pool/main/n/${program}` && path[4].endsWith(".deb")) return path[4];
    return null;
  }
  if (repo === "rpm") {
    if (path.length === 2 && path[0] === "repodata") return `rpm-repodata_${path[1]}`;
    if (path.length === 1 && path[0].endsWith(".rpm")) return path[0];
    return null;
  }
  return null;
}

/** What a repository begins with: a release without it has no repository. */
const INDEX: Record<string, string> = { apt: "apt-InRelease", rpm: "rpm-repodata_repomd.xml" };

/** Where `/linux/<repo>/<path>` or `/linux/desktop/<repo>/<path>` sends apt or dnf: a file of the latest stable release with that repository, else not found. */
export function linuxRepoAnswer(releases: Release[], repo: string, path: string[]): RepoAnswer {
  if (repo !== "desktop" && repo !== "native") return answer(newestWith(releases, INDEX[repo]), releaseFile(repo, path));
  const index = INDEX[path[0]];
  const release = newestWith(releases, ...OWN.map((o) => `${o.before}${index}`));
  const own = OWN.find((o) => release?.assets.some((a) => a.name === `${o.before}${index}`));
  const name = own ? releaseFile(path[0], path.slice(1), own.program) : null;
  return answer(release, name && (/^(?:apt-|rpm-repodata_)/.test(name) ? own!.before + name : name));
}

/** The latest stable release that has one of these files, a repository's index. */
const newestWith = (releases: Release[], ...indexes: string[]) => releases.find((r) => !r.prerelease && r.assets.some((a) => indexes.includes(a.name)));

function answer(release: Release | undefined, name: string | null): RepoAnswer {
  const url = release?.assets.find((a) => a.name === name)?.url;
  return url ? { kind: "redirect", url } : { kind: "not-found" };
}
