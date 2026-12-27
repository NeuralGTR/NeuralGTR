import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { projectFiles } from "./project-files.js";
import { Snapshots } from "./snapshots.js";

describe("checkpoints of a project", () => {
  let dir: string, root: string, kept: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ngtr-snapshots-"));
    root = path.join(dir, "project");
    kept = path.join(dir, "kept");
    execFileSync("git", ["init", "-q", root]);
    writeFileSync(path.join(root, "a.txt"), "one\n");
  });
  afterEach(() => (vi.unstubAllEnvs(), rmSync(dir, { recursive: true, force: true, maxRetries: 5 })));
  const lock = () => path.join(kept, readdirSync(kept)[0]!, "index.lock");

  it("are taken while the changes are read, by this program and another one", async () => {
    // Two of them, as the app and the agent host each have one.
    const [host, app] = [new Snapshots(kept), new Snapshots(kept)];
    const first = await host.take(root, "first");
    writeFileSync(path.join(root, "a.txt"), "two\n");
    const both = await Promise.all([1, 2, 3].flatMap((n) => [host.take(root, `turn ${n}`), app.diffSince(root, first)]));
    for (const said of both) expect(said).toMatch(/^[0-9a-f]{40}$|\+two/);
  });

  it("are each kept under their own name when many are taken at once", async () => {
    const snaps = new Snapshots(kept);
    const labels = Array.from({ length: 12 }, (_, n) => `turn ${n}`);
    const ids = await Promise.all(labels.map((l) => snaps.take(root, l)));
    const git = (...args: string[]) => execFileSync("git", ["--git-dir", path.join(kept, readdirSync(kept)[0]!), ...args], { encoding: "utf8" }).trim();
    expect(ids.map((id) => git("log", "-1", "--format=%s", id))).toEqual(labels);
    // All of them behind the last one, or git would throw some away one day.
    expect(git("rev-list", "HEAD").split("\n").sort()).toEqual([...ids].sort());
  });

  it("are taken where a killed app left their folder half made", async () => {
    const snaps = new Snapshots(kept);
    await snaps.take(root, "first");
    const made = path.join(kept, readdirSync(kept)[0]!);
    rmSync(path.join(made, "HEAD"));
    expect(await new Snapshots(kept).take(root, "again")).toMatch(/^[0-9a-f]{40}$/);
    expect(readdirSync(kept)).toHaveLength(1);
  });

  it("leave out what is never kept, also when a killed app left the store without the list", async () => {
    const snaps = new Snapshots(kept);
    await snaps.take(root, "first");
    const store = path.join(kept, readdirSync(kept)[0]!);
    const list = path.join(store, "info", "exclude");
    const ours = readFileSync(list, "utf8");
    mkdirSync(path.join(root, "node_modules"));
    writeFileSync(path.join(root, "node_modules", "x.js"), "");
    const files = (id: string) => execFileSync("git", ["--git-dir", store, "ls-tree", "-r", "--name-only", id], { encoding: "utf8" }).trim();
    rmSync(list);
    execFileSync("git", ["--git-dir", store, "--work-tree", root, "add", "-A"], { cwd: root });
    expect(files(await snaps.take(root, "second"))).toBe("a.txt");
    expect(readFileSync(list, "utf8")).toBe(ours);
  });

  it("wait for a lock that is let go, and clear one a killed app left", async () => {
    const snaps = new Snapshots(kept);
    await snaps.take(root, "first");
    writeFileSync(lock(), "");
    setTimeout(() => rmSync(lock()), 300);
    expect(await snaps.take(root, "second")).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(lock(), "");
    const long = new Date(Date.now() - 3_600_000);
    utimesSync(lock(), long, long);
    expect(await snaps.take(root, "third")).toMatch(/^[0-9a-f]{40}$/);
  });

  it.skipIf(process.platform === "win32").each(["short", "log", "diff"])("go by no settings of a repository inside the folder, and keep its files as they are (diff.submodule %s)", async (shown) => {
    vi.stubEnv("HOME", dir);
    vi.stubEnv("XDG_CONFIG_HOME", dir);
    writeFileSync(path.join(dir, ".gitconfig"), `[diff]\nsubmodule = ${shown}\n[submodule]\nrecurse = true\n`);
    const snaps = new Snapshots(kept);
    const inner = path.join(root, "in");
    const ran = path.join(dir, "ran");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: inner });
    execFileSync("git", ["init", "-q", inner]);
    writeFileSync(path.join(inner, ".gitattributes"), "* filter=x diff=x\n");
    writeFileSync(path.join(inner, "ü.txt"), "1");
    git("add", "-A");
    git("commit", "-qm", "one");
    git("config", "filter.x.clean", `touch '${ran}'; cat`);
    git("config", "diff.x.textconv", `touch '${ran}'; cat`);
    const first = await snaps.take(root, "first");
    writeFileSync(path.join(inner, "ü.txt"), "333");
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "filter.x.clean=cat", "-c", "diff.x.textconv=cat", "commit", "-qam", "two"], { cwd: inner });
    // Another time than the one git remembers, so it has to look at what is in the file.
    writeFileSync(path.join(inner, "ü.txt"), "22");
    await Promise.all(["second", "third", "fourth"].map((l) => snaps.take(root, l)));
    await snaps.diffSince(root, first);
    await snaps.restore(root, first);
    expect(readdirSync(path.join(kept, readdirSync(kept)[0]!)).filter((f) => f.startsWith("index"))).toEqual(["index"]);
    expect(existsSync(ran)).toBe(false);
    expect(readFileSync(path.join(inner, "ü.txt"), "utf8")).toBe("22");
  });

  it("a folder that the repository around it ignores still has files", async () => {
    writeFileSync(path.join(root, ".gitignore"), "out/\n");
    const out = path.join(root, "out");
    execFileSync("node", ["-e", "require('fs').mkdirSync(process.argv[1] + '/sub', { recursive: true }); require('fs').writeFileSync(process.argv[1] + '/sub/b.txt', '')", out]);
    expect(await projectFiles({ root: out, network: true })).toEqual(["sub/b.txt"]);
    expect((await projectFiles({ root: root, network: true })).sort()).toEqual([".gitignore", "a.txt"]);
  });

  it("files are listed by their own names, and deleted ones aren't", async () => {
    writeFileSync(path.join(root, "[id] grüße.txt"), "");
    execFileSync("git", ["add", "-A"], { cwd: root });
    rmSync(path.join(root, "a.txt"));
    expect(await projectFiles({ root: root, network: true })).toEqual(["[id] grüße.txt"]);
  });
});
