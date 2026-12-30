import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { linuxRepoAnswer } from "./linux-repo";

/**
 * The Linux repositories (lib/changelog/linux-repo.ts): each repository path is a redirect to that file of the latest
 * stable release (v0.2.0 in the fixture), and nothing else is ever handed out.
 */
const DL = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.2.0/";
const NAMES = ["apt-InRelease", "apt-main_binary-amd64_Packages.gz", "neuralgtr_0.2.0_amd64.deb", "rpm-repodata_repomd.xml", "neuralgtr-0.2.0-1.x86_64.rpm"];
const RELEASES = parseReleases(RELEASES_REPLY).map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...NAMES.map((name) => ({ name, url: `${DL}${name}` }))] } : r));

describe("linuxRepoAnswer", () => {
  it.each([
    ["apt", "dists/stable/InRelease", "apt-InRelease"],
    ["apt", "dists/stable/main/binary-amd64/Packages.gz", "apt-main_binary-amd64_Packages.gz"],
    ["apt", "pool/main/n/neuralgtr/neuralgtr_0.2.0_amd64.deb", "neuralgtr_0.2.0_amd64.deb"],
    ["rpm", "repodata/repomd.xml", "rpm-repodata_repomd.xml"],
    ["rpm", "neuralgtr-0.2.0-1.x86_64.rpm", "neuralgtr-0.2.0-1.x86_64.rpm"],
  ])("%s %s", (repo, path, name) => expect(linuxRepoAnswer(RELEASES, repo, path.split("/"))).toEqual({ kind: "redirect", url: `${DL}${name}` }));

  it.each([
    // a release file that isn't part of the repository, or a path outside its layout
    ["apt", "pool/main/n/neuralgtr/RELEASES-x64"],
    ["apt", "dists/unstable/InRelease"],
    ["rpm", "neuralgtr_0.2.0_amd64.deb"],
    ["rpm", "repodata/../InRelease"],
    ["apt", "dists/stable/main/binary-arm64/Packages.gz"],
    ["yum", "repodata/repomd.xml"],
  ])("%s %s is not found", (repo, path) => expect(linuxRepoAnswer(RELEASES, repo, path.split("/"))).toEqual({ kind: "not-found" }));

  it("stays at the last release that has the repository once later ones don't", () => {
    const later = [{ ...RELEASES.find((r) => r.tag === "v0.2.0")!, tag: "v0.9.0", assets: [{ name: "NeuralGTR-0.9.0-linux-x86_64.deb", url: `${DL}x` }] }, ...RELEASES];
    for (const [repo, path] of [["apt", "dists/stable/InRelease"], ["apt", "pool/main/n/neuralgtr/neuralgtr_0.2.0_amd64.deb"], ["rpm", "repodata/repomd.xml"], ["rpm", "neuralgtr-0.2.0-1.x86_64.rpm"]])
      expect(linuxRepoAnswer(later, repo, path.split("/")), path).toEqual(linuxRepoAnswer(RELEASES, repo, path.split("/")));
  });

  describe("today's app's own", () => {
    const at = (version: string) => `https://github.com/NeuralGTR/NeuralGTR/releases/download/v${version}/`;
    const has = (version: string, names: string[]) => ({ ...RELEASES.find((r) => r.tag === "v0.2.0")!, tag: `v${version}`, assets: names.map((name) => ({ name, url: `${at(version)}${name}` })) });
    const files = (version: string, before: string) => [`${before}-apt-InRelease`, `${before}-apt-main_binary-amd64_Packages.gz`, `${before}-rpm-repodata_repomd.xml`, `NeuralGTR-${version}-linux-x86_64.deb`, `NeuralGTR-${version}-linux-x86_64.rpm`];
    const first = [has("0.7.0", files("0.7.0", "native")), ...RELEASES];
    const next = [has("0.7.1", [...files("0.7.1", "desktop"), "neuralgtr-native_0.7.1_all.deb"]), ...first];
    const asks = (releases: typeof RELEASES, repo: string, path: string) => linuxRepoAnswer(releases, repo, path.split("/"));

    // A copy of 0.7.0 asks at /linux/native: it gets the same lists, whose paths have the new name, and the package that leads there.
    it.each(["desktop", "native"])("/linux/%s has the newest release's", (repo) => {
      for (const [path, name] of [
        ["apt/dists/stable/InRelease", "desktop-apt-InRelease"],
        ["apt/dists/stable/main/binary-amd64/Packages.gz", "desktop-apt-main_binary-amd64_Packages.gz"],
        ["apt/pool/main/n/neuralgtr-desktop/NeuralGTR-0.7.1-linux-x86_64.deb", "NeuralGTR-0.7.1-linux-x86_64.deb"],
        ["apt/pool/main/n/neuralgtr-desktop/neuralgtr-native_0.7.1_all.deb", "neuralgtr-native_0.7.1_all.deb"],
        ["rpm/repodata/repomd.xml", "desktop-rpm-repodata_repomd.xml"],
        ["rpm/NeuralGTR-0.7.1-linux-x86_64.rpm", "NeuralGTR-0.7.1-linux-x86_64.rpm"],
      ])
        expect(asks(next, repo, path), path).toEqual({ kind: "redirect", url: `${at("0.7.1")}${name}` });
    });

    it("still has 0.7.0's while that is the newest", () => {
      expect(asks(first, "native", "apt/dists/stable/InRelease")).toEqual({ kind: "redirect", url: `${at("0.7.0")}native-apt-InRelease` });
      expect(asks(first, "native", "apt/pool/main/n/neuralgtr-native/NeuralGTR-0.7.0-linux-x86_64.deb")).toEqual({ kind: "redirect", url: `${at("0.7.0")}NeuralGTR-0.7.0-linux-x86_64.deb` });
    });

    it("never gives one app's list for the other's, nor anything while no release has it", () => {
      expect(asks(next, "apt", "dists/stable/InRelease")).toEqual({ kind: "redirect", url: `${DL}apt-InRelease` });
      for (const repo of ["desktop", "native"]) {
        expect(asks(next, repo, "apt/pool/main/n/neuralgtr/neuralgtr_0.2.0_amd64.deb")).toEqual({ kind: "not-found" });
        expect(asks(RELEASES, repo, "apt/dists/stable/InRelease")).toEqual({ kind: "not-found" });
        expect(asks(next, repo, "yum")).toEqual({ kind: "not-found" });
      }
    });
  });

  it("only the latest stable release", () => {
    expect(linuxRepoAnswer(RELEASES.filter((r) => r.prerelease), "apt", ["dists", "stable", "InRelease"])).toEqual({ kind: "not-found" });
  });
});
