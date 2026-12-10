/**
 * The project map (docs/product/desktop.md#project-map): the project's most-used files and their main declarations,
 * put in Code's system prompt so the agent knows where things live before it searches. Built the way the leading
 * coding agents build a repo map: every declaration (`outline`'s line patterns, outline.ts) and every name a file uses
 * make a graph of which files use which; a PageRank over it, tilted toward the files with uncommitted changes, ranks
 * the declarations, and the best ones that fit `BUDGET` characters are listed by file with their line numbers.
 *
 * Line patterns rather than a parser (docs/project/decisions.md, "2026-12-09: The project map from outline patterns"):
 * no grammars to bundle in the app, `ngtr` and the agent host, and names used are matched as words, which counts a
 * comment or string that names a function as a use too. Only files inside the project are read: no symlinks, nothing
 * whose folder resolves outside it, nothing git ignores.
 */

import { execFile } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { outlineLang, outlineOf } from "./outline.js";
import { projectFiles } from "./project-files.js";

/** Languages with code in them; Markdown headings and CSS selectors aren't declarations other files use. */
const CODE = new Set(["js", "py", "go", "rs", "jvm", "rb", "c", "php", "sh", "sql"]);
const MAX_FILES = 5000;
const MAX_BYTES = 256 * 1024;
/** About 1,500 tokens: enough to point at the main files, small enough for a local model's window. */
const BUDGET = 6000;
/** Vendored, generated and test-fixture files: they would rank high (much code uses them) and say little. */
const SKIP_DIR = /(^|\/)(vendor|third_party|node_modules|dist|build|out|target|coverage|__snapshots__|fixtures?|\.[^/]+)\//i;
const SKIP_FILE = /\.min\.[a-z]+$|\.d\.ts$|\.generated\.|_pb2\.py$|\.pb\.go$|\.lock$/i;
/** Names too common to say which file is meant. */
const STOP = new Set(
  "the and for not this that with from import export return true false null none self new get set has run use init main test start stop end add read write make load save open close next value data name type key item list map log error result options config props args index text default string number boolean object array".split(
    " ",
  ),
);

interface Decl {
  line: number;
  text: string;
  name: string;
}
interface FileFacts {
  mtimeMs: number;
  size: number;
  decls: Decl[];
  uses: Map<string, number>;
}

/** Per project root: each file's declarations and names, reused while its size and time are unchanged. */
const cache = new Map<string, Map<string, FileFacts>>();

const DECL_NAME: RegExp[] = [
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
  /\b(?:table|view|function|procedure|index|trigger|type)\s+(?:if\s+not\s+exists\s+)?([\w.]+)/i,
  /\b(?:function\*?|class|interface|type|enum|namespace|def|fn|struct|trait|impl|mod|module|const|let|var|static|object|fun|func|protocol|extension|record|union|typedef|macro_rules!)\s+([A-Za-z_$][\w$]*)/,
  /([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/,
];

/** The name an outline line declares, or null. */
function declName(text: string): string | null {
  for (const re of DECL_NAME) {
    const m = re.exec(text);
    if (m) return m[1];
  }
  return null;
}

/** A file's declarations and how often it names each word, from its text. */
function factsOf(text: string, file: string): { decls: Decl[]; uses: Map<string, number> } {
  const decls: Decl[] = [];
  for (const entry of outlineOf(text, file, 200) ?? []) {
    const at = entry.indexOf(": ");
    const shown = entry.slice(at + 2);
    // A const or let inside a function (indented) is a local helper, not something other files use; `type X,` is a
    // line of a multi-line import. An indented method or def is part of its class and stays.
    if (/^\s+(export\s+)?(const|let|var)\s/.test(shown) || /^\s+type\s+[\w$]+,?\s*$/.test(shown)) continue;
    const name = declName(shown);
    if (name && name.length >= 3) decls.push({ line: Number(entry.slice(0, at)), text: shown.trim(), name });
  }
  const uses = new Map<string, number>();
  for (const m of text.matchAll(/[A-Za-z_$][\w$]{2,}/g)) uses.set(m[0], (uses.get(m[0]) ?? 0) + 1);
  return { decls, uses };
}

/**
 * How much a name says about which file is meant: compound names (`projectMap`, `load_config`, `HttpClient`) a lot;
 * a plain lowercase word (`when`, `title`) little, since files use it as a word for their own things; a name most
 * files use (an inverse document frequency) or that many files declare little too; private and stop words not at all.
 */
function nameWeight(name: string, definedIn: number, usedIn: number, files: number): number {
  if (STOP.has(name.toLowerCase())) return 0;
  const compound = /[a-z0-9][A-Z]/.test(name) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(name);
  let w = compound ? (name.length >= 8 ? 3 : 1) : /^[A-Z]/.test(name) ? 0.5 : 0.05;
  if (name.startsWith("_")) w *= 0.1;
  if (definedIn > 5) w *= 0.1;
  return (w * Math.log(1 + files / usedIn)) / definedIn;
}

/** Test files use the code (they add to its rank) but aren't listed: the agent finds a file's tests by name. */
const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py|rb)$/i;

/**
 * The map's text from each file's facts: files ranked by PageRank over "uses a name declared in", tilted toward
 * `focus`, then declarations ranked by the rank their users pass them, the best that fit in `BUDGET` characters.
 */
function renderMap(files: ReadonlyMap<string, FileFacts>, focus: ReadonlySet<string>): string | null {
  const names = [...files.keys()];
  const definedIn = new Map<string, string[]>();
  for (const [file, f] of files) {
    if (TEST_FILE.test(file)) continue;
    for (const d of f.decls) definedIn.set(d.name, [...new Set([...(definedIn.get(d.name) ?? []), file])]);
  }
  const usedIn = new Map<string, number>();
  for (const f of files.values()) for (const word of f.uses.keys()) if (definedIn.has(word)) usedIn.set(word, (usedIn.get(word) ?? 0) + 1);
  // Edges: user → declaring file, weight per name, kept per name so declarations can be ranked afterwards.
  const out = new Map<string, Map<string, Map<string, number>>>();
  for (const [user, f] of files) {
    const edges = new Map<string, Map<string, number>>();
    for (const [word, count] of f.uses) {
      const owners = definedIn.get(word);
      if (!owners) continue;
      const w = nameWeight(word, owners.length, usedIn.get(word) ?? 1, names.length) * Math.sqrt(count);
      if (!w) continue;
      for (const owner of owners) {
        if (owner === user) continue;
        const byName = edges.get(owner) ?? new Map<string, number>();
        byName.set(word, (byName.get(word) ?? 0) + w);
        edges.set(owner, byName);
      }
    }
    out.set(user, edges);
  }
  const total = new Map([...out].map(([user, edges]) => [user, [...edges.values()].reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0)]));
  const tilt = new Map(names.map((n) => [n, focus.has(n) ? 10 : 1]));
  const tiltSum = [...tilt.values()].reduce((a, b) => a + b, 0) || 1;
  let rank = new Map(names.map((n) => [n, 1 / (names.length || 1)]));
  for (let i = 0; i < 30; i++) {
    const next = new Map(names.map((n) => [n, 0]));
    let dangling = 0;
    for (const user of names) {
      const r = rank.get(user)!;
      const t = total.get(user) ?? 0;
      if (!t) {
        dangling += r;
        continue;
      }
      for (const [owner, byName] of out.get(user)!) next.set(owner, next.get(owner)! + (0.85 * r * [...byName.values()].reduce((a, b) => a + b, 0)) / t);
    }
    for (const n of names) next.set(n, next.get(n)! + ((0.15 + 0.85 * dangling) * tilt.get(n)!) / tiltSum);
    rank = next;
  }
  // A declaration's score: what its users pass it, plus a little of its file's own rank so unused ones still order.
  const score = new Map<string, number>();
  for (const user of names) {
    const t = total.get(user) ?? 0;
    if (!t) continue;
    for (const [owner, byName] of out.get(user)!)
      for (const [word, w] of byName) score.set(`${owner}\0${word}`, (score.get(`${owner}\0${word}`) ?? 0) + (rank.get(user)! * w) / t);
  }
  const ranked = [...files].filter(([file]) => !TEST_FILE.test(file)).flatMap(([file, f]) => f.decls.map((d) => ({ file, d, s: (score.get(`${file}\0${d.name}`) ?? 0) + rank.get(file)! * 0.01 })));
  ranked.sort((a, b) => b.s - a.s || a.file.localeCompare(b.file) || a.d.line - b.d.line);
  const chosen = new Map<string, Decl[]>();
  let used = 0;
  for (const { file, d } of ranked) {
    const line = `  ${d.line}: ${d.text}\n`.length + (chosen.has(file) ? 0 : file.length + 2);
    if (used + line > BUDGET) continue;
    used += line;
    chosen.set(file, [...(chosen.get(file) ?? []), d]);
  }
  if (!chosen.size) return null;
  return [...chosen]
    .map(([file, decls]) => `${file}:\n${decls.sort((a, b) => a.line - b.line).map((d) => `  ${d.line}: ${d.text}`).join("\n")}`)
    .join("\n");
}

/** Files with uncommitted changes, relative with `/`: what the user is working on now. */
const changedFiles = (root: string) =>
  new Promise<Set<string>>((resolve) =>
    execFile("git", ["status", "--porcelain", "-z", "--untracked-files=normal"], { cwd: root, timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? new Set() : new Set(stdout.split("\0").filter((e) => e.length > 3).map((e) => e.slice(3)))),
    ),
  );

/** The project map of the project at `root`, or null when it has no code we can outline. */
export async function projectMap(root: string): Promise<string | null> {
  const real = await realpath(root);
  const listed = (await projectFiles(root)).filter((f) => CODE.has(outlineLang(f) ?? "") && !SKIP_DIR.test(f) && !SKIP_FILE.test(f)).slice(0, MAX_FILES);
  const known = cache.get(real) ?? new Map<string, FileFacts>();
  const dirOk = new Map<string, Promise<boolean>>();
  const inside = (dir: string) => {
    let p = dirOk.get(dir);
    if (!p) {
      p = realpath(path.join(real, dir)).then((r) => r === real || r.startsWith(real + path.sep), () => false);
      dirOk.set(dir, p);
    }
    return p;
  };
  const files = new Map<string, FileFacts>();
  for (let i = 0; i < listed.length; i += 64) {
    await Promise.all(
      listed.slice(i, i + 64).map(async (rel) => {
        if (path.isAbsolute(rel) || rel.split("/").includes("..") || !(await inside(path.posix.dirname(rel)))) return;
        const abs = path.join(real, rel);
        const st = await lstat(abs).catch(() => null);
        if (!st?.isFile() || st.size > MAX_BYTES) return;
        const had = known.get(rel);
        if (had && had.mtimeMs === st.mtimeMs && had.size === st.size) return void files.set(rel, had);
        const text = await readFile(abs, "utf8").catch(() => null);
        if (text === null || text.includes("\0")) return;
        files.set(rel, { mtimeMs: st.mtimeMs, size: st.size, ...factsOf(text, rel) });
      }),
    );
  }
  cache.set(real, files);
  return renderMap(files, await changedFiles(real));
}
