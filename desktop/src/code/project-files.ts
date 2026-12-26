/**
 * The project's files for `@` mentions (docs/product/code.md#mentions) and the Files tab (`code:files`), and for `@`
 * in `ngtr`.
 */

import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";

const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", "out", "target", ".venv", "__pycache__", ".cache"]);

/**
 * Relative paths with `/`: `git ls-files` (tracked and untracked, minus what is ignored) where it is a repository, else a
 * walk that skips the usual build folders and hidden ones. At most `max` files.
 */
export async function projectFiles(root: string, max = 20_000): Promise<string[]> {
  // -z: names as they are, without git's quotes around those that aren't plain letters.
  const list = (...which: string[]) =>
    new Promise<string[] | null>((resolve) =>
      execFile("git", ["ls-files", "-z", ...which], { cwd: root, timeout: 5000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout.split("\0").filter(Boolean))),
    );
  const [all, gone] = await Promise.all([list("-co", "--exclude-standard"), list("-d")]);
  const deleted = new Set(gone);
  // A file in a merge conflict is there once for each side.
  const fromGit = all && [...new Set(all)].filter((f) => !deleted.has(f)).slice(0, max);
  // Nothing at all: a folder that the repository around it ignores (a build folder, a checkout inside another one).
  if (fromGit?.length) return fromGit;
  const out: string[] = [];
  const walk = async (dir: string, rel: string) => {
    if (out.length >= max) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith(".")) await walk(path.join(dir, e.name), `${rel}${e.name}/`);
      } else if (e.isFile()) out.push(`${rel}${e.name}`);
    }
  };
  await walk(root, "");
  return out;
}
