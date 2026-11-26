/**
 * Checkpoints of a project folder (docs/product/desktop.md#undo-and-review): before each agent turn that may
 * change files, the whole folder is recorded in a git repository of the app's own
 * (`<userData>/snapshots/<id>.git`), never in the user's history. Restoring puts every file back the way
 * it was and removes files made since. Works in folders that aren't git repositories too. Files the
 * project's .gitignore leaves out (and the usual build folders) aren't recorded.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { onHost } from "./host-command.js";
import { commandEnv } from "./rules.js";

const EXCLUDE = ["node_modules/", ".next/", "dist/", "build/", "target/", ".venv/", "venv/", "__pycache__/", ".DS_Store", "*.gguf", "*.safetensors", "*.pt"].join("\n");

function gitIn(gitDir: string, root: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const [cmd, argv, env] = onHost(
      "git",
      ["--git-dir", gitDir, "--work-tree", root, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "user.name=NeuralGTR", "-c", "user.email=checkpoint@neuralgtr.local", "-c", "commit.gpgsign=false", ...args],
      root,
      commandEnv(process.env, root),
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

  /** What changed in the folder since checkpoint `id`, as a unified diff. */
  async diffSince(root: string, id: string): Promise<string> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error("Unknown checkpoint.");
    const g = await this.ready(root);
    await gitIn(g, root, ["add", "-A"]);
    const d = await gitIn(g, root, ["diff", "--cached", "--no-color", id]);
    return d.out;
  }
}
