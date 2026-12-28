/**
 * Code sessions on disk (docs/product/agent-host.md#sessions-on-disk), for the host in the desktop app's background
 * process and `ngtr`: one file per session in the app's data folder, never in a project's `.neuralgtr/` folder (a
 * repository must not be able to grant itself anything).
 *
 * Two formats: a JSON file rewritten on each save (`<id>.json`; written to a temporary file and renamed into place, so
 * a crash mid-write leaves the previous version), or, with `log` on (`NEURALGTR_SESSION_LOG=1`), an append-only event
 * log (`<id>.log`, ./session-log.ts) that a save only adds to. A session still in the old format is read and moves to
 * the log on its next save.
 */

import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { MAX_AUTOMATIONS, type Automation } from "../automations";
import { readWorkspaces } from "@/lib/chat/projects";
import type { HostEnv } from "../host";
import type { CodeSession } from "../protocol";
import { sessionIndex, type SessionIndex } from "./search-index";
import { nextWrite, readLog, replayLog, written, type Written } from "./session-log";

/** Session ids are made by `newId` (letters and digits); anything else could name a path outside the folder. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function looksLikeSession(v: unknown): v is CodeSession {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<CodeSession>;
  return typeof s.id === "string" && SAFE_ID.test(s.id) && typeof s.projectId === "string" && Array.isArray(s.items) && typeof s.title === "string";
}

/** Sessions as files in `dir`, with the full-text index (`index.db`, ./search-index.ts) beside them. */
export function fileStore(dir: string, o: { log?: boolean } = {}): HostEnv["store"] {
  let writes = 0;
  // Opened on the first load, once the folder exists.
  let index: SessionIndex | null = null;
  // What each session's log holds now, and the save in progress per session (saves of one session go one at a time).
  const logs = new Map<string, Written>();
  const queue = new Map<string, Promise<void>>();
  const file = (id: string, ext: "json" | "log" = "json") => {
    if (!SAFE_ID.test(id)) throw new Error("Not a session id.");
    return path.join(dir, `${id}.${ext}`);
  };
  const atomic = async (target: string, text: string) => {
    const tmp = `${target}.${process.pid}.${++writes}.tmp`;
    await writeFile(tmp, text, { mode: 0o600 });
    await rename(tmp, target);
  };
  const rewrite = async (s: CodeSession) => {
    await atomic(file(s.id), JSON.stringify(s));
    // With the flag turned off again, a session kept as a log moves back to the whole file.
    if (logs.delete(s.id)) await rm(file(s.id, "log"), { force: true });
  };
  const appendLog = async (s: CodeSession) => {
    const next = nextWrite(logs.get(s.id), s, Date.now());
    if (next.restart) {
      await atomic(file(s.id, "log"), next.text);
      // Now in the log: the old whole-file copy goes.
      await rm(file(s.id), { force: true });
    } else if (next.text) await appendFile(file(s.id, "log"), next.text, { mode: 0o600 });
    logs.set(s.id, next.written);
  };
  return {
    async loadAll() {
      await mkdir(dir, { recursive: true });
      const found = new Map<string, CodeSession>();
      const names = await readdir(dir);
      // Logs first: a session in both formats (moved mid-way) is the log's.
      for (const name of [...names.filter((n) => n.endsWith(".log")), ...names.filter((n) => n.endsWith(".json"))]) {
        try {
          const text = await readFile(path.join(dir, name), "utf8");
          const s = name.endsWith(".log") ? replayLog(text) : (JSON.parse(text) as unknown);
          // A file that isn't a session (damaged, or put there by hand) is left alone, not loaded.
          if (!looksLikeSession(s) || !name.startsWith(`${s.id}.`) || found.has(s.id)) continue;
          found.set(s.id, { ...s, todos: Array.isArray(s.todos) ? s.todos : [] });
          // A log whose last line was cut off (a crash mid-append) starts over on the next save, so nothing is appended to the torn line.
          const whole = text.endsWith("\n") && readLog(text).length === text.split("\n").filter(Boolean).length;
          if (name.endsWith(".log") && whole) logs.set(s.id, { ...written(s, Buffer.byteLength(text)), base: Buffer.byteLength(JSON.stringify(s)) });
        } catch {
          // unreadable: skipped
        }
      }
      const out = [...found.values()];
      index ??= sessionIndex(dir);
      index.sync(out);
      return out;
    },
    async put(s) {
      file(s.id);
      // One at a time, or an older save could land after a newer one.
      const run = (queue.get(s.id) ?? Promise.resolve()).then(async () => {
        await mkdir(dir, { recursive: true });
        await (o.log ? appendLog(s) : rewrite(s));
      });
      queue.set(s.id, run.catch(() => undefined));
      await run;
      index?.put(s);
    },
    async delete(id) {
      await queue.get(id);
      await rm(file(id), { force: true });
      await rm(file(id, "log"), { force: true });
      logs.delete(id);
      index?.remove(id);
    },
    search: (query, projectId, limit) => index?.search(query, projectId, limit) ?? null,
  };
}

/** Writes `data` to `file` whole or not at all: a temporary file renamed over it, readable by this user only. */
async function writeJson(file: string, data: unknown, n: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${n}.tmp`;
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, file);
}

/**
 * The linked Code projects' context (`workspaces.set`, docs/product/web.md#projects): one JSON file in the app's data
 * folder, which `ngtr` reads too (desktop/cli/workspace.ts). Null when there is none yet.
 */
export function workspaceStore(file: string): NonNullable<HostEnv["workspaces"]> {
  let writes = 0;
  return {
    async load() {
      try {
        return readWorkspaces(JSON.parse(await readFile(file, "utf8")));
      } catch {
        return null;
      }
    },
    save: (map) => writeJson(file, map, ++writes),
  };
}

/** Automations (docs/product/code.md#automations): one JSON file in the app's data folder, written the same safe way. */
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
    save: (list) => writeJson(file, list, ++writes),
  };
}
