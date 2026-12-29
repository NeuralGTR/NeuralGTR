// The checkpoints of the handover's trial (handover.mjs): a real store of git's with made-up files, and whether a copied one still gives them back.
// desktop/src/handover/handover.test.ts holds the copy's own code against the same check.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What of a store holds checkpoints. The rest can name a program for git to run, or is made anew: that must not come over. */
const HOLDS = /^(HEAD|packed-refs|refs\/.+|logs\/.+|objects\/([0-9a-f]{2}|pack)\/.+)$/;
/** All that the copy may write as a store's settings: nothing of the store it came from but how its disk works. */
const SETTINGS = /^\[core\]\n\trepositoryformatversion = 0\n\tbare = false\n(\t(filemode|ignorecase|precomposeunicode|symlinks) = (true|false)\n)*$/;

/** Every file below a folder, by its name with `/`: its size and sum. */
export function sums(folder) {
  if (!existsSync(folder)) return new Map();
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  const one = (f) => {
    const at = path.join(f.parentPath, f.name);
    const bytes = readFileSync(at);
    return [path.relative(folder, at).split(path.sep).join("/"), `${bytes.length} bytes, ${createHash("sha256").update(bytes).digest("hex")}`];
  };
  return new Map(files.map(one).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The files that differ between two folders, each on a line with both sizes and sums. */
export function differ(was, is) {
  const names = [...new Set([...was.keys(), ...is.keys()])].filter((n) => was.get(n) !== is.get(n)).sort();
  return names.map((n) => `${n}: ${was.get(n) ?? "not there"} before, ${is.get(n) ?? "not there"} now`);
}

/** What is wrong with copied stores, a line for each file: all that holds checkpoints has to be the same, with new settings and nothing else. */
export function copiedWrong(was, folder) {
  const inStore = (name) => name.slice(name.indexOf("/") + 1);
  const is = sums(folder);
  const settings = [...new Set([...was.keys()].map((n) => n.split("/")[0]))].flatMap((store) => {
    const file = path.join(folder, store, "config");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "(not there)";
    is.delete(`${store}/config`);
    return SETTINGS.test(text) ? [] : [`${store}/config: ${JSON.stringify(text)}`];
  });
  return [...differ(new Map([...was].filter(([n]) => HOLDS.test(inStore(n)))), is), ...settings];
}

const git = (store, root, ...args) =>
  execFileSync("git", ["--git-dir", store, "--work-tree", root, "-c", "core.autocrlf=false", "-c", "core.compression=0", "-c", "gc.auto=0", "-c", "user.name=Trial", "-c", "user.email=trial@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Where the apps keep a folder's checkpoints (desktop/src/code/snapshots.ts). */
export const storeOf = (snapshots, root) => path.join(snapshots, `${createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 24)}.git`);

/** A checkpoint of made-up files in `root`, which are gone afterwards. Gives its id and what they were. */
export function madeCheckpoint(snapshots, root, count, bytes) {
  const store = storeOf(snapshots, root);
  mkdirSync(path.join(root, "beds", "old"), { recursive: true });
  for (let i = 0; i < count; i++) writeFileSync(path.join(root, "beds", `${i}.bin`), randomBytes(bytes));
  writeFileSync(path.join(root, "beds", "old", "plan ü.txt"), "One\r\nTwo\n");
  mkdirSync(snapshots, { recursive: true });
  git(store, root, "init", "--quiet");
  appendFileSync(path.join(store, "config"), "[made]\n\tup = 1\n");
  git(store, root, "add", "-A");
  git(store, root, "commit", "--quiet", "-m", "one");
  const files = sums(root);
  rmSync(path.join(root, "beds"), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  return { id: git(store, root, "rev-parse", "HEAD"), files };
}

/** Goes back to that checkpoint with a copied store. Gives the files that aren't as they were. */
export function wentBack(snapshots, root, { id, files }) {
  const store = storeOf(snapshots, root);
  git(store, root, "fsck", "--full", "--strict");
  git(store, root, "checkout", id, "--", ".");
  return differ(files, sums(root));
}
