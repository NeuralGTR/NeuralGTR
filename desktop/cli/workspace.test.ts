import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { desktopDataDir, desktopWorkspace } from "./workspace";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A desktop data folder with these Code projects and kept contexts, as the app and its agent host write them. */
function appData(projects: unknown, workspaces?: unknown): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-ws-"));
  dirs.push(dir);
  writeFileSync(path.join(dir, "code-projects.json"), JSON.stringify(projects));
  if (workspaces !== undefined) writeFileSync(path.join(dir, "code-workspaces.json"), JSON.stringify(workspaces));
  return dir;
}

const site = { name: "Site", instructions: "Use British spelling.", memories: ["Deploys on Fridays"] };

describe("the project linked to ngtr's folder", () => {
  it.each([
    ["the folder the app knows", "/work/site", site],
    ["the same folder written another way", "/work/site/", site],
    ["a folder the app doesn't know", "/work/other", undefined],
    ["a folder the app knows but isn't linked", "/work/blog", undefined],
  ])("%s", (_, root, expected) => {
    const dir = appData(
      [
        { id: "p1", root: "/work/site", name: "site" },
        { id: "p2", root: "/work/blog", name: "blog" },
        { id: "wt", root: "/work/site", name: "site", worktreeOf: "p1" },
      ],
      { p1: site },
    );
    expect(desktopWorkspace(dir, root)).toEqual(expected);
  });

  it("takes the folder, not a worktree of it listed first", () => {
    const dir = appData(
      [
        { id: "wt", root: "/work/site", name: "site", worktreeOf: "p1" },
        { id: "p1", root: "/work/site", name: "site" },
      ],
      { wt: { ...site, name: "Wrong" }, p1: site },
    );
    expect(desktopWorkspace(dir, "/work/site")).toEqual(site);
  });

  it.each([
    ["no desktop app", null, undefined],
    ["nothing kept yet", [{ id: "p1", root: "/work/site" }], undefined],
    ["a broken file", "not json", "{"],
  ])("gives nothing with %s", (_, projects, workspaces) => {
    const dir = projects === null ? mkdtempSync(path.join(os.tmpdir(), "ngtr-ws-")) : appData(projects, workspaces);
    if (projects === null) dirs.push(dir);
    expect(desktopWorkspace(dir, "/work/site")).toBeUndefined();
  });

  it("reads today's app, not one from before that is there too", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "ngtr-home-"));
    dirs.push(home);
    for (const name of ["HOME", "XDG_CONFIG_HOME", "APPDATA"]) vi.stubEnv(name, home);
    const all = process.platform === "darwin" ? path.join(home, "Library", "Application Support") : home;
    try {
      expect(path.basename(desktopDataDir())).toBe("NeuralGTR Desktop");
      for (const name of ["NeuralGTR", "NeuralGTR Native", "NeuralGTR Desktop"]) {
        mkdirSync(path.join(all, name), { recursive: true });
        expect(desktopDataDir()).toBe(path.join(all, name));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("cuts what it reads to what a turn takes", () => {
    const dir = appData([{ id: "p1", root: "/work/site" }], { p1: { name: "Site", instructions: "x".repeat(20_000), memories: Array(100).fill("m") } });
    const w = desktopWorkspace(dir, "/work/site")!;
    expect(w.instructions.length).toBe(8_000);
    expect(w.memories.length).toBe(40);
  });
});
