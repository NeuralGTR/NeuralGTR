/**
 * git commands that throw work away or rewrite history (docs/product/desktop.md#git-commands-that-are-always-asked):
 * a force push, `reset --hard`, `clean -f`, a rebase, `commit --amend`, skipping hooks with `--no-verify`, deleting an
 * unmerged branch, dropping a stash. NeuralGTR Code asks about these every time, in every mode and whatever the allow
 * rules say (`needsApproval` in tools.ts), the way it asks about a commit: they can't be undone from the app's
 * checkpoints, and a push reaches other people.
 *
 * The line is read with the shell parser the permission rules use (shell-parse.ts), so `cd x && git push -f`,
 * `bash -c 'git reset --hard'` and `/usr/bin/git ...` are all seen. A line the parser can't read is split on
 * whitespace and shell separators instead, which may over-ask but never misses a word.
 */

import { parseCommand, type Dialect } from "./shell-parse";

/** git's own options that come before the subcommand and take a value as the next word. */
const GLOBAL_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);

/** Short options in one word (`-fd`) count as each letter. */
const has = (args: string[], long: string[], short = ""): boolean =>
  args.some((a) => long.includes(a.split("=")[0]) || (!!short && /^-[A-Za-z]+$/.test(a) && [...a.slice(1)].some((c) => short.includes(c))));

/** Why one git invocation (its words after `git`) is risky, or null. */
function judge(words: string[]): string | null {
  let i = 0;
  while (i < words.length && words[i].startsWith("-")) i += GLOBAL_WITH_VALUE.has(words[i]) ? 2 : 1;
  const sub = words[i];
  const args = words.slice(i + 1);
  const pos = args.filter((a) => !a.startsWith("-"));
  switch (sub) {
    case "push":
      if (has(args, ["--force", "--force-with-lease", "--force-if-includes", "--mirror", "--prune"], "f")) return "a force push rewrites the remote branch";
      if (has(args, ["--delete"], "d") || pos.some((r) => r.startsWith(":"))) return "it deletes a remote branch or tag";
      if (pos.some((r) => r.startsWith("+"))) return "a +refspec force-pushes";
      if (has(args, ["--no-verify"])) return "it skips the push hooks";
      return null;
    case "reset":
      return has(args, ["--hard", "--merge", "--keep"]) ? "it throws away uncommitted changes" : null;
    case "clean":
      return has(args, ["--force"], "f") ? "clean -f deletes untracked files" : null;
    case "rebase":
      return has(args, ["--abort", "--quit"]) ? null : "a rebase rewrites commits";
    case "commit":
      if (has(args, ["--amend"])) return "--amend rewrites the last commit";
      return has(args, ["--no-verify"], "n") ? "it skips the commit hooks (--no-verify)" : null;
    case "merge":
    case "cherry-pick":
    case "revert":
      return has(args, ["--no-verify"]) ? "it skips the hooks (--no-verify)" : null;
    case "branch":
      return has(args, ["--force"], "DMf") || (has(args, ["--delete"], "d") && has(args, ["--force"], "f")) ? "it deletes or overwrites a branch that may not be merged" : null;
    case "tag":
      return has(args, ["--delete", "--force"], "df") ? "it deletes or moves a tag" : null;
    case "checkout":
      return has(args, ["--force"], "f") || args.includes("--") || pos.includes(".") ? "it throws away uncommitted changes to files" : null;
    case "restore":
      // Only --staged leaves the files as they are.
      return has(args, ["--worktree"], "W") || !has(args, ["--staged"], "S") ? "it throws away uncommitted changes to files" : null;
    case "switch":
      return has(args, ["--discard-changes", "--force"], "f") || has(args, ["--force-create"], "C") ? "it throws away changes or overwrites a branch" : null;
    case "stash":
      return pos[0] === "drop" || pos[0] === "clear" ? "it deletes stashed changes" : null;
    case "filter-branch":
    case "filter-repo":
    case "replace":
      return "it rewrites history";
    case "update-ref":
      return has(args, ["-d"]) ? "it deletes a ref" : null;
    case "reflog":
      return pos[0] === "expire" || pos[0] === "delete" ? "it deletes reflog entries, the way back to lost commits" : null;
    case "gc":
    case "prune":
      return has(args, ["--prune"]) || sub === "prune" ? "it deletes unreachable commits for good" : null;
    case "worktree":
      return pos[0] === "remove" && has(args, ["--force"], "f") ? "it deletes a worktree with uncommitted changes" : null;
    default:
      return null;
  }
}

/** Every git invocation in a command line, as its words after `git`. */
function gitInvocations(line: string, dialect: Dialect): string[][] {
  const parsed = parseCommand(line, dialect);
  const texts = parsed.ok ? parsed.commands.flatMap((c) => [c.text, ...c.forms.map((f) => f.text)]) : line.split(/[;&|\n()`]+/);
  const out: string[][] = [];
  for (const t of texts) {
    const words = t
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/^["']+|["']+$/g, ""));
    // The program's base name: `git`, `/usr/bin/git`, `git.exe`.
    const at = words.findIndex((w) => /(^|[\\/])git(\.exe)?$/i.test(w));
    if (at >= 0) out.push(words.slice(at + 1));
  }
  return out;
}

/** Why a command line has a git command that is always asked about, or null when it has none. */
export function riskyGit(line: string, dialect: Dialect = "posix"): string | null {
  if (typeof line !== "string" || !/git/i.test(line)) return null;
  for (const words of gitInvocations(line, dialect)) {
    const why = judge(words);
    if (why) return why;
  }
  return null;
}
