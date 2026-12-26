/**
 * Checkpoints of a project folder (docs/product/code.md#undo-and-review): before each agent turn that may
 * change files, the whole folder is recorded in a git repository of the app's own
 * (`<userData>/snapshots/<id>.git`), never in the user's history. Restoring puts every file back the way
 * it was and removes files made since. Works in folders that aren't git repositories too. Files the
 * project's .gitignore leaves out (and the usual build folders) aren't recorded.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";

import { onHost } from "./host-command.js";
import { commandEnv } from "./rules.js";

const EXCLUDE = ["node_modules/", ".next/", "dist/", "build/", "target/", ".venv/", "venv/", "__pycache__/", ".DS_Store", "*.gguf", "*.safetensors", "*.pt"].join("\n");

/** How long a command waits for another one's lock on the same repository, and how old a lock a crash left behind is. */
const LOCK_WAIT_MS = 15_000;
const LOCK_STALE_MS = 10 * 60_000;

/**
 * A git command on a project's checkpoints. The app and the agent host both use them, and two sessions of one project
 * at once: git lets only one of them write at a time, so the others wait. What an app that was killed left locked is
 * unlocked.
 */
async function gitIn(gitDir: string, root: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const r = await gitOnce(gitDir, root, args);
    const lock = /'([^']+\.lock)': File exists/.exec(r.err)?.[1];
    if (r.code === 0 || !(lock || r.err.includes("cannot lock ref"))) return r;
    const age = lock ? await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0) : 0;
    if (lock && age > LOCK_STALE_MS) await rm(lock, { force: true });
    else if (Date.now() > until) return r;
    else await sleep(100);
  }
}

function gitOnce(gitDir: string, root: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const [cmd, argv, env] = onHost(
      "git",
      ["--git-dir", gitDir, "--work-tree", root, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "user.name=NeuralGTR", "-c", "user.email=checkpoint@neuralgtr.local", "-c", "commit.gpgsign=false", ...args],
      root,
      // Its messages in English: gitIn reads them.
      { ...commandEnv(process.env, root), LC_ALL: "C" },
    );
    const child = spawn(cmd, argv, { cwd: root, env, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

export class Snapshots {
  constructor(private readonly dir: string) {}

  private gitDir(root: string): string {
    return path.join(this.dir, `${createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 24)}.git`);
  }

  private async ready(root: string): Promise<string> {
    const g = this.gitDir(root);
    if (!existsSync(path.join(g, "HEAD"))) {
      await mkdir(g, { recursive: true });
      const r = await gitIn(g, root, ["init", "--quiet"]);
      if (r.code !== 0) throw new Error(`Couldn't set up checkpoints: ${r.err.trim()}`);
      await mkdir(path.join(g, "info"), { recursive: true });
      await writeFile(path.join(g, "info", "exclude"), EXCLUDE + "\n");
    }
    return g;
  }

  /** Records the folder as it is now; returns the checkpoint id. */
  async take(root: string, label: string): Promise<string> {
    const g = await this.ready(root);
    const add = await gitIn(g, root, ["add", "-A"]);
    if (add.code !== 0) throw new Error(`Checkpoint failed: ${add.err.trim()}`);
    const c = await gitIn(g, root, ["commit", "--quiet", "--allow-empty", "--no-verify", "-m", label.slice(0, 200)]);
    if (c.code !== 0) throw new Error(`Checkpoint failed: ${c.err.trim()}`);
    const h = await gitIn(g, root, ["rev-parse", "HEAD"]);
    return h.out.trim();
  }

  /** Puts the folder back to checkpoint `id`: changed and deleted files come back, files made since go. */
  async restore(root: string, id: string): Promise<string[]> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error("Unknown checkpoint.");
    const g = await this.ready(root);
    await gitIn(g, root, ["add", "-A"]);
    const added = await gitIn(g, root, ["diff", "--cached", "--name-only", "--diff-filter=A", "-z", id]);
    if (added.code !== 0) throw new Error(`Restore failed: ${added.err.trim()}`);
    const made = added.out.split("\0").filter(Boolean);
    for (const f of made) {
      const abs = path.resolve(root, f);
      if (abs.startsWith(path.resolve(root) + path.sep)) await rm(abs, { force: true });
    }
    // A checkpoint of an empty folder (a new project) has no files to check out: removing the new ones is all.
    const tree = await gitIn(g, root, ["ls-tree", "--name-only", id]);
    if (tree.out.trim()) {
      const co = await gitIn(g, root, ["checkout", id, "--", "."]);
      if (co.code !== 0) throw new Error(`Restore failed: ${co.err.trim()}`);
    }
    const changed = await gitIn(g, root, ["diff", "--name-only", "HEAD", id]);
    return [...new Set([...made, ...changed.out.split("\n").filter(Boolean)])];
  }

  /** What changed in the folder since checkpoint `id`, as a unified diff; with `full`, its files by full path. */
  async diffSince(root: string, id: string, full = false): Promise<string> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error("Unknown checkpoint.");
    const base = `${path.resolve(root).replaceAll("\\", "/")}/`;
    const prefix = full ? [`--src-prefix=a/${base}`, `--dst-prefix=b/${base}`] : [];
    const g = await this.ready(root);
    await gitIn(g, root, ["add", "-A"]);
    const d = await gitIn(g, root, ["diff", "--cached", "--no-color", id, ...prefix]);
    return d.out;
  }

  /**
   * A checkpoint of every folder of a project (docs/product/code.md#projects-with-several-folders): the main
   * folder's id alone when it has no others, else that id followed by `,<folder key>:<id>` for each other folder.
   */
  async takeAll(roots: readonly string[], label: string): Promise<string> {
    const [main, ...others] = roots;
    const ids = [await this.take(main, label)];
    for (const r of others) ids.push(`${folderKey(r)}:${await this.take(r, label)}`);
    return ids.join(",");
  }

  /** Puts every folder back to a `takeAll` checkpoint. Files in other folders come back as full paths. A folder added since is left as it is. */
  async restoreAll(roots: readonly string[], id: string): Promise<string[]> {
    const out: string[] = [];
    for (const [root, part] of split(roots, id)) {
      const files = await this.restore(root, part);
      out.push(...(root === roots[0] ? files : files.map((f) => path.join(root, f))));
    }
    return out;
  }

  /** What changed in every folder since a `takeAll` checkpoint, as one unified diff (other folders' files by full path). */
  async diffSinceAll(roots: readonly string[], id: string): Promise<string> {
    const parts: string[] = [];
    for (const [root, part] of split(roots, id)) parts.push(await this.diffSince(root, part, root !== roots[0]));
    return parts.join("");
  }
}

/** A short, stable name for a folder in a checkpoint id. */
const folderKey = (root: string) => createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 12);

/** Each folder and its part of a checkpoint id; a folder the checkpoint doesn't have (added since) is left out. */
function split(roots: readonly string[], id: string): [string, string][] {
  const [main, ...rest] = id.split(",");
  const out: [string, string][] = [[roots[0], main]];
  for (const part of rest) {
    const [key, sub] = part.split(":");
    const root = roots.slice(1).find((r) => folderKey(r) === key);
    if (root && sub) out.push([root, sub]);
  }
  return out;
}
