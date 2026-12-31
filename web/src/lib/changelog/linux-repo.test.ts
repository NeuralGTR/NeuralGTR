import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { linuxRepoAnswer } from "./linux-repo";

/**
 * The Linux repositories (lib/changelog/linux-repo.ts): each repository path is a redirect to that file of the latest
 * stable release that has the repository, and nothing else is ever handed out.
 */
const RELEASES = parseReleases(RELEASES_REPLY);
const at = (version: string) => `https://github.com/NeuralGTR/NeuralGTR/releases/download/v${version}/`;
const has = (version: string, names: string[]) => ({ ...RELEASES.find((r) => r.tag === "v0.2.0")!, tag: `v${version}`, assets: names.map((name) => ({ name, url: `${at(version)}${name}` })) });
const files = (version: string, before: string) => [`${before}-apt-InRelease`, `${before}-apt-main_binary-amd64_Packages.gz`, `${before}-rpm-repodata_repomd.xml`, `NeuralGTR-${version}-linux-x86_64.deb`, `NeuralGTR-${version}-linux-x86_64.rpm`];
const first = [has("0.7.0", files("0.7.0", "native")), ...RELEASES];
const next = [has("0.7.1", [...files("0.7.1", "desktop"), "neuralgtr-native_0.7.1_all.deb", "NeuralGTR-latest.json"]), ...first];
const asks = (releases: typeof RELEASES, app: string, path: string) => linuxRepoAnswer(releases, app, path.split("/"));

describe("linuxRepoAnswer", () => {
  // A copy of 0.7.0 asks at /linux/native: it gets the same lists, whose paths have the new name, and the package that leads there.
  it.each(["desktop", "native"])("/linux/%s has the newest release's", (app) => {
    for (const [path, name] of [
      ["apt/dists/stable/InRelease", "desktop-apt-InRelease"],
      ["apt/dists/stable/main/binary-amd64/Packages.gz", "desktop-apt-main_binary-amd64_Packages.gz"],
      ["apt/pool/main/n/neuralgtr-desktop/NeuralGTR-0.7.1-linux-x86_64.deb", "NeuralGTR-0.7.1-linux-x86_64.deb"],
      ["apt/pool/main/n/neuralgtr-desktop/neuralgtr-native_0.7.1_all.deb", "neuralgtr-native_0.7.1_all.deb"],
      ["rpm/repodata/repomd.xml", "desktop-rpm-repodata_repomd.xml"],
      ["rpm/NeuralGTR-0.7.1-linux-x86_64.rpm", "NeuralGTR-0.7.1-linux-x86_64.rpm"],
    ])
      expect(asks(next, app, path), path).toEqual({ kind: "redirect", url: `${at("0.7.1")}${name}` });
  });

  it("still has 0.7.0's while that is the newest, and past a later release without a repository", () => {
    for (const releases of [first, [has("0.7.1", ["NeuralGTR-0.7.1-linux-x86_64.deb"]), ...first]]) {
      expect(asks(releases, "native", "apt/dists/stable/InRelease")).toEqual({ kind: "redirect", url: `${at("0.7.0")}native-apt-InRelease` });
      expect(asks(releases, "native", "apt/pool/main/n/neuralgtr-native/NeuralGTR-0.7.0-linux-x86_64.deb")).toEqual({ kind: "redirect", url: `${at("0.7.0")}NeuralGTR-0.7.0-linux-x86_64.deb` });
    }
  });

  it.each([
    // a release file that isn't part of the repository, or a path outside its layout
    ["desktop", "apt/pool/main/n/neuralgtr-desktop/NeuralGTR-latest.json"],
    ["desktop", "apt/dists/unstable/InRelease"],
    ["desktop", "apt/dists/stable/main/binary-arm64/Packages.gz"],
    ["desktop", "rpm/NeuralGTR-0.7.1-linux-x86_64.deb"],
    ["desktop", "rpm/repodata/../InRelease"],
    ["desktop", "yum/repodata/repomd.xml"],
    ["desktop", "yum"],
    ["desktop", "constructor/x"],
    ["other", "apt/dists/stable/InRelease"],
    ["apt", "dists/stable/InRelease"],
  ])("%s %s is not found", (app, path) => expect(asks(next, app, path)).toEqual({ kind: "not-found" }));

  it("has nothing while no stable release has a repository", () => {
    expect(asks(RELEASES, "desktop", "apt/dists/stable/InRelease")).toEqual({ kind: "not-found" });
    expect(asks([{ ...next[0], prerelease: true }], "desktop", "apt/dists/stable/InRelease")).toEqual({ kind: "not-found" });
  });
});
