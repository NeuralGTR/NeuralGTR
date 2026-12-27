/**
 * Checkpoints of a project folder (docs/product/code.md#undo-and-review): before each agent turn that may
 * change files, the whole folder is recorded in a git repository of the app's own
 * (`<userData>/snapshots/<id>.git`), never in the user's history. Restoring puts every file back the way
 * it was and removes files made since. Works in folders that aren't git repositories too. Files the
 * project's .gitignore leaves out (and the usual build folders) aren't recorded.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, readlinkSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import os from "node:os";
import path from "node:path";

import { gitArgs, NOT_FROM_HERE, spawn } from "../start.js";
import { onHost } from "./host-command.js";
import { commandEnv } from "./rules.js";

const EXCLUDE = ["node_modules/", ".next/", "dist/", "build/", "target/", ".venv/", "venv/", "__pycache__/", ".DS_Store", "*.gguf", "*.safetensors", "*.pt"].join("\n");

/** How long a command waits for another one's lock on the same repository, and how old a lock is that a crash left behind, where nothing says whose it was. */
const LOCK_WAIT_MS = 15_000;
const LOCK_STALE_MS = 10 * 60_000;
/** What git says when HEAD is no longer what it was a moment ago. */
const MOVED = /but expected|reference already exists/;

/** Where a process id means the same process: this computer, and on Linux this container. */
const PLACE = (() => {
  if (process.platform !== "linux") return os.hostname();
  try {
    return `${os.hostname()} ${readlinkSync("/proc/self/ns/pid")}`;
  } catch {
    return null;
  }
})();

/** Whose lock it is, as our own ones say in them: `id` is one checkpoint's. */
type Owner = { id: string; pid: number; place: string | null };
/** The locks this process holds now: an app started again may get the process id of the one that was killed. */
const held = new Set<string>();

async function ownerOf(lock: string): Promise<Owner | null> {
  try {
    const o = JSON.parse(await readFile(lock, "utf8")) as Partial<Owner> | null;
    return typeof o?.id === "string" && /^[0-9a-f-]{36}$/.test(o.id) && Number.isSafeInteger(o.pid) && o.pid! > 0 ? { id: o.id, pid: o.pid!, place: o.place ?? null } : null;
  } catch {
    // Git's own, or one that is just being written or removed.
    return null;
  }
}

function isGone({ id, pid, place }: Owner): boolean {
  if (PLACE === null || place !== PLACE) return false;
  if (pid === process.pid) return !held.has(id);
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Removes a lock that a killed app left behind; says whether it did. */
async function freed(lock: string): Promise<boolean> {
  const owner = await ownerOf(lock);
  if (owner && isGone(owner)) {
    // One at a time, and only that very lock: another one may have cleared it and locked again since it was read.
    const clearing = `${lock}-${owner.id}`;
    if (!(await writeFile(clearing, "", { flag: "wx" }).then(() => true, () => false))) return false;
    try {
      if ((await ownerOf(lock))?.id !== owner.id) return false;
      await rm(path.join(path.dirname(lock), `index-${owner.id}`), { force: true });
      await rm(lock, { force: true });
      return true;
    } finally {
      await rm(clearing, { force: true });
    }
  }
  const old = await stat(lock).then((s) => Date.now() - s.mtimeMs > LOCK_STALE_MS, () => false);
  if (old) await rm(lock, { force: true });
  return old;
}

/**
 * A git command on a project's checkpoints. The app and the agent host both use them, and two sessions of one project
 * at once: git lets only one of them write at a time, so the others wait. What an app that was killed left locked is
 * unlocked.
 */
async function gitIn(gitDir: string, root: string, args: string[], more: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> {
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const r = await gitOnce(gitDir, root, args, more);
    const lock = /'([^']+\.lock)': File exists/.exec(r.err)?.[1];
    if (r.code === 0 || MOVED.test(r.err) || !(lock || r.err.includes("cannot lock ref"))) return r;
    if (lock && (await freed(lock))) continue;
    if (Date.now() > until) return r;
    await sleep(100);
  }
}

function gitOnce(gitDir: string, root: string, args: string[], more: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const [cmd, argv, env] = onHost(
      "git",
      gitArgs(["--git-dir", gitDir, "--work-tree", root, "-c", "user.name=NeuralGTR", "-c", "user.email=checkpoint@neuralgtr.local", "-c", "commit.gpgsign=false", "-c", "diff.submodule=short", "-c", "submodule.recurse=false", ...args], { hooks: false }),
      root,
      // Its messages in English: gitIn reads them.
      { ...commandEnv(process.env, root), ...NOT_FROM_HERE, LC_ALL: "C", ...more },
    );
    const child = spawn(cmd, argv, { cwd: root, env, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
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
    if (!existsSync(path.join(g, "HEAD"))) await this.make(g, root);
    // An app that was killed while it made the store left it without the list. What was kept meanwhile is let go: the next `add` goes by the list.
    const list = path.join(g, "info", "exclude");
    if ((await readFile(list, "utf8").catch(() => "")) !== `${EXCLUDE}\n`) {
      await mkdir(path.dirname(list), { recursive: true });
      await writeFile(list, `${EXCLUDE}\n`);
      await gitIn(g, root, ["read-tree", "--empty"]);
    }
    return g;
  }

  /** The store, made beside its place and moved there whole, as two first checkpoints at once would trip over each other's files. */
  private async make(g: string, root: string): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const made = await mkdtemp(`${g}-`);
    const init = async (dir: string) => {
      const r = await gitIn(dir, root, ["init", "--quiet"]);
      if (r.code !== 0) throw new Error(`Couldn't set up checkpoints: ${r.err.trim()}`);
    };
    try {
      await init(made);
      await mkdir(path.join(made, "info"), { recursive: true });
      await writeFile(path.join(made, "info", "exclude"), `${EXCLUDE}\n`);
      // On Windows a virus scanner may hold a new folder for a moment.
      for (let n = 0; n < 10 && !existsSync(path.join(g, "HEAD")); n++) {
        const moved = await rename(made, g).then(() => true, () => false);
        if (moved) return;
        await sleep(50);
      }
      // Another one came first, or an app that was killed left it half made: git finishes that.
      if (!existsSync(path.join(g, "HEAD"))) await init(g);
    } finally {
      await rm(made, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  /**
   * Takes in the folder as it is now. Of a repository inside the folder a checkpoint keeps only which commit it is at, and
   * goes by none of its settings: git doesn't look into one that is new to it, so those are forgotten first.
   */
  private async add(g: string, root: string): Promise<{ code: number | null; out: string; err: string }> {
    // In a list of its own that takes the store's place when done, with git's own lock on it meanwhile: another
    // checkpoint at the same time could put them back.
    const id = randomUUID();
    const [list, own, lock] = [path.join(g, "index"), path.join(g, `index-${id}`), path.join(g, "index.lock")];
    const index = { GIT_INDEX_FILE: own };
    let locked;
    for (const until = Date.now() + LOCK_WAIT_MS; !locked; ) {
      try {
        locked = await open(lock, "wx");
      } catch (x) {
        const e = x as NodeJS.ErrnoException;
        // On Windows a lock that is just being removed says EPERM.
        if (e.code !== "EEXIST" && e.code !== "EPERM") throw e;
        if (await freed(lock)) continue;
        if (Date.now() > until) return { code: 1, out: "", err: e.message };
        await sleep(50);
      }
    }
    held.add(id);
    try {
      try {
        await locked.writeFile(JSON.stringify({ id, pid: process.pid, place: PLACE } satisfies Owner));
      } finally {
        await locked.close();
      }
      const was = await stat(list).catch(() => null);
      if (was) {
        await copyFile(list, own);
        // git looks again at files that changed when the list was written, so it needs to know when that was.
        await utimes(own, was.atime, was.mtime);
      }
      const known = await gitIn(g, root, ["ls-files", "-s", "-z"], index);
      if (known.code !== 0) return known;
      const inner = known.out.split("\0").flatMap((e) => (e.startsWith("160000 ") ? [e.slice(e.indexOf("\t") + 1)] : []));
      if (inner.length) {
        const r = await gitIn(g, root, ["update-index", "--force-remove", "--", ...inner], index);
        if (r.code !== 0) return r;
      }
      const r = await gitIn(g, root, ["add", "-A"], index);
      // An empty folder has no list. On Windows it can't be replaced while another git reads it.
      for (let n = 0; r.code === 0 && existsSync(own); n++) {
        const e = await rename(own, list).then(() => null, (x: unknown) => x);
        if (e && n >= 50) throw e;
        if (e) await sleep(50);
      }
      return r;
    } finally {
      await rm(own, { force: true });
      await rm(lock, { force: true });
      held.delete(id);
    }
  }

  /** Records the folder as it is now; returns the checkpoint id. */
  async take(root: string, label: string): Promise<string> {
    const g = await this.ready(root);
    const add = await this.add(g, root);
    if (add.code !== 0) throw new Error(`Checkpoint failed: ${add.err.trim()}`);
    // Not `git commit`: that writes its message into one file of the repository, where two at once read each other's, or none.
    const said = async (args: string[]) => {
      const r = await gitIn(g, root, args);
      if (r.code !== 0) throw new Error(`Checkpoint failed: ${r.err.trim()}`);
      return r.out.trim();
    };
    const tree = await said(["write-tree"]);
    for (const until = Date.now() + LOCK_WAIT_MS; ; ) {
      const last = (await gitIn(g, root, ["rev-parse", "--verify", "--quiet", "HEAD"])).out.trim();
      const id = await said(["commit-tree", tree, ...(last ? ["-p", last] : []), "-m", label.slice(0, 200)]);
      const kept = await gitIn(g, root, ["update-ref", "HEAD", id, last || "0".repeat(id.length)]);
      if (kept.code === 0) {
        // As `git commit` does by itself: it packs what has piled up, now and then.
        await gitIn(g, root, ["gc", "--auto", "--quiet"]);
        return id;
      }
      // Another checkpoint came first: this one goes after it.
      if (!MOVED.test(kept.err) || Date.now() > until) throw new Error(`Checkpoint failed: ${kept.err.trim()}`);
    }
  }

  /** Puts the folder back to checkpoint `id`: changed and deleted files come back, files made since go. */
  async restore(root: string, id: string): Promise<string[]> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error("Unknown checkpoint.");
    const g = await this.ready(root);
    await this.add(g, root);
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
    await this.add(g, root);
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
