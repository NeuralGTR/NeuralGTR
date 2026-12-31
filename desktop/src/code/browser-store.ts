/**
 * What the built-in browser remembers besides its Chromium profile (docs/product/code.md#the-browser-profile): the
 * search engine and the sites each project's agent may always use (`browser.json` in the app's own data), and the
 * history, sealed with the system keychain (without one it is kept in memory only). Commands and the agent can't read
 * the app's data folder (PRIVATE_HOME_PATHS).
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app } from "../app-host/system.js";

import { siteOf } from "@/lib/browser/policy";

import { keychainAvailable, readSealed, writeSealed } from "../keychain.js";
import { hideTokens, isSearchEngine, type SearchEngine } from "./browser-web-rules.js";

interface Prefs {
  engine: SearchEngine;
  /** By project id: the origins its agent was always allowed. */
  sites: Record<string, string[]>;
}

const file = () => path.join(app.getPath("userData"), "browser.json");
/** Where a download is held until the user has said where it goes. The browser engine writes nowhere else. */
export const heldDownloads = () => path.join(app.getPath("userData"), "browser-downloads");

/** The file as it is, each part checked; anything unreadable counts as nothing allowed. */
function prefs(): Prefs {
  const out: Prefs = { engine: "duckduckgo", sites: {} };
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as { engine?: unknown; sites?: unknown };
    if (isSearchEngine(raw.engine)) out.engine = raw.engine;
    if (raw.sites && typeof raw.sites === "object")
      for (const [id, list] of Object.entries(raw.sites)) if (Array.isArray(list)) out.sites[id] = list.filter((s): s is string => typeof s === "string" && siteOf(s) === s);
  } catch {
    // No file yet, or not ours: the defaults.
  }
  return out;
}
const save = (p: Prefs) => writeFileSync(file(), JSON.stringify(p, null, 2), { mode: 0o600 });

export const searchEngine = (): SearchEngine => prefs().engine;
export const setSearchEngine = (engine: SearchEngine) => save({ ...prefs(), engine });

export const alwaysAllowed = (project: string): string[] => prefs().sites[project] ?? [];
/** The projects whose agent may always use some site. */
export const projectsWithSites = (): string[] => Object.entries(prefs().sites).filter(([, list]) => list.length).map(([id]) => id);
export function allowAlways(project: string, site: string): void {
  const p = prefs();
  p.sites[project] = [...new Set([...(p.sites[project] ?? []), site])];
  save(p);
}
/** Forgets one site, every site of a project, or (with neither) all of them. */
export function forgetSites(project?: string, site?: string): void {
  const p = prefs();
  if (!project) p.sites = {};
  else if (site) p.sites[project] = (p.sites[project] ?? []).filter((s) => s !== site);
  else delete p.sites[project];
  save(p);
}

// ---------- history ----------

export interface Visit {
  url: string;
  title: string;
  at: number;
}
const MAX_VISITS = 2000;
let visits: Visit[] | null = null;
let timer: NodeJS.Timeout | null = null;
const historyFile = () => path.join(app.getPath("userData"), "browser-history");

export async function loadHistory(): Promise<Visit[]> {
  if (visits) return visits;
  const text = await readSealed(historyFile());
  if (visits) return visits;
  try {
    const raw = JSON.parse(text ?? "[]") as Visit[];
    visits = raw.filter((v) => typeof v?.url === "string" && typeof v.title === "string" && typeof v.at === "number");
  } catch {
    visits = [];
  }
  return visits;
}

function saveSoon() {
  if (!keychainAvailable()) return;
  timer ??= setTimeout(() => void flushHistory(), 2_000);
}

/** Writes what is waiting now (the app is quitting). */
export async function flushHistory(): Promise<void> {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  await writeSealed(historyFile(), JSON.stringify(visits ?? [])).catch(() => undefined);
}

/** A page the user or the agent went to. Sign-in values in its address are never written down. */
export async function addVisit(url: string, title: string, at: number): Promise<void> {
  if (url === "about:blank") return;
  const list = await loadHistory();
  const clean = hideTokens(url);
  if (list[0]?.url === clean) list[0] = { url: clean, title: title || list[0].title, at };
  else list.unshift({ url: clean, title, at });
  list.length = Math.min(list.length, MAX_VISITS);
  saveSoon();
}

/** The newest visits whose address or title holds every word of `query`, each address once. */
export async function findVisits(query: string, limit = 100): Promise<Visit[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const out: Visit[] = [];
  for (const v of await loadHistory()) {
    const text = `${v.url} ${v.title}`.toLowerCase();
    if (seen.has(v.url) || !words.every((w) => text.includes(w))) continue;
    seen.add(v.url);
    out.push(v);
    if (out.length >= limit) break;
  }
  return out;
}

export async function clearHistory(): Promise<void> {
  visits = [];
  if (timer) clearTimeout(timer);
  timer = null;
  await writeSealed(historyFile(), null);
}
