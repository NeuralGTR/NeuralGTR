/**
 * Code sessions on disk (docs/product/agent-host.md#sessions-on-disk), for the host in the desktop app's background
 * process: one JSON file per session in the app's data folder, never in a project's `.neuralgtr/` folder (a
 * repository must not be able to grant itself anything). Writes go to a temporary file first and are renamed into
 * place, so a crash mid-write leaves the previous version.
 */

import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { MAX_AUTOMATIONS, type Automation } from "../automations";
import type { HostEnv } from "../host";
import type { CodeSession } from "../protocol";
import { sessionIndex, type SessionIndex } from "./search-index";

/** Session ids are made by `newId` (letters and digits); anything else could name a path outside the folder. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function looksLikeSession(v: unknown): v is CodeSession {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<CodeSession>;
  return typeof s.id === "string" && SAFE_ID.test(s.id) && typeof s.projectId === "string" && Array.isArray(s.items) && typeof s.title === "string";
}

/** Sessions as files in `dir`, with the full-text index (`index.db`, ./search-index.ts) beside them. */
export function fileStore(dir: string): HostEnv["store"] {
  let writes = 0;
  // Opened on the first load, once the folder exists.
  let index: SessionIndex | null = null;
  const file = (id: string) => {
    if (!SAFE_ID.test(id)) throw new Error("Not a session id.");
    return path.join(dir, `${id}.json`);
  };
  return {
    async loadAll() {
      await mkdir(dir, { recursive: true });
      const out: CodeSession[] = [];
      for (const name of await readdir(dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const s = JSON.parse(await readFile(path.join(dir, name), "utf8")) as unknown;
          // A file that isn't a session (damaged, or put there by hand) is left alone, not loaded.
          if (looksLikeSession(s) && name === `${s.id}.json`) out.push({ ...s, todos: Array.isArray(s.todos) ? s.todos : [] });
        } catch {
          // unreadable: skipped
        }
      }
      index ??= sessionIndex(dir);
      index.sync(out);
      return out;
    },
    async put(s) {
      const target = file(s.id);
      await mkdir(dir, { recursive: true });
      const tmp = `${target}.${process.pid}.${++writes}.tmp`;
      await writeFile(tmp, JSON.stringify(s), { mode: 0o600 });
      await rename(tmp, target);
      index?.put(s);
    },
    async delete(id) {
      await rm(file(id), { force: true });
      index?.remove(id);
    },
    search: (query, projectId, limit) => index?.search(query, projectId, limit) ?? null,
  };
}

/** Automations (docs/product/desktop.md#automations): one JSON file in the app's data folder, written the same safe way. */
export function automationStore(file: string): NonNullable<HostEnv["automations"]> {
  let writes = 0;
  return {
    async load() {
      try {
        const list = JSON.parse(await readFile(file, "utf8")) as unknown;
        return Array.isArray(list)
          ? (list as Automation[]).filter((a) => a && typeof a.id === "string" && typeof a.prompt === "string" && a.schedule && a.ctx).slice(0, MAX_AUTOMATIONS)
          : [];
      } catch {
        return [];
      }
    },
    async save(list) {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${++writes}.tmp`;
      await writeFile(tmp, JSON.stringify(list), { mode: 0o600 });
      await rename(tmp, file);
    },
  };
}
