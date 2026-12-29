/**
 * Installing plugins (docs/product/code.md#installing-plugins) from npm, at an exact version checked against its
 * integrity hash, or from a git repository, at an exact commit. Only `plugin.json` and the files it names are taken, all
 * of them covered by the hash the user approves; nothing else in the package or repository reaches the disk, and
 * nothing in it is ever run: no install scripts, no dependencies, no hooks, no submodules.
 *
 * The order is always the same: fetch into memory, check, ask the user with what it adds and where it is from, then
 * write. Updates are looked for only when the user asks.
 *
 * Plain Node: the main process and `ngtr` share it, each with its own question (`Ask`) and its own approvals.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { PluginSource } from "@/lib/agent/plugins";
import { newer } from "@/lib/semver";

import { translator } from "../i18n.js";
import { guardedGet, httpsUrl } from "../net-guard.js";
import { MAX_MANIFEST_BYTES, SOURCE_FILE, loadPlugins, pluginFiles, pluginSummary, readPlugin, userPluginsDir, type Plugin } from "./plugins.js";
import { git } from "./references.js";
import { ToolError } from "./rules.js";
import { readTgz } from "./tar.js";

const say = translator("desktop.plugins");

const REGISTRY = "https://registry.npmjs.org";
const MAX_PACKAGE_BYTES = 10_000_000;
const MAX_UNPACKED_BYTES = 50_000_000;

const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REF = /^(?!.*(?:\.\.|\/\/|@\{))[\w][\w./+@-]{0,199}$/;

/** What the user asked for: a package (its newest version unless one is named), or a repository at a branch, tag or commit. */
export type PluginRequest = { kind: "npm"; name: string; version?: string } | { kind: "git"; url: string; ref?: string };

/**
 * `name`, `@scope/name`, either with `@1.2.3`, or an npmjs.com package page; `owner/repo` on GitHub or an https:// git
 * address, either with `#branch-tag-or-commit`. Throws, in words for the user, on anything else.
 */
export function parseRequest(raw: string): PluginRequest {
  const text = raw.trim();
  const page = /^https:\/\/(?:www\.)?npmjs\.com\/package\/((?:@[^/]+\/)?[^/?#]+)(?:\/v\/([^/?#]+))?\/?$/.exec(text);
  const npm = page ?? /^(?:npm:)?((?:@[^/@\s]+\/)?[^/@\s:#]+)(?:@([^@\s]+))?$/.exec(text);
  if (npm) {
    const [, name, version] = npm;
    if (!NPM_NAME.test(name) || name.length > 214) throw new ToolError(say("notASource"));
    if (version && version !== "latest" && !VERSION.test(version)) throw new ToolError(say("exactVersion", { version: version.slice(0, 60) }));
    return { kind: "npm", name, ...(version && version !== "latest" ? { version } : {}) };
  }
  const [address, ref, ...more] = text.replace(/^git\+(?=https:)/, "").split("#");
  if (more.length || (ref !== undefined && !REF.test(ref))) throw new ToolError(say("notASource"));
  const short = /^(?:github:)?([\w-][\w.-]*\/[\w-][\w.-]*)$/.exec(address);
  const u = httpsUrl(short ? `https://github.com/${short[1].replace(/\.git$/, "")}.git` : address, false);
  if (!u || u.pathname.length < 2 || u.href.length > 500) throw new ToolError(say("notASource"));
  return { kind: "git", url: u.href, ...(ref ? { ref } : {}) };
}

type Files = { source: PluginSource; read: (name: string, max: number) => Promise<Buffer | null>; done?: () => Promise<void> };

/** A published version, as the registry describes it: its exact number, the hash of its archive and where that is. */
async function npmVersion(name: string, version?: string): Promise<{ version: string; integrity: string; tarball: string }> {
  const r = await guardedGet(`${REGISTRY}/${name.replace("/", "%2f")}/${version ?? "latest"}`, { maxBytes: 5_000_000 }).catch((e: unknown) => {
    throw e instanceof Error && / 404\.$/.test(e.message) ? new ToolError(say("noPackage", { name: version ? `${name}@${version}` : name })) : e;
  });
  if (r.notModified) throw new ToolError(say("badRegistry"));
  let o: { name?: unknown; version?: unknown; dist?: { integrity?: unknown; tarball?: unknown } };
  try {
    o = JSON.parse(r.body.toString("utf8")) as typeof o;
  } catch {
    throw new ToolError(say("badRegistry"));
  }
  // An integrity may list several hashes; only sha512 counts, and a package without one isn't installed.
  const integrity = typeof o?.dist?.integrity === "string" ? o.dist.integrity.split(/\s+/).find((x) => /^sha512-[A-Za-z0-9+/]{86}==$/.test(x)) : undefined;
  const tarball = typeof o?.dist?.tarball === "string" ? httpsUrl(o.dist.tarball) : null;
  if (o?.name !== name || typeof o.version !== "string" || !VERSION.test(o.version) || (version && o.version !== version) || tarball?.origin !== REGISTRY) throw new ToolError(say("badRegistry"));
  if (!integrity) throw new ToolError(say("noIntegrity", { name }));
  return { version: o.version, integrity, tarball: tarball.href };
}

async function fromNpm(name: string, version?: string): Promise<Files> {
  const v = await npmVersion(name, version);
  const r = await guardedGet(v.tarball, { maxBytes: MAX_PACKAGE_BYTES, timeoutMs: 60_000 });
  if (r.notModified || `sha512-${createHash("sha512").update(r.body).digest("base64")}` !== v.integrity) throw new ToolError(say("wrongIntegrity", { name, version: v.version }));
  const files = readTgz(r.body, MAX_UNPACKED_BYTES);
  // Everything in a package is under one folder, whatever its name.
  const at = new Map([...files].map(([n, data]) => [n.split("/").slice(1).join("/"), data]));
  return { source: { kind: "npm", name, version: v.version, integrity: v.integrity }, read: async (n) => at.get(n) ?? null };
}

/** The commit a branch, a tag or the default branch is at now. */
async function gitCommit(url: string, ref: string | undefined): Promise<string> {
  if (ref && COMMIT.test(ref)) return ref;
  const want = ref ? [`refs/tags/${ref}^{}`, `refs/tags/${ref}`, `refs/heads/${ref}`] : ["HEAD"];
  const out = (await git(["ls-remote", "--", url, ...want], os.tmpdir())).toString("utf8");
  const found = new Map(out.split("\n").map((l) => l.split("\t")).flatMap(([id, name]) => (name && COMMIT.test(id) ? [[name, id] as const] : [])));
  const commit = want.map((w) => found.get(w)).find(Boolean);
  if (!commit) throw new ToolError(ref ? say("noRef", { ref }) : say("emptyRepository"));
  return commit;
}

async function fromGit(url: string, ref?: string): Promise<Files> {
  const commit = await gitCommit(url, ref);
  const dir = await mkdtemp(path.join(os.tmpdir(), "neuralgtr-plugin-"));
  const done = () => rm(dir, { recursive: true, force: true });
  try {
    // Never checked out: the few files a plugin has are read out of git's own store, so no filter or link applies.
    await git(["init", "--bare", "--quiet", "."], dir);
    await git(["fetch", "--quiet", "--depth", "1", "--no-tags", "--", url, commit], dir);
    if ((await git(["rev-parse", "FETCH_HEAD^{commit}"], dir)).toString("utf8").trim() !== commit) throw new ToolError(say("noRef", { ref: commit }));
  } catch (e) {
    await done();
    throw e;
  }
  return {
    source: { kind: "git", url, commit, ...(ref ? { ref } : {}) },
    done,
    read: async (name, max) => {
      const line = (await git(["ls-tree", "-l", commit, "--", name], dir)).toString("utf8");
      const m = /^(\d+) blob ([0-9a-f]+)\s+(\d+)\t/.exec(line);
      if (!m || !m[1].startsWith("100")) return null;
      if (Number(m[3]) > max) throw new ToolError(say("tooBig", { file: name }));
      return git(["cat-file", "blob", m[2]], dir);
    },
  };
}

/** A plugin fetched and checked, held in memory until the user says yes. */
export interface FetchedPlugin extends Pick<Plugin, "hooks" | "hash" | "dir"> {
  manifest: NonNullable<Plugin["manifest"]>;
  source: PluginSource;
  folder: string;
  files: Map<string, Buffer>;
}

/** The folder it gets: from the package's or repository's name, so an update finds it again. */
const folderFor = (s: PluginSource) =>
  (s.kind === "npm" ? s.name : (new URL(s.url).pathname.split("/").filter(Boolean).at(-1) ?? "").replace(/\.git$/, ""))
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "plugin";

async function fetchPlugin(r: PluginRequest, home: string, folder?: string): Promise<FetchedPlugin> {
  const from = await (r.kind === "npm" ? fromNpm(r.name, r.version) : fromGit(r.url, r.ref));
  try {
    const manifest = await from.read("plugin.json", MAX_MANIFEST_BYTES);
    if (!manifest) throw new ToolError(say("noManifest"));
    if (manifest.length > MAX_MANIFEST_BYTES) throw new ToolError(say("tooBig", { file: "plugin.json" }));
    const files = new Map([["plugin.json", manifest]]);
    const p = await readPlugin(manifest.toString("utf8"), async (name) => {
      const max = 1_000_000;
      const data = await from.read(name, max);
      if (data) files.set(name, data);
      return data?.toString("utf8") ?? null;
    });
    if (!p.manifest) throw new ToolError(say("cantBeUsed", { error: p.error ?? "" }));
    if (files.size !== 1 + pluginFiles(p.manifest).length) throw new ToolError(say("noManifest"));
    const name = folder ?? folderFor(from.source);
    return { manifest: p.manifest, hooks: p.hooks, hash: p.hash, source: from.source, folder: name, dir: path.join(userPluginsDir(home), name), files };
  } finally {
    await from.done?.();
  }
}

/** Where a plugin is from, for the question and the terminal: exact, with what pins it. */
export const sourceLine = (s: PluginSource): string =>
  s.kind === "npm" ? say("fromNpm", { name: `${s.name}@${s.version}`, integrity: s.integrity }) : say("fromGit", { url: s.url, commit: s.commit });

export interface InstallQuestion {
  action: "install" | "update";
  name: string;
  version: string;
  /** The version in place, for an update. */
  before: string;
  summary: string;
  source: string;
}
/** Asks the user, in a native dialog or a terminal; the only way anything is written. */
export type Ask = (q: InstallQuestion) => Promise<boolean>;

const label = (s: PluginSource) => (s.kind === "npm" ? s.version : s.commit.slice(0, 7));

const question = (f: FetchedPlugin, before?: PluginSource): InstallQuestion => ({
  action: before ? "update" : "install",
  name: f.manifest.name,
  version: label(f.source),
  before: before ? label(before) : "",
  summary: pluginSummary(f),
  source: sourceLine(f.source),
});

/** Written beside its place under a hidden name, then moved there in one step; the old one goes only after that. */
async function put(f: FetchedPlugin, home: string, replace: boolean): Promise<void> {
  const root = userPluginsDir(home);
  const tmp = path.join(root, `.new-${randomUUID()}`);
  const old = path.join(root, `.old-${randomUUID()}`);
  await mkdir(tmp, { recursive: true });
  try {
    for (const [name, data] of f.files) await writeFile(path.join(tmp, name), data, { flag: "wx" });
    await writeFile(path.join(tmp, SOURCE_FILE), `${JSON.stringify(f.source, null, 2)}\n`, { flag: "wx" });
    if (replace) await rename(f.dir, old);
    try {
      await rename(tmp, f.dir);
    } catch (e) {
      if (replace) await rename(old, f.dir);
      throw e;
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
    await rm(old, { recursive: true, force: true });
  }
}

const sameOrigin = (a: PluginSource | undefined, b: PluginSource) => (a?.kind === "npm" && b.kind === "npm" ? a.name === b.name : a?.kind === "git" && b.kind === "git" && a.url === b.url);

/** One change at a time: two at once could write the same folder, or put two questions on top of each other. */
let busy = false;
async function alone<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw new ToolError(say("busy"));
  busy = true;
  try {
    return await work();
  } finally {
    busy = false;
  }
}

const installed = async (id: string, home: string): Promise<Plugin & { source: PluginSource }> => {
  const p = (await loadPlugins(null, home)).find((x) => x.id === id);
  if (!p?.source) throw new ToolError(say("notInstalled"));
  return p as Plugin & { source: PluginSource };
};

/** Installs a plugin once the user says yes: its id and hash, or null when they say no. */
export const installPlugin = (raw: string, ask: Ask, home = os.homedir()): Promise<{ id: string; hash: string } | null> =>
  alone(async () => {
    const f = await fetchPlugin(parseRequest(raw), home);
    const taken = async () => (await readdir(userPluginsDir(home)).catch(() => [] as string[])).some((n) => n.toLowerCase() === f.folder);
    const there = (await loadPlugins(null, home)).find((p) => path.basename(p.dir).toLowerCase() === f.folder);
    // The same plugin at another version is replaced like an update; anything else in that folder is the user's own.
    const before = there && sameOrigin(there.source, f.source) ? there : undefined;
    if (!before && (await taken())) throw new ToolError(say("folderTaken", { folder: f.dir }));
    if (!(await ask(question(f, before?.source)))) return null;
    if (!before && (await taken())) throw new ToolError(say("folderTaken", { folder: f.dir }));
    await put(f, home, !!before);
    return { id: `user:${f.folder}`, hash: f.hash };
  });

/** The version or commit an update would bring, or null when there is none (or a commit was asked for by itself). */
export async function newestPlugin(id: string, home = os.homedir()): Promise<string | null> {
  const { source: s } = await installed(id, home);
  if (s.kind === "npm") {
    const { version } = await npmVersion(s.name);
    const sameNumbers = version.split(/[-+]/)[0] === s.version.split(/[-+]/)[0];
    return newer(version, s.version) || (sameNumbers && s.version.includes("-") && !version.includes("-")) ? version : null;
  }
  if (s.ref && COMMIT.test(s.ref)) return null;
  const commit = await gitCommit(s.url, s.ref);
  return commit === s.commit ? null : commit;
}

/** Replaces an installed plugin with its newest version once the user says yes; null when they say no. */
export const updatePlugin = (id: string, ask: Ask, home = os.homedir()): Promise<{ id: string; hash: string } | null> =>
  alone(async () => {
    const p = await installed(id, home);
    const to = await newestPlugin(id, home);
    if (!to) throw new ToolError(say("upToDate"));
    const s = p.source;
    const f = await fetchPlugin(s.kind === "npm" ? { kind: "npm", name: s.name, version: to } : { kind: "git", url: s.url, ref: to }, home, path.basename(p.dir));
    // The branch or tag it follows stays, not the commit it was at today.
    if (f.source.kind === "git" && s.kind === "git") f.source = { kind: "git", url: s.url, commit: f.source.commit, ...(s.ref ? { ref: s.ref } : {}) };
    if (!(await ask(question(f, s)))) return null;
    await put(f, home, true);
    return { id, hash: f.hash };
  });

/** Deletes an installed plugin's folder once the user says yes. One the user made is theirs to delete. */
export const removePlugin = (id: string, ask: (p: Plugin) => Promise<boolean>, home = os.homedir()): Promise<boolean> =>
  alone(async () => {
    const p = await installed(id, home);
    if (!(await ask(p))) return false;
    await rm(p.dir, { recursive: true, force: true });
    return true;
  });
