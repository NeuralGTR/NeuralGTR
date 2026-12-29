/**
 * Adds what came over to the native app's data, while its host starts and nothing else has these files open. It is treated as a
 * backup of unknown origin: checked, and never over what is there. Stopped halfway it is done again at the next start, which
 * adds only what is still missing.
 */

import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isFields, type Fields } from "@/lib/agent/shapes";
import { ITEM_KINDS, type Item, type ItemKind } from "@/lib/handover/items";
import { mergeHandover } from "@/lib/handover/merge";

import { CODE_SETTINGS } from "../app-host/settings.js";
import type { StoredProject } from "../code/host.js";
import { mcpToolName, parseServer, type McpServer } from "../code/mcp.js";
import { CODE_PROJECTS_FILE, CODE_TRUST_FILE, REMEMBERED_FILE } from "../code/rules.js";

import { AUTOMATIONS, ID, SESSIONS, SNAPSHOT, SNAPSHOTS, automationHere, ofStore, projectHere, projectOf, sessionHere, storeConfig, worktreeHere } from "./code-data.js";
import type { Again, Kind, Missed } from "./format.js";
import { addModels } from "./models.js";
import { dropStaged, staged, stagedBytes, stagedPath, type Staged } from "./staging.js";

export const HANDED_OVER = "handed-over.json";
/** Local models aren't sent: this app takes them from the other one's folder. */
type Counted = Kind | "models";
export interface Result {
  /** `names`: servers with their address, as chats and Code use them from now on. */
  added: { kind: Counted; count: number; names?: string[] }[];
  /** Here before, or brought over earlier: left as they are. */
  already: { kind: Counted; count: number }[];
  missed: Missed[];
  again: Again[];
}
export interface HandedOver {
  /** What of Code was ever brought over, so what the user deleted here doesn't come back. The chats' file has its own list. */
  ids: string[];
  result: Result;
  seen: boolean;
  /** The copy in a file that it came from, which can be deleted now. */
  copy?: string;
}

export function handedOver(data: string): HandedOver | null {
  try {
    return JSON.parse(readFileSync(path.join(data, HANDED_OVER), "utf8")) as HandedOver;
  } catch {
    return null;
  }
}

function write(file: string, text: string): void {
  writeFileSync(`${file}.handover`, text, { mode: 0o600, flush: true });
  renameSync(`${file}.handover`, file);
}
export const keepHandedOver = (data: string, h: HandedOver): void => write(path.join(data, HANDED_OVER), JSON.stringify(h));

/** A file of ours as it is; null when there is none. One that can't be read stops the merge: it isn't ours to replace. */
function own<T>(file: string, is: (v: unknown) => v is T): T | null {
  if (!existsSync(file)) return null;
  const v: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!is(v)) throw new Error(`${path.basename(file)} isn't what it should be.`);
  return v;
}

/** Adds what is staged, if anything is. Gives what it did. `electronData`: where the other app has its own, when that is known. */
export async function mergeStaged(data: string, electronData: string | null = null): Promise<Result | null> {
  const all = staged(data);
  if (!all) return null;
  const ids = new Set(handedOver(data)?.ids);
  const counts = { added: new Map<Counted, number>(), already: new Map<Counted, number>() };
  const missed: Missed[] = all.missed.map(({ kind, name, why }) => ({ kind, name, why }));
  const value = (file: string): unknown => {
    try {
      return JSON.parse(stagedBytes(data, file).toString("utf8")) as unknown;
    } catch {
      return undefined;
    }
  };
  const run: Run = {
    data,
    all,
    value,
    known: (kind, id) => ids.has(`${kind}/${id}`),
    count(kind, id, was, counted = true) {
      ids.add(`${kind}/${id}`);
      if (counted) counts[was].set(kind, (counts[was].get(kind) ?? 0) + 1);
    },
    leave: (kind, name) => missed.push({ kind, name: name.slice(0, 120), why: "unreadable" }),
  };
  addCode(run);
  const servers = addServers(run);
  const again = all.models ? addModels(run, electronData, all.again) : all.again;
  const ofWindow = all.items.filter((i): i is typeof i & { kind: ItemKind } => (ITEM_KINDS as readonly string[]).includes(i.kind));
  const list = (m: Map<Counted, number>) => [...m].map(([kind, count]) => ({ kind, count }));
  const result: Result = { added: list(counts.added).map((c) => (c.kind === "servers" ? { ...c, names: servers } : c)), already: list(counts.already), missed, again };
  if (ofWindow.length) {
    const file = path.join(data, "chats.db");
    // Chats are the user's alone, whatever the folder allows.
    closeSync(openSync(file, "a", 0o600));
    // One at a time: a video is read only when its turn comes.
    const items = function* (): Generator<Item> {
      for (const i of ofWindow) yield { kind: i.kind, id: i.id, value: value(i.file) };
    };
    const done = await mergeHandover(file, items());
    result.added.unshift(...done.added);
    result.already.unshift(...done.already);
    result.missed.push(...done.missed);
  }
  keepHandedOver(data, { ids: [...ids], result, seen: false, copy: all.copy });
  dropStaged(data);
  return result;
}

export interface Run {
  data: string;
  all: Staged;
  value(file: string): unknown;
  known(kind: Counted, id: string): boolean;
  /** `counted`: false for a part of something the user counts as one. */
  count(kind: Counted, id: string, was: "added" | "already", counted?: boolean): void;
  leave(kind: Kind, name: string): void;
}

/** Whether two of these files can't both be on a disk: one is also a folder, or both have one name. In small letters, as many disks take "A" for "a". */
function clash(files: string[][]): boolean {
  const names = new Set(files.map((parts) => parts.join("/").toLowerCase()));
  if (names.size < files.length) return true;
  // Looked at before anything is copied, as each system fails in its own way: Windows says EPERM, like for a real lack of rights.
  return [...names].some((n) => [...n.matchAll(/\//g)].some((slash) => names.has(n.slice(0, slash.index))));
}

/** Projects come after the sessions, as one without its project is only not shown, and before the automations, which run in one. */
function addCode(r: Run): void {
  const { data } = r;
  const code = r.all.items.filter((i) => i.kind === "code");
  const inFolder = (start: string) => code.filter((i) => i.id.startsWith(start)).map((i) => ({ ...i, name: i.id.slice(start.length) }));

  for (const s of inFolder("session/")) {
    const v = r.value(s.file);
    const made = ID.test(s.name) && isFields(v) && v.id === s.name ? sessionHere(v) : null;
    if (!made) {
      r.leave("code", isFields(v) && typeof v.title === "string" ? v.title : s.name);
      continue;
    }
    const folder = path.join(data, SESSIONS);
    const here = [".json", ".log"].some((end) => existsSync(path.join(folder, s.name + end)));
    if (here || r.known("code", s.id)) {
      r.count("code", s.id, "already");
      continue;
    }
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    write(path.join(folder, `${s.name}.json`), JSON.stringify(made));
    r.count("code", s.id, "added");
  }

  // What a rewind goes back to: git folders of the app's own, each whole or not at all.
  const snapshots = Map.groupBy(inFolder("snapshot/"), (i) => i.name.split("/")[0]);
  const broken = new Set(r.all.missed.filter((s) => s.id.startsWith("snapshot/")).map((s) => s.id.split("/")[1]));
  for (const [name, files] of snapshots) {
    const made = path.join(data, SNAPSHOTS, name);
    if (!SNAPSHOT.test(name) || broken.has(name) || clash(files.map((f) => f.name.split("/").slice(1)).filter(ofStore))) {
      if (!broken.has(name)) r.leave("code", name);
      continue;
    }
    if (existsSync(made) || r.known("code", `snapshot/${name}`)) continue;
    const half = `${made}.tmp`;
    rmSync(half, { recursive: true, force: true });
    for (const empty of ["objects", "refs"]) mkdirSync(path.join(half, empty), { recursive: true, mode: 0o700 });
    let config = storeConfig("");
    let whole = true;
    for (const f of files) {
      if (!whole) break;
      const parts = f.name.split("/").slice(1);
      // Names git gives its own files.
      if (!parts.length || parts.some((p) => !/^[\w@{}+=%~-][\w.@{}+=%~-]*$/.test(p) || p.endsWith("."))) whole = false;
      else if (parts.join("/") === "config") config = storeConfig(stagedBytes(data, f.file).toString("utf8"));
      else if (ofStore(parts)) {
        const to = path.join(half, ...parts);
        try {
          mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
          copyFileSync(stagedPath(data, f.file), to);
        } catch (e) {
          // A name that this disk doesn't take. Any other trouble is the disk's, and all of it is tried again.
          if (!["ENAMETOOLONG", "EINVAL", "ENOENT"].includes(String((e as NodeJS.ErrnoException).code))) throw e;
          whole = false;
        }
      }
    }
    if (whole && config && existsSync(path.join(half, "HEAD"))) {
      writeFileSync(path.join(half, "config"), config, { mode: 0o600 });
      renameSync(half, made);
      r.count("code", `snapshot/${name}`, "added", false);
    } else {
      rmSync(half, { recursive: true, force: true });
      r.leave("code", name);
    }
  }

  const isList = (v: unknown): v is Fields[] => Array.isArray(v);
  const list = (file: string, start: string) => {
    const at = path.join(data, file);
    const all = own(at, isList) ?? [];
    const before = all.length;
    const had = new Set(all.map((x) => x.id));
    // What is here already is counted, whatever it brings.
    const fresh = inFolder(start).flatMap((i) => {
      if (had.has(i.name) || r.known("code", i.id)) {
        r.count("code", i.id, "already");
        return [];
      }
      const v = r.value(i.file);
      return [{ ...i, v: isFields(v) && v.id === i.name && ID.test(i.name) ? v : null }];
    });
    type Fresh = (typeof fresh)[number];
    return {
      all,
      fresh,
      add: (i: Fresh, made: Fields | null) => {
        if (made) {
          all.push(made);
          r.count("code", i.id, "added");
        } else r.leave("code", typeof i.v?.name === "string" ? i.v.name : i.name);
      },
      keep: () => all.length > before && write(at, JSON.stringify(all)),
    };
  };

  const projects = list(CODE_PROJECTS_FILE, "project/");
  const project = (id: unknown) => projects.all.find((p) => p.id === id) as StoredProject | undefined;
  const automations = list(AUTOMATIONS, "automation/");
  // Rules, approvals and automations of the user's stay after their project is removed. They mustn't count for another folder that brings its id.
  const spokenFor = new Set<unknown>([...rulesHere(data), ...approvedHere(data), ...automations.all.map(projectOf)]);
  let trees = projects.fresh.filter((i) => i.v?.worktreeOf !== undefined);
  for (const i of projects.fresh.filter((i) => !trees.includes(i))) {
    projects.add(i, i.v && !spokenFor.has(i.name) ? projectHere(i.v) : null);
  }
  // One can be made from another, in any order.
  for (let next = trees; next.length; trees = trees.filter((i) => !next.includes(i))) {
    next = trees.filter((i) => project(i.v!.worktreeOf));
    for (const i of next) projects.add(i, spokenFor.has(i.name) ? null : worktreeHere(i.v!, project(i.v!.worktreeOf)!));
  }
  for (const i of trees) projects.add(i, null);
  projects.keep();

  for (const i of automations.fresh) {
    const where = i.v && project(projectOf(i.v));
    automations.add(i, where && !spokenFor.has(i.name) ? (automationHere(i.v!, where) as unknown as Fields | null) : null);
  }
  automations.keep();
}

/** The names in a file of settings; none when it isn't there or can't be read, as then nothing in it counts. */
function names(file: string, of: (v: { rules?: object }) => object | undefined): string[] {
  try {
    return Object.keys(of(JSON.parse(readFileSync(file, "utf8")) as object) ?? {});
  } catch {
    return [];
  }
}
/** The projects the user made rules for here. */
const rulesHere = (data: string) => names(path.join(data, CODE_SETTINGS), (v) => v.rules);
/** The projects and automations with something the user approved. Their ids are parts of the names (code/trust.ts); other parts are no ids of ours. */
const approvedHere = (data: string) => names(path.join(data, CODE_TRUST_FILE), (v) => v).flatMap((name) => name.split(/[:/]/));

const MOST_SERVERS = 20;

/** The servers with a tool that the user no longer wants to be asked about (code/remembered.ts). */
function askedNoMore(data: string, server: string): boolean {
  try {
    const { tools } = JSON.parse(readFileSync(path.join(data, REMEMBERED_FILE), "utf8")) as { tools?: unknown };
    return Array.isArray(tools) && tools.some((t) => String(t).startsWith(`mcp:${mcpToolName(server, "")}`));
  } catch {
    return false;
  }
}

/** Gives the ones it added. Remote servers only, by name, without headers: one that is a program is typed again (`again`), as it would run here. */
function addServers(r: Run): string[] {
  const items = r.all.items.filter((i) => i.kind === "servers");
  const added: string[] = [];
  if (!items.length) return added;
  const file = path.join(r.data, "mcp-servers.json");
  const mine = own(file, (v): v is { mcpServers: Fields } => isFields(v) && isFields(v.mcpServers)) ?? { mcpServers: {} };
  for (const i of items) {
    let server: McpServer | null;
    try {
      server = parseServer(i.id, r.value(i.file));
    } catch {
      server = null;
    }
    if (server?.type !== "http" || Object.keys(server.headers).length) r.leave("servers", i.id);
    else if (Object.hasOwn(mine.mcpServers, i.id) || r.known("servers", i.id)) r.count("servers", i.id, "already");
    else if (Object.keys(mine.mcpServers).length >= MOST_SERVERS || askedNoMore(r.data, i.id)) r.leave("servers", i.id);
    else {
      mine.mcpServers[i.id] = server;
      added.push(`${i.id}: ${server.url}`);
      r.count("servers", i.id, "added");
    }
  }
  if (added.length) write(file, `${JSON.stringify(mine, null, 2)}\n`);
  return added;
}
