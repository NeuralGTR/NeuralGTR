/**
 * ngtr's account and its own models (docs/product/desktop.md#ngtr-and-your-account).
 *
 * `ngtr login` signs ngtr in to a NeuralGTR service the way the desktop app does (src/account.ts): a loopback port on
 * this computer, the service's /link page in the browser with a PKCE challenge, then the code and verifier traded for a
 * session. ngtr asks for `client=cli`, so the service gives it a bearer-only session: it chats and codes with the
 * account's models, keys and allowance, and can't change the account (web/src/lib/server/accounts/device-links.ts).
 *
 * `ngtr models add` keeps provider keys and OpenAI-compatible endpoints of ngtr's own. ngtr calls them from this
 * computer (cli/standalone.ts) and lists them beside the server's models; their keys are never sent to the server.
 * Both files are the user's alone (0600).
 */

import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { hostname } from "node:os";
import path from "node:path";

import { PROVIDERS, type ProviderKind, type ResolvedConnection } from "@/lib/models/providers";

import { linkPageUrl, readCallback } from "../src/account-rules.js";

export interface SavedAccount {
  /** The service's origin, e.g. https://neuralgtr.com. */
  server: string;
  token: string;
  email: string;
}

const accountPath = (dir: string) => path.join(dir, "account.json");

export function readAccount(dir: string): SavedAccount | null {
  try {
    const a = JSON.parse(readFileSync(accountPath(dir), "utf8")) as Partial<SavedAccount>;
    return typeof a.server === "string" && typeof a.token === "string" && typeof a.email === "string" ? { server: a.server, token: a.token, email: a.email } : null;
  } catch {
    return null;
  }
}

const writePrivate = (file: string, data: unknown) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });

/** A service address as typed: its origin, https only (http for this computer, a dev server), or null. */
export function serviceOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim().replace(/\/+$/, ""));
    if (u.username || u.password) return null;
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    return u.protocol === "https:" || (u.protocol === "http:" && local) ? u.origin : null;
  } catch {
    return null;
  }
}

const WAIT_MS = 5 * 60_000;

const page = (ok: boolean, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>ngtr</title><body style="font:16px system-ui;margin:4rem auto;max-width:28rem"><h1 style="font-size:1.3rem">${ok ? "ngtr is signed in" : "ngtr isn't signed in"}</h1><p>${text}</p>`;

/** Signs in through the browser; resolves to the saved account or rejects with a message for the user. */
export async function login(dir: string, server: string, open: (url: string) => void): Promise<SavedAccount> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(24).toString("base64url");
  const code = await new Promise<string>((resolve, reject) => {
    let used = false;
    const http = createServer((req, res) => {
      const reply = (status: number, html: string) => {
        res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
        res.end(html);
      };
      const got = req.method === "GET" && !used ? readCallback(new URL(req.url ?? "/", "http://127.0.0.1"), state) : null;
      if (!got) return reply(404, page(false, "This page isn't part of signing in."));
      used = true;
      clearTimeout(timer);
      http.close();
      if ("error" in got) {
        reply(200, page(false, `${got.error} You can close this tab.`));
        return reject(new Error(got.error));
      }
      reply(200, page(true, "You can close this tab and go back to your terminal."));
      resolve(got.code);
    });
    const timer = setTimeout(() => {
      http.close();
      reject(new Error("Signing in took too long. Run ngtr login again."));
    }, WAIT_MS);
    http.on("error", () => reject(new Error("ngtr couldn't wait for the browser on this computer.")));
    // Loopback only, on a port the system picks: nothing outside this computer can reach it.
    http.listen(0, "127.0.0.1", () => {
      const address = http.address();
      if (!address || typeof address === "string") return reject(new Error("ngtr couldn't wait for the browser on this computer."));
      open(linkPageUrl(server, { port: address.port, state, challenge, name: `ngtr on ${hostname().replace(/\.local$/, "")}`, client: "cli" }));
    });
  });
  const res = await fetch(`${server}/api/auth/device/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, verifier }) }).catch(() => null);
  if (!res) throw new Error(`Couldn't reach ${server}.`);
  const body = (await res.json().catch(() => ({}))) as { token?: string; user?: { email?: string }; error?: string };
  if (!res.ok || !body.token) throw new Error(body.error ?? `${server} didn't sign ngtr in (${res.status}).`);
  const account = { server, token: body.token, email: body.user?.email ?? "" };
  writePrivate(accountPath(dir), account);
  return account;
}

/** Ends the session on the service (best effort: offline, it ends by itself) and forgets it here. */
export async function logout(dir: string): Promise<SavedAccount | null> {
  const a = readAccount(dir);
  if (a) await fetch(`${a.server}/api/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${a.token}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  rmSync(accountPath(dir), { force: true });
  return a;
}

// ---------- ngtr's own models ----------

/** A provider added with `ngtr models add`: a preset with its key, or an OpenAI-compatible endpoint. */
export interface SavedProvider {
  /** The name it is listed and removed by: the provider's kind, or the endpoint's name. */
  name: string;
  kind: ProviderKind;
  key: string;
  baseUrl?: string;
  models?: string[];
}

const providersPath = (dir: string) => path.join(dir, "providers.json");

export function readProviders(dir: string): SavedProvider[] {
  try {
    const list = JSON.parse(readFileSync(providersPath(dir), "utf8")) as unknown;
    return Array.isArray(list) ? list.filter((p): p is SavedProvider => !!p && typeof p.name === "string" && typeof p.kind === "string" && Object.hasOwn(PROVIDERS, p.kind) && typeof p.key === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Adds (or replaces, by name) a provider. `what` is a provider's kind (`anthropic`, `openai`, ...) with a key, or an
 * http(s) address of an OpenAI-compatible server (`name` then names it). Returns the saved entry or an error message.
 */
export function addProvider(dir: string, what: string, o: { key?: string; name?: string; models?: string[] }): SavedProvider | { error: string } {
  const kinds = Object.keys(PROVIDERS).filter((k) => k !== "custom");
  let p: SavedProvider;
  if (/^https?:\/\//i.test(what)) {
    let u: URL;
    try {
      u = new URL(what.replace(/\/+$/, ""));
    } catch {
      return { error: `${what} isn't an address.` };
    }
    if (u.username || u.password) return { error: "Put the key in --key, not in the address." };
    const name = (o.name ?? u.hostname).trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40);
    p = { name, kind: "custom", key: o.key?.trim() ?? "", baseUrl: u.toString().replace(/\/+$/, ""), ...(o.models?.length ? { models: o.models } : {}) };
  } else {
    const kind = what.trim().toLowerCase();
    if (!kinds.includes(kind)) return { error: `${what} isn't a provider ngtr knows. Use one of ${kinds.join(", ")}, or an OpenAI-compatible server's address.` };
    if (!o.key?.trim()) return { error: `ngtr models add ${kind} needs --key (or the key on stdin).` };
    p = { name: kind, kind: kind as ProviderKind, key: o.key.trim() };
  }
  if (/\s/.test(p.key)) return { error: "That key has spaces in it." };
  writePrivate(providersPath(dir), [...readProviders(dir).filter((x) => x.name !== p.name), p]);
  return p;
}

export function removeProvider(dir: string, name: string): boolean {
  const list = readProviders(dir);
  const left = list.filter((x) => x.name !== name);
  if (left.length === list.length) return false;
  if (left.length) writePrivate(providersPath(dir), left);
  else rmSync(providersPath(dir), { force: true });
  return true;
}

/** Saved providers as connections for cli/standalone.ts, like env-keys.ts's. */
export function providerConnections(list: SavedProvider[]): ResolvedConnection[] {
  return list.map((p) => ({
    id: `ngtr${p.name}`.replace(/[^a-z0-9]/gi, "").slice(0, 20),
    kind: p.kind,
    label: p.kind === "custom" ? p.name : PROVIDERS[p.kind].label,
    baseUrl: p.baseUrl ?? PROVIDERS[p.kind].baseUrl,
    models: p.models ?? [],
    key: p.key,
    headers: {},
    where: "device" as const,
  }));
}

/** `ngtr models list`'s lines: names and where they go, never a key. */
export function providersText(list: SavedProvider[]): string {
  if (!list.length) return "No models added to ngtr. ngtr models add <provider> --key <key>, or ngtr models add <address> for an OpenAI-compatible server.\n";
  return `${list.map((p) => `${p.name.padEnd(14)} ${p.kind === "custom" ? p.baseUrl : PROVIDERS[p.kind].label}${p.key ? "" : " (no key)"}`).join("\n")}\n`;
}
