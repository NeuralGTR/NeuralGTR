/**
 * The local API's rules (docs/product/local-models.md#a-local-api-for-other-apps), pure so they can be tested as tables:
 * its settings as read from disk or sent by the page, which requests it answers, and its lifecycle as a state machine
 * (web/AGENTS.md#lifecycles-are-state-machines). local-api.ts is the driver.
 *
 * Who may call it: programs on this computer that send the key. The server listens on 127.0.0.1 only; a request whose
 * Host isn't a loopback name is refused (a web page can't reach it through DNS rebinding), and a request a browser
 * sends from a page carries an Origin, which must be one the user listed. Everything fails closed.
 */

import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

import { localKeyOk as keyOk } from "@/lib/models/local-api";

import { GATEWAY_PATHS, modalities, pathsFor, type Runs } from "./local-jobs.js";

export interface ApiSettings {
  on: boolean;
  port: number;
  /** `ngtr-local-` and 43 base64url characters; empty until the API is first turned on. */
  key: string;
  /** Web pages allowed to call it (exact origins, `https://example.com`); none by default. */
  origins: string[];
  /**
   * The address it listens on: 127.0.0.1 when missing, always in the app. Only `ngtr models serve` sets another
   * (`serverSettings`, docs/product/local-models.md#running-on-a-server).
   */
  host?: string;
}

/** Away from the ports other local model servers use by default (Ollama 11434, LM Studio 1234, llama.cpp 8080). */
export const DEFAULT_PORT = 11800;
export const DEFAULT_SETTINGS: ApiSettings = { on: false, port: DEFAULT_PORT, key: "", origins: [] };
const MAX_ORIGINS = 20;

export { keyOk };
export const portOk = (p: unknown): p is number => typeof p === "number" && Number.isInteger(p) && p >= 1024 && p <= 65535;

/** A web origin as browsers send it: scheme, host and port only, no path, no wildcard. Null for anything else. */
export function originOf(text: unknown): string | null {
  if (typeof text !== "string" || text.length > 200 || text.includes("*")) return null;
  try {
    const u = new URL(text.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Settings from the decrypted file; anything unreadable becomes the default (off). */
export function settingsFrom(input: unknown): ApiSettings {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const key = keyOk(o.key) ? o.key : "";
  const origins = Array.isArray(o.origins) ? o.origins.map(originOf).filter((x): x is string => !!x) : [];
  return { on: o.on === true && !!key, port: portOk(o.port) ? o.port : DEFAULT_PORT, key, origins: [...new Set(origins)].slice(0, MAX_ORIGINS) };
}

/**
 * The page's change to the settings, checked whole: a port in range, origins that are origins (one bad line refuses the
 * change, so nothing is dropped without the user seeing it). The key never comes from the page.
 */
export function changeFrom(input: unknown, current: ApiSettings): ApiSettings | { error: "port" | "origin"; value?: string } {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const port = o.port === undefined ? current.port : o.port;
  if (!portOk(port)) return { error: "port" };
  let origins = current.origins;
  if (o.origins !== undefined) {
    if (!Array.isArray(o.origins) || o.origins.length > MAX_ORIGINS) return { error: "origin" };
    const lines = o.origins.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean);
    const bad = lines.find((x) => !originOf(x));
    if (bad !== undefined) return { error: "origin", value: bad };
    origins = [...new Set(lines.map((x) => originOf(x)!))];
  }
  return { ...current, on: typeof o.on === "boolean" ? o.on : current.on, port, origins };
}

/**
 * The server's settings (`ngtr models serve`, docs/product/local-models.md#running-on-a-server) from its options, checked
 * whole: an address that isn't loopback needs `allowNetwork` as well, so one option can't open it to a network by
 * mistake, and the key must be one the server made. A bad origin refuses them rather than being dropped.
 */
export function serverSettings(o: { host: string; port: unknown; allowNetwork: boolean; origins: string[]; key: string }): ApiSettings | { error: "host" | "network" | "port" | "origin" | "key"; value?: string } {
  const host = o.host.trim().replace(/^\[(.*)\]$/, "$1");
  if (host !== "localhost" && !isIP(host)) return { error: "host", value: o.host };
  if (!loopback(host) && !o.allowNetwork) return { error: "network", value: host };
  if (!portOk(o.port)) return { error: "port" };
  if (!keyOk(o.key)) return { error: "key" };
  const bad = o.origins.find((x) => !originOf(x));
  if (bad !== undefined || o.origins.length > MAX_ORIGINS) return { error: "origin", value: bad ?? "" };
  return { on: true, port: o.port, key: o.key, origins: [...new Set(o.origins.map((x) => originOf(x)!))], host };
}

// ---- Requests ----

export interface Asked {
  method: string;
  /** The path and query as sent. */
  url: string;
  host?: string;
  origin?: string;
  authorization?: string;
  /** Anthropic-style clients send the key here. */
  apiKey?: string;
}

export type Verdict =
  /** Answered by the API itself: the list of models. */
  | { ok: true; route: "models"; cors: string | null }
  /** Passed to the gateway at this path, which loads the model the request names. */
  | { ok: true; route: "forward"; path: string; cors: string | null }
  /** A browser's preflight from an allowed page. */
  | { ok: true; route: "preflight"; cors: string }
  | { ok: false; status: 400 | 401 | 403 | 404 | 405; reason: "host" | "origin" | "key" | "path" | "method"; cors: string | null };

function sameKey(given: string, key: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Addresses only this computer can reach. */
export const loopback = (host: string | undefined): boolean => host === undefined || host === "localhost" || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);

/**
 * Which requests the API answers, in the order it checks: host, origin, path, key. On loopback the `Host` must be a
 * loopback name (no DNS rebinding); listening on another address (the server, with `--allow-network`), it can't know the
 * names it is reached by, so any `Host` is taken and the key, required everywhere, is what guards it.
 */
export function check(r: Asked, s: ApiSettings): Verdict {
  const host = (r.host ?? "").toLowerCase();
  const named = host === `127.0.0.1:${s.port}` || host === `localhost:${s.port}` || host === `[::1]:${s.port}`;
  if (!named && (loopback(s.host) || !host)) return { ok: false, status: 403, reason: "host", cors: null };
  // No Origin: a program, not a page. With one, only a page the user listed, and only that page is told it may read.
  const cors = r.origin === undefined ? null : s.origins.includes(r.origin) ? r.origin : undefined;
  if (cors === undefined) return { ok: false, status: 403, reason: "origin", cors: null };
  const path = r.url.split("?")[0];
  if (r.method === "OPTIONS") return cors ? { ok: true, route: "preflight", cors } : { ok: false, status: 405, reason: "method", cors };
  const forward = GATEWAY_PATHS.includes(path);
  if (path !== "/v1/models" && !forward) return { ok: false, status: 404, reason: "path", cors };
  if ((path === "/v1/models" && r.method !== "GET") || (forward && r.method !== "POST")) return { ok: false, status: 405, reason: "method", cors };
  const bearer = /^Bearer (\S+)$/.exec(r.authorization ?? "")?.[1];
  const given = bearer ?? r.apiKey ?? "";
  if (!s.key || !given || !sameKey(given, s.key)) return { ok: false, status: 401, reason: "key", cors };
  return path === "/v1/models" ? { ok: true, route: "models", cors } : { ok: true, route: "forward", path, cors };
}

/** The headers that let an allowed page read the answer. */
export function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-api-key, anthropic-version, anthropic-beta",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

/** A model other programs may name. */
export interface ApiModel extends Runs {
  id: string;
  name: string;
  context: number | undefined;
  images?: boolean;
}

/**
 * `GET /v1/models`, in Anthropic's format when the client sends `anthropic-version`, else OpenAI's. OpenAI's list also says which paths each model answers (`endpoints`), so a tool, or `ngtr launch`,
 * can pick a chat model that speaks its format instead of an embedding model.
 */
export function modelList(models: ApiModel[], anthropic: boolean): unknown {
  if (anthropic) {
    const data = models.map((m) => ({ type: "model", id: m.id, display_name: m.name, created_at: "1970-01-01T00:00:00Z" }));
    return { data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null };
  }
  return { object: "list", data: models.map((m) => ({ id: m.id, object: "model", owned_by: "local", context_length: m.context, architecture: modalities(m.jobs, !!m.images), endpoints: pathsFor(m) })) };
}

// ---- The lifecycle ----

export type ApiState =
  | { status: "off" }
  | { status: "starting"; attempt: number; port: number }
  | { status: "on"; attempt: number; port: number }
  /** It couldn't listen (the port is taken); stays until the settings change. */
  | { status: "failed"; attempt: number; port: number; error: "in-use" | "other"; detail: string };

export type ApiEvent =
  | { type: "start"; attempt: number; port: number }
  | { type: "listening"; attempt: number }
  | { type: "failed"; attempt: number; code: string | undefined; detail: string }
  | { type: "stop" };

export const OFF: ApiState = { status: "off" };

export function transition(s: ApiState, e: ApiEvent): ApiState {
  switch (e.type) {
    case "start":
      return { status: "starting", attempt: e.attempt, port: e.port };
    case "listening":
      return s.status === "starting" && s.attempt === e.attempt ? { status: "on", attempt: s.attempt, port: s.port } : s;
    case "failed":
      return (s.status === "starting" || s.status === "on") && s.attempt === e.attempt
        ? { status: "failed", attempt: s.attempt, port: s.port, error: e.code === "EADDRINUSE" ? "in-use" : "other", detail: e.detail }
        : s;
    case "stop":
      return s.status === "off" ? s : OFF;
  }
}
