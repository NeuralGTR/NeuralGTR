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
 * - rpm: `repodata/<file>` → the release file `rpm-repodata_<file>`; `<file>.rpm` → that `.rpm`.
 */

import type { Release } from "./changelog";

export type RepoAnswer = { kind: "redirect"; url: string } | { kind: "not-found" };

/** One path segment of a file name a release can hold: no slashes, dots-only or empty names. */
const NAME = /^(?!\.+$)[A-Za-z0-9._+-]+$/;

/** The release file a repository path is, or null when the path isn't one. */
function releaseFile(repo: string, path: string[]): string | null {
  if (!path.every((p) => NAME.test(p))) return null;
  if (repo === "apt") {
    if (path[0] === "dists" && path[1] === "stable" && path.length > 2) return `apt-${path.slice(2).join("_")}`;
    if (path.length === 5 && path.slice(0, 4).join("/") === "pool/main/n/neuralgtr" && path[4].endsWith(".deb")) return path[4];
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

/** Where `/linux/<repo>/<path>` sends apt or dnf: a file of the latest stable release with that repository, else not found. */
export function linuxRepoAnswer(releases: Release[], repo: string, path: string[]): RepoAnswer {
  const name = releaseFile(repo, path);
  const has = (r: Release, file: string) => r.assets.find((a) => a.name === file);
  const release = releases.find((r) => !r.prerelease && has(r, INDEX[repo]));
  const url = name && release ? has(release, name)?.url : undefined;
  return url ? { kind: "redirect", url } : { kind: "not-found" };
}
