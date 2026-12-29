/** What the Electron app keeps as files, for the native one: NeuralGTR Code's data and your remote MCP servers. Only read. */

import { createReadStream } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import type { Automation } from "@/lib/agent/automations";

import { CODE_PROJECTS_FILE } from "../code/rules.js";
import { earlierModels, earlierOwn } from "../local-earlier.js";

import { AUTOMATIONS, SESSIONS, SNAPSHOT, SNAPSHOTS, ofStore, readSession, sessionFiles, turnedOff } from "./code-data.js";
import { jsonItem, type Again, type Item, type Source } from "./format.js";

/** Where MCP servers usually are; any other path may have been made for this user. */
const PLAIN_PATHS = /^\/(mcp\/?|sse\/?)?$/;

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";

export async function filesData(from: string, only?: "code"): Promise<Source> {
  const missed: Source["missed"] = [];
  const again: Again[] = [];
  const items: Item[] = [];
  const json = async (name: string, kind: "code" | "servers"): Promise<unknown> => {
    try {
      return JSON.parse(await readFile(path.join(from, name), "utf8"));
    } catch (e) {
      if (!missing(e)) missed.push({ kind, name, why: "unreadable" });
      return null;
    }
  };
  const names = async (folder: string): Promise<string[]> => {
    try {
      return await readdir(path.join(from, folder));
    } catch (e) {
      if (!missing(e)) missed.push({ kind: "code", name: folder, why: "unreadable" });
      return [];
    }
  };

  for (const { id, name } of sessionFiles(await names(SESSIONS)))
    items.push({ kind: "code", id: `session/${id}`, name, bytes: async function* () { yield Buffer.from(JSON.stringify(await readSession(path.join(from, SESSIONS, name)))); } });

  for (const name of (await names(SNAPSHOTS)).filter((n) => SNAPSHOT.test(n))) {
    const root = path.join(from, SNAPSHOTS, name);
    let files: string[];
    try {
      files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(root, path.join(f.parentPath, f.name)));
    } catch {
      missed.push({ kind: "code", name, why: "unreadable" });
      continue;
    }
    for (const f of files) {
      const parts = f.split(path.sep);
      // A lock is of a git that runs now. What the other app wouldn't take isn't sent.
      if (f.endsWith(".lock") || !(f === "config" || ofStore(parts))) continue;
      items.push({ kind: "code", id: `snapshot/${name}/${parts.join("/")}`, name, bytes: () => createReadStream(path.join(root, f)) });
    }
  }

  const list = async <T extends { id: string; name?: string }>(file: string, start: string, make: (v: T) => T) => {
    const all = await json(file, "code");
    for (const v of Array.isArray(all) ? (all as (T | null)[]) : []) if (typeof v?.id === "string") items.push(jsonItem("code", `${start}/${v.id}`, make(v), v.name));
  };
  await list<Automation>(AUTOMATIONS, "automation", turnedOff);
  await list<{ id: string }>(CODE_PROJECTS_FILE, "project", (p) => p);

  const servers = only ? {} : ((await json("mcp-servers.json", "servers")) as { mcpServers?: Record<string, { url?: unknown; headers?: object } | null> } | null)?.mcpServers ?? {};
  for (const [name, s] of Object.entries(servers)) {
    const url = typeof s?.url === "string" && URL.canParse(s.url) ? new URL(s.url) : null;
    // Any part of an address after its host may be a key, and a server without its headers isn't the same one: those are typed again.
    const plain = url && !url.search && !url.hash && !url.username && !url.password && PLAIN_PATHS.test(url.pathname);
    if (plain && !Object.keys(s?.headers ?? {}).length) items.push(jsonItem("servers", name, { type: "http", url: url.href }, name));
    else again.push({ what: "server", name });
  }

  // The native app takes these from this folder itself and names those that it can't. Where it doesn't see the folder, it has this.
  if (!only) {
    for (const m of earlierModels(from) ?? []) again.push({ what: "model", name: m.name });
    for (const m of earlierOwn(from)) again.push({ what: "own", name: m.name });
  }

  return {
    count: items.length,
    missed,
    again,
    items: (async function* () {
      yield* items;
    })(),
  };
}
