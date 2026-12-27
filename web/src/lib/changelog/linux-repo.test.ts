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

  describe("the native app's own", () => {
    const NATIVE = ["native-apt-InRelease", "native-apt-main_binary-amd64_Packages.gz", "native-rpm-repodata_repomd.xml", "NeuralGTR-0.9.0-linux-x86_64.deb", "NeuralGTR-0.9.0-linux-x86_64.rpm"];
    const at = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.9.0/";
    const both = [{ ...RELEASES.find((r) => r.tag === "v0.2.0")!, tag: "v0.9.0", assets: NATIVE.map((name) => ({ name, url: `${at}${name}` })) }, ...RELEASES];

    it.each([
      ["apt/dists/stable/InRelease", "native-apt-InRelease"],
      ["apt/dists/stable/main/binary-amd64/Packages.gz", "native-apt-main_binary-amd64_Packages.gz"],
      ["apt/pool/main/n/neuralgtr-native/NeuralGTR-0.9.0-linux-x86_64.deb", "NeuralGTR-0.9.0-linux-x86_64.deb"],
      ["rpm/repodata/repomd.xml", "native-rpm-repodata_repomd.xml"],
      ["rpm/NeuralGTR-0.9.0-linux-x86_64.rpm", "NeuralGTR-0.9.0-linux-x86_64.rpm"],
    ])("%s", (path, name) => expect(linuxRepoAnswer(both, "native", path.split("/"))).toEqual({ kind: "redirect", url: `${at}${name}` }));

    it("never gives one app's list for the other's, nor anything while no release has it", () => {
      expect(linuxRepoAnswer(both, "apt", ["dists", "stable", "InRelease"])).toEqual({ kind: "redirect", url: `${DL}apt-InRelease` });
      expect(linuxRepoAnswer(both, "native", "apt/pool/main/n/neuralgtr/neuralgtr_0.2.0_amd64.deb".split("/"))).toEqual({ kind: "not-found" });
      expect(linuxRepoAnswer(RELEASES, "native", ["apt", "dists", "stable", "InRelease"])).toEqual({ kind: "not-found" });
      expect(linuxRepoAnswer(both, "native", ["yum"])).toEqual({ kind: "not-found" });
    });
  });

  it("only the latest stable release", () => {
    expect(linuxRepoAnswer(RELEASES.filter((r) => r.prerelease), "apt", ["dists", "stable", "InRelease"])).toEqual({ kind: "not-found" });
  });
});
