/**
 * Whether a folder that came over is a git worktree of a project here. The user's rules and approvals for a project hold in its worktrees
 * too (web/src/lib/agent/policy.ts), so another folder that passed for one would run under them without a question.
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { SCRATCH_DIR, isInside } from "../code/rules.js";

const real = (f: string): string => realpathSync.native(f);

/** The git folder that a checkout's `.git` is or names. */
function gitFolder(dotGit: string): string {
  if (statSync(dotGit).isDirectory()) return real(dotGit);
  const named = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, "utf8"))?.[1].trim();
  if (!named) throw new Error("not a checkout");
  return real(path.resolve(path.dirname(dotGit), named));
}

/** What all worktrees of a repository share. */
function common(folder: string): string {
  const file = path.join(folder, "commondir");
  return existsSync(file) ? real(path.resolve(folder, readFileSync(file, "utf8").trim())) : folder;
}

/** A project may be a folder inside its repository. */
function repositoryOf(root: string): string {
  for (let at = real(root); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return common(gitFolder(path.join(at, ".git")));
    if (path.dirname(at) === at) throw new Error("not in a repository");
  }
}

/** Its real folder and the repository's git folder; null unless it lies where the app makes them and git knows it by this very place. */
export function worktreeAt(root: string, project: string): { root: string; gitCommonDir: string } | null {
  try {
    const at = real(root);
    if (!isInside(real(path.join(os.homedir(), SCRATCH_DIR, ".worktrees")), at)) return null;
    const dotGit = path.join(at, ".git");
    const own = gitFolder(dotGit);
    const gitCommonDir = repositoryOf(project);
    // Both ways: the folder names git's entry for it, and that entry, which only who can write to the repository makes, names the folder.
    if (path.dirname(own) !== path.join(gitCommonDir, "worktrees")) return null;
    const back = path.resolve(own, readFileSync(path.join(own, "gitdir"), "utf8").trim());
    return real(back) === real(dotGit) ? { root: at, gitCommonDir } : null;
  } catch {
    return null;
  }
}
