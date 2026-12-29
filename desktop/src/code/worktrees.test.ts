import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { projectPolicy, seatbeltProfile } from "./rules";
import { createWorktree, finishTaskWorktree, mergeHelper, mergeRefusal, mergeWorktree, removeWorktree, worktreeBranch, worktreeStatus, type WorktreeStatus } from "./worktrees";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });

let main: { root: string; network: boolean };
let dir: string;
beforeEach(() => {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-wt-")));
  const root = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  sh(root, "config", "user.email", "t@example.com");
  sh(root, "config", "user.name", "T");
  // The developer's own signing setup must not leak into the test (the sandbox can't read their keys).
  sh(root, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  sh(root, "add", "-A");
  sh(root, "commit", "-qm", "first");
  main = { root, network: false };
  dir = path.join(base, "worktrees", "s1");
});

describe("worktree contracts", () => {
  it("names branches under ngtr/", () => {
    expect([worktreeBranch("Fix the Login bug!"), worktreeBranch("  a1b2  ")]).toEqual(["ngtr/fix-the-login-bug", "ngtr/a1b2"]);
    expect(() => worktreeBranch("!!!")).toThrow(/name/);
  });

  const ok: WorktreeStatus = { branch: "ngtr/x", baseBranch: "main", ahead: 2, changed: 0, mainChanged: 0, mainBranch: "main" };
  it.each<[string, Partial<WorktreeStatus>, RegExp | null]>([
    ["ready", {}, null],
    ["uncommitted in the worktree", { changed: 1 }, /1 uncommitted change\b/],
    ["nothing to merge", { ahead: 0 }, /Nothing to merge/],
    ["project on another branch", { mainBranch: "dev" }, /on dev, not main/],
    ["project folder not clean", { mainChanged: 3 }, /uncommitted changes/],
  ])("merge refusal: %s", (_name, change, refusal) => {
    const r = mergeRefusal({ ...ok, ...change });
    if (refusal) expect(r).toMatch(refusal);
    else expect(r).toBeNull();
  });

  it("lets a worktree's commands write the repository's git folder, and nothing else extra", () => {
    const p = seatbeltProfile(projectPolicy({ root: "/w/s1", home: "/h", tmp: [], network: false, write: ["/r/.git"] }));
    expect(p).toContain('(subpath "/w/s1") (subpath "/r/.git")');
    expect(seatbeltProfile(projectPolicy({ root: "/w/s1", home: "/h", tmp: [], network: false }))).not.toContain("/r/.git");
  });
});

describe("worktree lifecycle (real git)", () => {
  it("makes a worktree on its own branch, merges its commits back and removes it", async () => {
    const wt = await createWorktree(main, dir, "s1");
    expect(wt).toMatchObject({ branch: "ngtr/s1", baseBranch: "main", gitCommonDir: path.join(main.root, ".git") });
    expect(readFileSync(path.join(wt.root, "a.txt"), "utf8")).toBe("one\n");
    const session = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };

    writeFileSync(path.join(wt.root, "b.txt"), "two\n");
    expect(await worktreeStatus(main, session)).toMatchObject({ ahead: 0, changed: 1, mainChanged: 0, mainBranch: "main" });
    await expect(mergeWorktree(main, session)).rejects.toThrow(/uncommitted/);

    sh(wt.root, "add", "-A");
    sh(wt.root, "commit", "-qm", "b");
    expect(existsSync(path.join(main.root, "b.txt"))).toBe(false);
    await mergeWorktree(main, session);
    expect(readFileSync(path.join(main.root, "b.txt"), "utf8")).toBe("two\n");
    // The project hadn't moved: a fast-forward.
    expect(sh(main.root, "rev-parse", "HEAD")).toBe(sh(main.root, "rev-parse", "ngtr/s1"));

    await removeWorktree(main, session, { deleteBranch: true, force: false });
    expect(existsSync(wt.root)).toBe(false);
    expect(sh(main.root, "branch", "--list", "ngtr/s1").trim()).toBe("");
  });

  it("removing with deleteBranch merged keeps a branch with work nowhere else, and deletes a merged one", async () => {
    const wt = await createWorktree(main, dir, "s1");
    const session = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };
    writeFileSync(path.join(wt.root, "b.txt"), "two\n");
    sh(wt.root, "add", "-A");
    sh(wt.root, "commit", "-qm", "b");
    expect(await removeWorktree(main, session, { deleteBranch: "merged", force: false })).toEqual({ branchKept: "ngtr/s1" });
    expect(existsSync(wt.root)).toBe(false);
    expect(sh(main.root, "branch", "--list", "ngtr/s1").trim()).not.toBe("");
    const again = await createWorktree(main, path.join(path.dirname(dir), "s2"), "s2");
    expect(await removeWorktree(main, { ...session, root: again.root, branch: again.branch }, { deleteBranch: "merged", force: false })).toEqual({});
    expect(sh(main.root, "branch", "--list", "ngtr/s2").trim()).toBe("");
  });

  it("ends a subagent's worktree: its work committed on its branch, the folder gone; no branch when nothing changed", async () => {
    const wt = await createWorktree(main, dir, "task-1");
    const task = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };
    writeFileSync(path.join(wt.root, "a.txt"), "changed\n");
    writeFileSync(path.join(wt.root, "new.txt"), "new\n");
    expect(await finishTaskWorktree(main, task, "Subagent: tidy")).toEqual({ branch: "ngtr/task-1", baseBranch: "main", files: ["a.txt", "new.txt"] });
    expect(existsSync(wt.root)).toBe(false);
    expect(sh(main.root, "log", "-1", "--format=%s", "ngtr/task-1").trim()).toBe("Subagent: tidy");
    // The project's own folder and branch are untouched until someone merges.
    expect(readFileSync(path.join(main.root, "a.txt"), "utf8")).toBe("one\n");
    expect(sh(main.root, "status", "--porcelain").trim()).toBe("");

    // Resumed, the subagent goes on on its own branch: its earlier work is there.
    const again = await createWorktree(main, path.join(dir, "..", "t1b"), "task-1", "ngtr/task-1");
    expect(again.branch).toBe("ngtr/task-1");
    expect(readFileSync(path.join(again.root, "new.txt"), "utf8")).toBe("new\n");
    writeFileSync(path.join(again.root, "more.txt"), "more\n");
    const more = await finishTaskWorktree(main, { root: again.root, network: false, gitCommonDir: again.gitCommonDir, branch: again.branch, baseBranch: again.baseBranch }, "Subagent: more");
    expect(more.files).toEqual(["a.txt", "more.txt", "new.txt"]);

    const idle = await createWorktree(main, path.join(dir, "..", "t2"), "task-2");
    const r = await finishTaskWorktree(main, { root: idle.root, network: false, gitCommonDir: idle.gitCommonDir, branch: idle.branch, baseBranch: idle.baseBranch }, "x");
    expect(r.files).toEqual([]);
    expect(sh(main.root, "branch", "--list", "ngtr/task-2").trim()).toBe("");
  });

  it("merges a helper's work: what it left uncommitted is committed on its branch first, and its worktree stays", async () => {
    const wt = await createWorktree(main, dir, "helper-1");
    const helper = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };
    await expect(mergeHelper(main, helper, "Helper: nothing")).rejects.toThrow(/Nothing to merge/);
    writeFileSync(path.join(wt.root, "b.txt"), "from the helper\n");
    await mergeHelper(main, helper, "Helper: add b");
    expect(readFileSync(path.join(main.root, "b.txt"), "utf8")).toBe("from the helper\n");
    expect(sh(main.root, "log", "-1", "--format=%s", "main").trim()).toBe("Helper: add b");
    expect(existsSync(wt.root)).toBe(true);
    // The lead's folder must be clean, as for any merge: its own edits are never mixed into a merge.
    writeFileSync(path.join(wt.root, "b.txt"), "again\n");
    writeFileSync(path.join(main.root, "a.txt"), "lead's edit\n");
    await expect(mergeHelper(main, helper, "Helper: again")).rejects.toThrow(/uncommitted changes/);
  });

  it("makes a merge commit when the project moved on", async () => {
    const wt = await createWorktree(main, dir, "s1");
    const session = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };
    writeFileSync(path.join(wt.root, "b.txt"), "two\n");
    sh(wt.root, "add", "-A");
    sh(wt.root, "commit", "-qm", "b");
    writeFileSync(path.join(main.root, "c.txt"), "three\n");
    sh(main.root, "add", "-A");
    sh(main.root, "commit", "-qm", "c");
    await mergeWorktree(main, session);
    expect(sh(main.root, "log", "-1", "--format=%P").trim().split(" ")).toHaveLength(2);
    expect(existsSync(path.join(main.root, "b.txt"))).toBe(true);
  });

  it("undoes a conflicting merge and names the files", async () => {
    const wt = await createWorktree(main, dir, "s1");
    const session = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch, baseBranch: wt.baseBranch };
    writeFileSync(path.join(wt.root, "a.txt"), "theirs\n");
    sh(wt.root, "commit", "-qam", "theirs");
    writeFileSync(path.join(main.root, "a.txt"), "ours\n");
    sh(main.root, "commit", "-qam", "ours");
    await expect(mergeWorktree(main, session)).rejects.toThrow(/conflicts with main in a\.txt/);
    expect(sh(main.root, "status", "--porcelain").trim()).toBe("");
    expect(readFileSync(path.join(main.root, "a.txt"), "utf8")).toBe("ours\n");
  });

  it("refuses a folder that isn't a repository, and keeps a worktree with uncommitted changes unless forced", async () => {
    const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-plain-")));
    await expect(createWorktree({ root: plain, network: false }, path.join(plain, "..", "x"), "s")).rejects.toThrow(/isn't a git repository/);
    const wt = await createWorktree(main, dir, "s1");
    const session = { root: wt.root, network: false, gitCommonDir: wt.gitCommonDir, branch: wt.branch };
    writeFileSync(path.join(wt.root, "a.txt"), "edited\n");
    await expect(removeWorktree(main, session, { deleteBranch: false, force: false })).rejects.toThrow(/uncommitted/);
    await removeWorktree(main, session, { deleteBranch: false, force: true });
    expect(existsSync(wt.root)).toBe(false);
    expect(sh(main.root, "branch", "--list", "ngtr/s1").trim()).toBe("ngtr/s1");
  });
});
