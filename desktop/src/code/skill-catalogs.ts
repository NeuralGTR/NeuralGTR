/**
 * Skill catalogs (docs/product/desktop.md#skill-catalogs): a URL to a versioned `index.json` listing skills as zips,
 * each with its SHA-256. The skills are downloaded into your own skills folder (~/.neuralgtr/skills) and refreshed
 * when the catalog's version changes. Nothing is installed or updated without your approval of that exact index
 * (catalog address, version, every skill's name and hash) in a native dialog; an update found in the background
 * waits for you instead. Only https:// on the public internet, with the zips checked against their hashes, and a
 * catalog never overwrites a skill it didn't install.
 *
 * Only the window can add, refresh or remove a catalog: these calls aren't on the agent host's allowlist.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { guardedGet, httpsUrl } from "../net-guard.js";
import { resolveInside } from "./rules.js";
import { skillFromFiles } from "./skills.js";
import { readZip } from "./zip.js";
import { translator } from "../i18n.js";

const say = translator("desktop.catalogs");

export const MAX_INDEX_BYTES = 1_000_000;
export const MAX_ZIP_BYTES = 5_000_000;
export const MAX_CATALOG_SKILLS = 100;
export const MAX_CATALOGS = 20;
/** How often catalogs are checked in the background. */
export const REFRESH_MS = 24 * 60 * 60 * 1000;

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA = /^[0-9a-f]{64}$/;
/** Marks a skill folder as installed by a catalog (dot files are left out of skills' files and exports). */
const MARKER = ".catalog.json";

export interface IndexSkill {
  name: string;
  description: string;
  /** The zip, absolute or relative to the index. */
  url: string;
  sha256: string;
}

export interface CatalogIndex {
  name: string;
  version: string;
  skills: IndexSkill[];
}

export interface Catalog {
  url: string;
  name: string;
  /** The version installed, "" before the first install. */
  version: string;
  /** Hash of the index you approved. */
  approved: string;
  /** Skills it installed. */
  skills: string[];
  checked?: string;
  /** A newer version found in the background, waiting for your approval. */
  pending?: string;
  error?: string;
}

/** Reads and checks an index.json; throws a plain message on anything off. */
export function parseIndex(text: string): CatalogIndex {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("The catalog's index.json isn't valid JSON.");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("The catalog's index.json must be an object.");
  const o = v as Record<string, unknown>;
  const version = typeof o.version === "string" || typeof o.version === "number" ? String(o.version).trim() : "";
  if (!version || version.length > 64) throw new Error("The catalog's index.json needs a version (a string up to 64 characters).");
  if (!Array.isArray(o.skills)) throw new Error("The catalog's index.json needs a skills list.");
  if (o.skills.length > MAX_CATALOG_SKILLS) throw new Error(`A catalog can list ${MAX_CATALOG_SKILLS} skills at most.`);
  const seen = new Set<string>();
  const skills = o.skills.map((s, i): IndexSkill => {
    const r = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    if (!NAME.test(name)) throw new Error(`Skill ${i + 1} in the catalog needs a name of lowercase letters, numbers and dashes.`);
    if (seen.has(name)) throw new Error(`The catalog lists ${name} twice.`);
    seen.add(name);
    const sha256 = typeof r.sha256 === "string" ? r.sha256.toLowerCase() : "";
    if (!SHA.test(sha256)) throw new Error(`${name} in the catalog needs its zip's sha256 (64 hex characters).`);
    if (typeof r.url !== "string" || !r.url) throw new Error(`${name} in the catalog needs a url.`);
    return { name, description: typeof r.description === "string" ? r.description.slice(0, 500) : "", url: r.url, sha256 };
  });
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 80) : "";
  return { name, version, skills };
}

/** What an approval covers: the catalog's address, version and every skill's name, zip address and hash. */
export function indexHash(url: string, index: CatalogIndex): string {
  const h = createHash("sha256").update(url).update("\0").update(index.version);
  for (const s of index.skills) h.update("\0").update(s.name).update("\0").update(s.url).update("\0").update(s.sha256);
  return h.digest("hex");
}

/** The text of the approval dialog. */
export function approvalText(url: string, index: CatalogIndex, current?: Catalog): { message: string; detail: string; allow: string } {
  const host = new URL(url).host;
  const was = current?.version ? say("was", { version: current.version }) : "";
  const lines = index.skills.map((s) => `• ${s.name}${s.description ? `: ${s.description.slice(0, 120)}` : ""}`);
  return {
    message: current?.version ? say("updateMessage", { host, version: index.version }) : say("installMessage", { host }),
    detail: say("detail", { name: index.name ? `${index.name}\n` : "", url, version: index.version, was, list: lines.join("\n") }),
    allow: current?.version ? say("update") : say("install"),
  };
}

export interface CatalogPaths {
  /** The JSON file listing your catalogs (in the app's data folder). */
  state: string;
  /** Your own skills folder, ~/.neuralgtr/skills. */
  skills: string;
}

export async function readCatalogs(p: CatalogPaths): Promise<Catalog[]> {
  try {
    const v = JSON.parse(await readFile(p.state, "utf8")) as { catalogs?: unknown };
    return Array.isArray(v.catalogs) ? (v.catalogs.filter((c) => c && typeof c === "object" && typeof (c as Catalog).url === "string") as Catalog[]) : [];
  } catch {
    return [];
  }
}

async function writeCatalogs(p: CatalogPaths, list: Catalog[]): Promise<void> {
  await mkdir(path.dirname(p.state), { recursive: true });
  const tmp = `${p.state}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify({ catalogs: list }, null, 2));
  await rename(tmp, p.state);
}

/** Checks a catalog address typed by the user: https on the public internet, ending in .json. */
export function catalogUrl(raw: string): string {
  const u = httpsUrl(String(raw ?? "").trim());
  if (!u) throw new Error("A catalog address starts with https:// and is on the public internet.");
  if (!u.pathname.endsWith(".json")) throw new Error("A catalog address points at its index.json.");
  u.hash = "";
  return u.toString();
}

async function fetchIndex(url: string, signal?: AbortSignal): Promise<CatalogIndex> {
  const r = await guardedGet(url, { maxBytes: MAX_INDEX_BYTES, signal });
  if (r.notModified) throw new Error("Unexpected answer.");
  return parseIndex(r.body.toString("utf8"));
}

/** Which catalog installed the skill in `folder`, if one did. */
async function markerOf(folder: string): Promise<string | null> {
  try {
    const v = JSON.parse(await readFile(path.join(folder, MARKER), "utf8")) as { url?: unknown };
    return typeof v.url === "string" ? v.url : null;
  } catch {
    return null;
  }
}

/** Downloads, checks and installs every skill of an approved index; returns the names installed and any problems. */
async function install(p: CatalogPaths, url: string, index: CatalogIndex, signal?: AbortSignal): Promise<{ skills: string[]; problems: string[] }> {
  const skills: string[] = [];
  const problems: string[] = [];
  await mkdir(p.skills, { recursive: true });
  for (const s of index.skills) {
    const folder = path.join(p.skills, s.name);
    try {
      const owner = (await stat(folder).catch(() => null)) ? await markerOf(folder) : url;
      if (owner !== url) {
        problems.push(`${s.name}: you already have a skill of that name${owner ? " from another catalog" : ""}, so it was left as it is.`);
        continue;
      }
      // The zip's address is resolved against the index and must pass the same rules.
      const zipUrl = new URL(s.url, url).toString();
      const r = await guardedGet(zipUrl, { maxBytes: MAX_ZIP_BYTES, signal });
      if (r.notModified) throw new Error("unexpected answer");
      const got = createHash("sha256").update(r.body).digest("hex");
      if (got !== s.sha256) throw new Error("its zip doesn't match the catalog's sha256, so it wasn't installed");
      const found = skillFromFiles(readZip(r.body, MAX_ZIP_BYTES * 4));
      if (found.name !== s.name) throw new Error(`its zip holds a skill named ${found.name}`);
      // Written next to the old copy, then swapped in, so a failure leaves the old one.
      const tmp = path.join(p.skills, `.${s.name}.${randomUUID().slice(0, 8)}.tmp`);
      for (const f of found.files) {
        const abs = resolveInside(tmp, f.name);
        await mkdir(path.dirname(abs), { recursive: true });
        await writeFile(abs, f.data);
      }
      await writeFile(path.join(tmp, MARKER), JSON.stringify({ url, version: index.version, sha256: s.sha256 }));
      await rm(folder, { recursive: true, force: true });
      await rename(tmp, folder);
      skills.push(s.name);
    } catch (e) {
      problems.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { skills, problems };
}

/** Removes skill folders this catalog installed that aren't in `keep`. */
async function prune(p: CatalogPaths, url: string, names: readonly string[], keep: readonly string[]): Promise<void> {
  for (const n of names) {
    if (keep.includes(n) || !NAME.test(n)) continue;
    const folder = path.join(p.skills, n);
    if ((await markerOf(folder)) === url) await rm(folder, { recursive: true, force: true });
  }
}

export type Approve = (text: { message: string; detail: string; allow: string }) => Promise<boolean>;

/**
 * Checks one catalog and installs its skills when the version changed and you approve. `approve` is null for a
 * background check: a change is then only marked `pending`.
 */
export async function refreshCatalog(p: CatalogPaths, url: string, approve: Approve | null, signal?: AbortSignal): Promise<Catalog> {
  const list = await readCatalogs(p);
  const current = list.find((c) => c.url === url);
  const save = async (c: Catalog) => {
    const all = await readCatalogs(p);
    await writeCatalogs(p, [...all.filter((x) => x.url !== url), c]);
    return c;
  };
  const base: Catalog = current ?? { url, name: "", version: "", approved: "", skills: [] };
  let index: CatalogIndex;
  try {
    index = await fetchIndex(url, signal);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (!current) throw new Error(error, { cause: e });
    return save({ ...base, checked: new Date().toISOString(), error });
  }
  const hash = indexHash(url, index);
  if (current && hash === current.approved) return save({ ...base, name: index.name || base.name, checked: new Date().toISOString(), pending: undefined, error: undefined });
  if (!approve) return save({ ...base, checked: new Date().toISOString(), pending: index.version, error: undefined });
  if (!(await approve(approvalText(url, index, current)))) {
    if (!current) throw new Error("Not installed.");
    return save({ ...base, checked: new Date().toISOString(), pending: index.version });
  }
  const { skills, problems } = await install(p, url, index, signal);
  // A skill still listed but not installed this time (its download failed) keeps its old copy.
  const listed = index.skills.map((s) => s.name);
  const kept = base.skills.filter((n) => listed.includes(n) && !skills.includes(n));
  await prune(p, url, base.skills, [...skills, ...kept]);
  // With a problem the version isn't recorded as installed, so the next refresh tries again.
  return save({
    url,
    name: index.name,
    version: problems.length ? base.version : index.version,
    approved: problems.length ? base.approved : hash,
    skills: [...skills, ...kept],
    checked: new Date().toISOString(),
    pending: problems.length ? index.version : undefined,
    error: problems.length ? problems.join("\n") : undefined,
  });
}

/** Adds a catalog (asks to approve it first). */
export async function addCatalog(p: CatalogPaths, raw: string, approve: Approve, signal?: AbortSignal): Promise<Catalog> {
  const url = catalogUrl(raw);
  const list = await readCatalogs(p);
  if (list.some((c) => c.url === url)) return refreshCatalog(p, url, approve, signal);
  if (list.length >= MAX_CATALOGS) throw new Error(`You can add ${MAX_CATALOGS} catalogs at most.`);
  return refreshCatalog(p, url, approve, signal);
}

/** Removes a catalog and the skills it installed. */
export async function removeCatalog(p: CatalogPaths, url: string): Promise<void> {
  const list = await readCatalogs(p);
  const c = list.find((x) => x.url === url);
  if (!c) return;
  await prune(p, url, c.skills, []);
  await writeCatalogs(p, list.filter((x) => x.url !== url));
}

/** Background check of every catalog not checked in the last day; never asks, only marks updates as pending. */
export async function refreshDue(p: CatalogPaths): Promise<void> {
  const now = Date.now();
  for (const c of await readCatalogs(p)) {
    if (c.checked && now - Date.parse(c.checked) < REFRESH_MS) continue;
    await refreshCatalog(p, c.url, null).catch(() => undefined);
  }
}
