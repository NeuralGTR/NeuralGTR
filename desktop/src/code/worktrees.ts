/**
 * Per-session git worktrees (docs/product/desktop.md#worktrees): a Code session can work in its own checkout of
 * the project, on its own branch, so sessions running at once don't edit the same files. The branch is merged
 * back into the project when you're happy with it, or thrown away.
 *
 * Every git call runs in the sandbox like the agent's (tools.ts `git`). Making or removing a worktree also writes
 * its folder, which `git` is given as an extra write folder for that one call only.
 */

import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";

import { ToolError, clip } from "./rules.js";
import { git, type Project } from "./tools.js";

export interface Worktree {
  root: string;
  branch: string;
  /** The branch the project was on when the worktree was made; merges go back into it. */
  baseBranch: string;
  /** The main repository's git folder (Project.gitCommonDir). */
  gitCommonDir: string;
}

export interface WorktreeStatus {
  branch: string;
  baseBranch: string;
  /** Commits on the branch that the base branch doesn't have. */
  ahead: number;
  /** Files changed in the worktree and not committed. */
  changed: number;
  /** Uncommitted changes in the project's own folder (a merge needs it clean). */
  mainChanged: number;
  /** The branch the project's own folder is on now. */
  mainBranch: string;
}

/** The branch a session's worktree gets: `ngtr/<name>`, with a name made of letters, digits and dashes. */
export function worktreeBranch(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!slug) throw new ToolError("A worktree needs a name.");
  return `ngtr/${slug}`;
}

/** Why a merge can't run now, or null when it can. */
export function mergeRefusal(s: WorktreeStatus): string | null {
  if (s.changed) return `The session has ${s.changed} uncommitted ${s.changed === 1 ? "change" : "changes"} in its worktree. Commit them first (or ask the agent to).`;
  if (!s.ahead) return `${s.branch} has no commits that ${s.baseBranch} doesn't have yet. Nothing to merge.`;
  if (s.mainBranch !== s.baseBranch) return `The project's folder is on ${s.mainBranch}, not ${s.baseBranch}. Switch it back to ${s.baseBranch} to merge.`;
  if (s.mainChanged) return `The project's folder has uncommitted changes. Commit or put them away before merging.`;
  return null;
}

const out = (r: { stdout: string; stderr: string }) => clip((r.stderr || r.stdout).trim(), 600);

/**
 * Makes a worktree of `main` at `dir` on a new branch from what `main` has checked out now, or, with `existing`, on that
 * branch as it is (an editing subagent resumed on its earlier branch).
 */
export async function createWorktree(main: Project, dir: string, name: string, existing?: string): Promise<Worktree> {
  const head = await git(main, ["rev-parse", "--path-format=absolute", "--git-common-dir", "--abbrev-ref", "HEAD"]);
  if (head.code !== 0) {
    throw new ToolError(head.stderr.includes("not a git repository") ? "This project isn't a git repository, so a session can't get its own worktree." : out(head));
  }
  const [gitCommonDir, baseBranch] = head.stdout.trim().split("\n");
  if (!gitCommonDir || !baseBranch) throw new ToolError("git didn't say where this repository's files are.");
  if (baseBranch === "HEAD") throw new ToolError("The project's folder isn't on a branch (detached HEAD). Switch to a branch first.");
  const commit = await git(main, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (commit.code !== 0) throw new ToolError("This repository has no commits yet. Make a first commit, then start a worktree session.");
  const branch = existing ?? worktreeBranch(name);
  const parent = path.dirname(dir);
  await mkdir(parent, { recursive: true });
  const realParent = await realpath(parent);
  const root = path.join(realParent, path.basename(dir));
  const common = await realpath(gitCommonDir);
  // The git folder is usually inside the project already; not when the project is itself a linked worktree.
  const r = await git(main, existing ? ["worktree", "add", root, branch] : ["worktree", "add", "-b", branch, root, "HEAD"], 120_000, [realParent, common]);
  if (r.code !== 0) throw new ToolError(`Couldn't make the worktree: ${out(r)}`);
  return { root, branch, baseBranch, gitCommonDir: common };
}

const count = (text: string) => text.split("\n").filter((l) => l.trim()).length;

export async function worktreeStatus(main: Project, wt: Project & { branch: string; baseBranch: string }): Promise<WorktreeStatus> {
  const [ahead, changed, mainChanged, mainBranch] = await Promise.all([
    git(main, ["rev-list", "--count", `${wt.baseBranch}..${wt.branch}`]),
    git(wt, ["status", "--porcelain"]),
    git(main, ["status", "--porcelain"]),
    git(main, ["rev-parse", "--abbrev-ref", "HEAD"]),
  ]);
  for (const r of [ahead, changed, mainChanged, mainBranch]) if (r.code !== 0) throw new ToolError(out(r));
  return {
    branch: wt.branch,
    baseBranch: wt.baseBranch,
    ahead: Number(ahead.stdout.trim()) || 0,
    changed: count(changed.stdout),
    mainChanged: count(mainChanged.stdout),
    mainBranch: mainBranch.stdout.trim(),
  };
}

/**
 * Merges the worktree's branch into the base branch, in the project's own folder: a fast-forward when the base
 * hasn't moved, else a merge commit. On a conflict the merge is undone and the files are named.
 */
export async function mergeWorktree(main: Project, wt: Project & { branch: string; baseBranch: string }): Promise<{ output: string }> {
  const refusal = mergeRefusal(await worktreeStatus(main, wt));
  if (refusal) throw new ToolError(refusal);
  const r = await git(main, ["merge", "--no-edit", wt.branch], 120_000);
  if (r.code === 0) return { output: clip(r.stdout.trim() || `Merged ${wt.branch} into ${wt.baseBranch}.`) };
  const conflicts = await git(main, ["diff", "--name-only", "--diff-filter=U"]);
  await git(main, ["merge", "--abort"]);
  const files = conflicts.stdout.trim().split("\n").filter(Boolean);
  if (files.length) {
    throw new ToolError(
      `${wt.branch} conflicts with ${wt.baseBranch} in ${files.slice(0, 10).join(", ")}${files.length > 10 ? ` and ${files.length - 10} more` : ""}. Nothing was merged. Ask the agent to merge ${wt.baseBranch} into its branch and fix the conflicts, then merge again.`,
    );
  }
  // A merge commit that has to be signed: the sandbox keeps ~/.ssh and the keychains private, so git can't.
  if (/sign|gpg/i.test(r.stderr)) {
    throw new ToolError(`git couldn't sign the merge commit from the sandbox, which keeps your keys private. Nothing was merged. Merge it yourself in a terminal in the project's folder: git merge ${wt.branch}`);
  }
  throw new ToolError(`The merge failed and was undone: ${out(r)}`);
}

/**
 * Removes the worktree's folder and, with `deleteBranch`, its branch. Without `force`, git refuses when the
 * worktree has uncommitted changes, so nothing is lost by accident.
 */
export async function removeWorktree(main: Project, wt: Project & { branch: string }, o: { deleteBranch: boolean | "merged"; force: boolean }): Promise<{ branchKept?: string }> {
  const parent = await realpath(path.dirname(wt.root)).catch(() => path.dirname(wt.root));
  const r = await git(main, ["worktree", "remove", ...(o.force ? ["--force"] : []), wt.root], 60_000, [parent]);
  if (r.code !== 0) {
    // Already gone (deleted by hand): forget it in git too.
    if (/is not a working tree|No such file/i.test(r.stderr)) await git(main, ["worktree", "prune"]);
    else throw new ToolError(/modified or untracked|contains modified/i.test(r.stderr) ? "The worktree has uncommitted changes." : out(r));
  }
  if (o.deleteBranch) {
    // "merged": `branch -d`, so a branch with work nowhere else stays (and is named).
    const b = await git(main, ["branch", o.deleteBranch === "merged" ? "-d" : "-D", wt.branch]);
    if (b.code !== 0 && /not fully merged/i.test(b.stderr)) return { branchKept: wt.branch };
    if (b.code !== 0 && !/not found/i.test(b.stderr)) throw new ToolError(out(b));
  }
  return {};
}

export interface TaskResult {
  branch: string;
  baseBranch: string;
  /** Files the subagent changed, relative to the base branch. Empty: it changed nothing and the branch is gone. */
  files: string[];
}

/**
 * Ends a subagent's worktree (docs/product/desktop.md#subagents-that-edit): its changes are committed on its own
 * branch (the user approved that with the `task` call), the folder is removed, and the branch stays for the main
 * agent or the user to review and merge. A subagent that changed nothing leaves no branch behind.
 */
/**
 * Commits everything changed in a worktree on its own branch, unsigned (the sandbox keeps the user's keys private),
 * under a stand-in name when git has no identity set up. Nothing to commit is fine.
 */
async function commitAll(wt: Project & { branch: string; root: string }, message: string, whose: string): Promise<void> {
  const add = await git(wt, ["add", "-A"]);
  if (add.code !== 0) throw new ToolError(`Couldn't save the ${whose} work: ${out(add)}`);
  const staged = await git(wt, ["diff", "--cached", "--quiet"]);
  if (staged.code !== 1) return;
  let r = await git(wt, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message]);
  // No git identity set up: the branch still needs its commit, under a name that says who made it.
  if (r.code !== 0 && /user\.(name|email)|identity/i.test(r.stderr))
    r = await git(wt, ["-c", "commit.gpgsign=false", "-c", "user.name=NeuralGTR Code", "-c", "user.email=code@neuralgtr.invalid", "commit", "-q", "-m", message]);
  if (r.code !== 0) throw new ToolError(`Couldn't commit the ${whose} work on ${wt.branch}: ${out(r)}. Its folder is kept at ${wt.root}.`);
}

/**
 * Ends a subagent's worktree (docs/product/desktop.md#subagents-that-edit): its changes are committed on its own
 * branch (the user approved that with the `task` call), the folder is removed, and the branch stays for the main
 * agent or the user to review and merge. A subagent that changed nothing leaves no branch behind.
 */
export async function finishTaskWorktree(main: Project, wt: Project & { branch: string; baseBranch: string }, message: string): Promise<TaskResult> {
  await commitAll(wt, message, "subagent's");
  const diff = await git(main, ["diff", "--name-only", `${wt.baseBranch}...${wt.branch}`]);
  const files = diff.code === 0 ? diff.stdout.split("\n").filter(Boolean) : [];
  await removeWorktree(main, wt, { deleteBranch: files.length === 0, force: false });
  return { branch: wt.branch, baseBranch: wt.baseBranch, files };
}

/**
 * Merges a helper session's work into the lead's folder (docs/product/desktop.md#helper-sessions): what the helper left
 * uncommitted is committed on its branch first (the user approved the merge_helper call, which covers that commit), then
 * the branch is merged like a worktree session's. The worktree stays, so the helper can go on if asked.
 */
export async function mergeHelper(main: Project, wt: Project & { branch: string; baseBranch: string }, message: string): Promise<{ output: string }> {
  await commitAll(wt, message, "helper's");
  return mergeWorktree(main, wt);
}
