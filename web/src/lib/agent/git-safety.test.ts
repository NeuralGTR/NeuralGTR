import { describe, expect, it } from "vitest";

import { riskyGit } from "./git-safety";
import { needsApproval } from "./tools";

// The contract: git commands that throw work away or rewrite history are found wherever they sit in a line, and
// everyday git (status, diff, commit, a plain push, switching branches) is left alone.
describe("riskyGit", () => {
  it.each([
    "git push --force",
    "git push -f origin main",
    "git push --force-with-lease",
    "git push origin +main",
    "git push origin :old-branch",
    "git push --delete origin old",
    "git push --no-verify",
    "git reset --hard HEAD~1",
    "git clean -fd",
    "git clean -xdf",
    "git rebase main",
    "git rebase -i HEAD~3",
    "git commit --amend --no-edit",
    "git commit --no-verify -m wip",
    "git commit -nm wip",
    "git branch -D feature",
    "git branch --delete --force feature",
    "git checkout -- src/app.ts",
    "git checkout .",
    "git checkout -f main",
    "git restore src/app.ts",
    "git restore --staged --worktree src/app.ts",
    "git switch --discard-changes main",
    "git stash drop",
    "git stash clear",
    "git filter-branch --tree-filter x HEAD",
    "git reflog expire --expire=now --all",
    "git gc --prune=now",
    "git tag -d v1.0.0",
    // Wherever it sits: after cd, inside bash -c, with git's own options first, by full path.
    "cd web && git push -f",
    "npm test; git reset --hard",
    "bash -c 'git push --force'",
    "git -C ../other -c core.editor=true rebase main",
    "/usr/bin/git clean -f",
  ])("asks about %s", (line) => {
    expect(riskyGit(line)).toEqual(expect.any(String));
    // In every mode, and whatever the allow rules say.
    for (const mode of ["ask", "auto-edit", "full-auto"] as const) expect(needsApproval("run_command", { command: line }, mode, { allowed: true })).toBe(true);
  });

  it.each([
    "git status",
    "git diff --stat",
    "git log --oneline -n 20",
    "git add -A",
    "git commit -m 'Fix the parser'",
    "git commit -am wip",
    "git push",
    "git push -u origin feature",
    "git pull --rebase=false",
    "git fetch --prune",
    "git switch -c feature",
    "git checkout main",
    "git checkout -b feature",
    "git restore --staged src/app.ts",
    "git rebase --abort",
    "git branch -d merged-branch",
    "git stash",
    "git stash pop",
    "git merge feature",
    "git tag -a v1.0.0 -m release",
    "gh pr create --title x --body y",
    "npm run gitlint --force",
  ])("leaves %s to the mode", (line) => {
    expect(riskyGit(line)).toBeNull();
    expect(needsApproval("run_command", { command: line }, "full-auto", {})).toBe(false);
  });
});
