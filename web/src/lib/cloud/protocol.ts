/**
 * What passes between the user's side and the tools-only worker in a cloud sandbox (docs/product/cloud-coding.md):
 * the one-use invitation the broker hands the sandbox, the messages inside the encrypted channel, the tools the worker
 * may run and how much output it may send. Isomorphic: the page, the server and the worker program use it.
 */

import { b64u, fromB64u, isOfferKey, isRoom } from "@/lib/pairing/channel";

import type { WorkerTool } from "./worker-tools";

/** The most output one tool call sends back; the rest is cut. */
export const MAX_OUTPUT = 64 * 1024;
/** A run's or a session's id: random, url-safe. */
const ID = /^[A-Za-z0-9_-]{16,64}$/;
export const isRunId = (s: unknown): s is string => typeof s === "string" && ID.test(s);
export const COMMIT = /^[0-9a-f]{40}$/;

/** The worker's one credential, from the broker through the provider's launch-secret channel. */
export interface Invitation {
  v: 1;
  run: string;
  session: string;
  /** The relay's origin: the one place the worker may connect to. */
  origin: string;
  room: string;
  /** The page's public key (its pairing offer). */
  key: string;
  commit: string;
  expiresAt: number;
}

const PREFIX = "ngtr-cloud-invite:";

export const encodeInvitation = (i: Invitation) => PREFIX + b64u(new TextEncoder().encode(JSON.stringify(i)));

/** The invitation in `text`, or null when it isn't a whole, well-formed one. */
export function decodeInvitation(text: string): Invitation | null {
  const t = text.trim();
  if (!t.startsWith(PREFIX) || t.length > 4096) return null;
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(new TextDecoder().decode(fromB64u(t.slice(PREFIX.length)))) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || r.v !== 1) return null;
  if (!isRunId(r.run) || !isRunId(r.session) || !isRoom(r.room) || !isOfferKey(r.key)) return null;
  if (typeof r.commit !== "string" || !COMMIT.test(r.commit)) return null;
  if (typeof r.expiresAt !== "number" || !Number.isFinite(r.expiresAt)) return null;
  if (typeof r.origin !== "string" || !relayAddress(r.origin)) return null;
  return { v: 1, run: r.run, session: r.session, origin: r.origin, room: r.room, key: r.key, commit: r.commit, expiresAt: r.expiresAt };
}

/** An https origin, or http on this machine for development; null otherwise. */
export function relayAddress(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password || u.origin !== raw) return null;
  return u.origin;
}

// ---- messages inside the channel ----

/** Worker → user's side, once, right after the channel opens: who it is and what it checked out. */
export interface Ready {
  t: "ready";
  run: string;
  session: string;
  commit: string;
}
/** User's side → worker. `id` only goes up. */
export interface ToolRequest {
  t: "tool";
  id: number;
  session: string;
  name: string;
  args: Record<string, unknown>;
}
export type ToolResult = { t: "result"; id: number; ok: true; output: string; cut: boolean } | { t: "result"; id: number; ok: false; error: string };

export type WorkerMessage = Ready | ToolResult;

function object(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A tool request as the worker reads it, or null for anything that isn't one. */
export function readRequest(text: string): ToolRequest | null {
  const m = object(text);
  if (m?.t !== "tool" || typeof m.id !== "number" || !Number.isSafeInteger(m.id) || m.id < 1) return null;
  if (typeof m.session !== "string" || typeof m.name !== "string") return null;
  const args = m.args && typeof m.args === "object" && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {};
  return { t: "tool", id: m.id, session: m.session, name: m.name, args };
}

/** A worker's message as the user's side reads it, or null. */
export function readWorkerMessage(text: string): WorkerMessage | null {
  const m = object(text);
  if (m?.t === "ready" && typeof m.run === "string" && typeof m.session === "string" && typeof m.commit === "string")
    return { t: "ready", run: m.run, session: m.session, commit: m.commit };
  if (m?.t !== "result" || typeof m.id !== "number") return null;
  if (m.ok === true && typeof m.output === "string") return { t: "result", id: m.id, ok: true, output: m.output.slice(0, MAX_OUTPUT), cut: m.cut === true };
  if (m.ok === false && typeof m.error === "string") return { t: "result", id: m.id, ok: false, error: m.error.slice(0, 2000) };
  return null;
}

/** The most text one argument may carry (a file's content, a patch); the relay's frames are smaller anyway. */
const MAX_TEXT = 1_000_000;

type Field = "path" | "path?" | "text" | "text?" | "short" | "short?" | "int?" | "bool?" | "files" | "edits";
/** Each tool's arguments and their kinds; `?` marks an optional one. Nothing else passes. */
const FIELDS: Record<WorkerTool, Record<string, Field>> = {
  git_status: {},
  list_dir: { path: "path?", depth: "int?" },
  read_file: { path: "path", offset: "int?", limit: "int?" },
  read_files: { files: "files" },
  outline: { path: "path" },
  glob: { pattern: "short", path: "path?" },
  grep: { pattern: "short", path: "path?", glob: "short?", ignore_case: "bool?" },
  git_diff: { staged: "bool?", path: "path?", ref: "short?", stat: "bool?" },
  git_log: { count: "int?", path: "path?" },
  edit_file: { path: "path", old_string: "text", new_string: "text", replace_all: "bool?" },
  multi_edit: { path: "path", edits: "edits" },
  write_file: { path: "path", content: "text" },
  apply_patch: { patch: "text" },
  move_file: { from: "path", to: "path" },
  delete_file: { path: "path" },
  run_command: { command: "text", timeout_ms: "int?" },
  start_background: { command: "text" },
  read_background: { id: "short" },
  stop_background: { id: "short" },
};

/** A path inside the checkout: relative, without `..` parts or a NUL (the tools also keep every path inside it). */
const relPath = (p: unknown): p is string =>
  typeof p === "string" && p.length <= 1024 && !p.startsWith("/") && !p.startsWith("\\") && !/^[A-Za-z]:/.test(p) && !p.split(/[\\/]/).includes("..") && !p.includes("\0");

function fieldOk(kind: Field, v: unknown): boolean {
  switch (kind.replace("?", "")) {
    case "path":
      return relPath(v);
    case "text":
      return typeof v === "string" && v.length <= MAX_TEXT;
    case "short":
      return typeof v === "string" && v.length <= 1024 && !v.includes("\0");
    case "int":
      return Number.isSafeInteger(v) && (v as number) >= 0;
    case "bool":
      return typeof v === "boolean";
    case "files":
      return (
        Array.isArray(v) &&
        v.length >= 1 &&
        v.length <= 20 &&
        v.every((f) => f && typeof f === "object" && Object.keys(f).every((k) => ["path", "offset", "limit"].includes(k)) && relPath(f.path) && ["offset", "limit"].every((k) => f[k] === undefined || (Number.isSafeInteger(f[k]) && f[k] >= 0)))
      );
    case "edits":
      return (
        Array.isArray(v) &&
        v.length >= 1 &&
        v.length <= 100 &&
        v.every(
          (e) =>
            e &&
            typeof e === "object" &&
            Object.keys(e).every((k) => ["old_string", "new_string", "replace_all"].includes(k)) &&
            typeof e.old_string === "string" &&
            typeof e.new_string === "string" &&
            e.old_string.length + e.new_string.length <= MAX_TEXT &&
            (e.replace_all === undefined || typeof e.replace_all === "boolean"),
        )
      );
  }
  return false;
}

/**
 * A tool's arguments, checked where they enter the worker against the tool's fields: every path relative and inside
 * the checkout, text within its size, numbers whole, nothing the tool doesn't take. Missing optional ones are left out
 * (`list_dir` gets its path and depth, 1 to 5). Null when they can't be used.
 */
export function cleanArgs(name: WorkerTool, args: Record<string, unknown>): Record<string, unknown> | null {
  const fields = FIELDS[name];
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(args)) if (!(key in fields) && args[key] !== undefined && args[key] !== null) return null;
  for (const [key, kind] of Object.entries(fields)) {
    const v = args[key];
    if (v === undefined || v === null) {
      if (!kind.endsWith("?")) return null;
      continue;
    }
    if (!fieldOk(kind, v)) return null;
    out[key] = v;
  }
  if (name === "list_dir") {
    const depth = out.depth === undefined ? 1 : (out.depth as number);
    if (depth < 1 || depth > 5) return null;
    return { path: (out.path as string | undefined) || ".", depth };
  }
  if ((name === "read_file" || name === "outline" || name === "delete_file") && !out.path) return null;
  return out;
}

/** Output cut to MAX_OUTPUT characters' worth of UTF-8 bytes. */
export function capOutput(text: string): { output: string; cut: boolean } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= MAX_OUTPUT) return { output: text, cut: false };
  // Cut on a whole character: the decoder drops a split one at the end.
  return { output: new TextDecoder().decode(bytes.slice(0, MAX_OUTPUT)).replace(/\uFFFD$/, ""), cut: true };
}
