import "server-only";

import type { Aspect } from "@/lib/media/media";
import { ConnectionError, normalizeConnection, type ResolvedConnection } from "@/lib/models/providers";

import type { ChatBody } from "./shared";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Your account's providers in NeuralGTR Desktop (docs/product/desktop.md#your-accounts-providers). The app's bundled
 * server has no account, so it can't read their keys; the app's main process listens on loopback
 * (`NEURALGTR_ACCOUNT_RELAY`, with a per-launch secret) and passes these requests on to the signed-in service, which
 * makes them with the key (app/api/providers/relay). Off when the variable isn't set (the web app, ngtr), signed
 * out, or turned off in Settings → Your data: the list is then empty.
 */

export type RelayRequest =
  | { op: "chat"; id: string; model: string; body: ChatBody }
  | { op: "models"; id: string; all?: boolean }
  | { op: "image"; id: string; prompt: string; aspect: Aspect }
  | { op: "video"; id: string; prompt: string; aspect: Aspect; seconds: number }
  | { op: "poll"; id: string; job: string }
  /** One web search with the account's search engine (docs/product/search.md#search-backends); answers `{ hits }`. */
  | { op: "search"; query: string; extra: Record<string, string> };

export const RELAY_HEADER = "x-neuralgtr-relay";

const relay = () => {
  const url = process.env.NEURALGTR_ACCOUNT_RELAY ?? "";
  const secret = process.env.NEURALGTR_ACCOUNT_RELAY_SECRET ?? "";
  return url && secret ? { url, secret } : null;
};

/** NeuralGTR Desktop's way to the service is there (its main process listens). */
export const relayOn = () => relay() !== null;

/** One of the service's hosted endpoints (`/api/hosted/v1/<path>`), signed in or not; the main process sends it (desktop/src/account.ts). */
export function relayHosted(path: "search", body: unknown, signal: AbortSignal): Promise<Response> {
  const r = relay();
  if (!r) return Promise.reject(new Error(errorText("providers.serviceUnreachable")));
  return fetch(`${r.url}/hosted/v1/${path}`, { method: "POST", headers: { [RELAY_HEADER]: r.secret, "content-type": "application/json" }, body: JSON.stringify(body), signal });
}

/**
 * The account's connections, without keys, and whether it keeps a search engine (the main process keeps the list
 * fresh). Nothing when the relay is off or the service doesn't answer, which `unread` tells apart.
 */
export async function relayAccount(): Promise<{ connections: ResolvedConnection[]; search: boolean; unread?: boolean }> {
  const r = relay();
  const none = { connections: [], search: false };
  const unread = { ...none, unread: true };
  if (!r) return none;
  try {
    const res = await fetch(`${r.url}/api/providers`, { headers: { [RELAY_HEADER]: r.secret }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return unread;
    const data = (await res.json()) as { connections?: unknown; search?: unknown; shared?: unknown; unread?: unknown };
    if (data.unread === true && !(Array.isArray(data.connections) && data.connections.length)) return unread;
    const search = !!data.search && typeof data.search === "object";
    if (!Array.isArray(data.connections)) return { connections: [], search };
    // Shared models come without an address: the service has it, and every request goes there anyway.
    const shared = (Array.isArray(data.shared) ? data.shared : []).map((s) => (s && typeof s === "object" ? { baseUrl: "https://shared.invalid/v1", ...(s as object) } : s));
    const connections = [...data.connections, ...shared].flatMap((input) => {
      try {
        const c = normalizeConnection(input, { requireKey: false });
        // A made-up id would name nothing on the service: leave the entry out.
        if (c.id !== (input as { id?: unknown }).id) return [];
        return [{ id: c.id, kind: c.kind, label: c.label, baseUrl: c.baseUrl, models: c.models, key: "", headers: {}, where: "relay" as const }];
      } catch (e) {
        if (e instanceof ConnectionError) return [];
        throw e;
      }
    });
    return { connections, search, ...(data.unread === true ? { unread: true } : {}) };
  } catch {
    // The app is quitting or the service is down: GTR, local models and this device's keys still work.
    return unread;
  }
}

export async function relayConnections(): Promise<ResolvedConnection[] & { unread?: boolean }> {
  const { connections, unread } = await relayAccount();
  return unread ? Object.assign(connections, { unread }) : connections;
}

/** The provider's reply as the service passed it on (a stream, or a JSON error with its status). */
export async function relayFetch(req: RelayRequest, signal: AbortSignal): Promise<Response> {
  const r = relay();
  if (!r) return Response.json({ error: errorText("providers.accountUnavailable") }, { status: 404 });
  const res = await fetch(`${r.url}/api/providers/relay`, {
    method: "POST",
    headers: { [RELAY_HEADER]: r.secret, "content-type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  // fetch has already undone any compression: pass the body on without those headers.
  const headers = new Headers();
  for (const h of ["content-type", "cache-control"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}

/** A JSON relay reply, or its error as thrown text. */
export async function relayJson<T>(req: RelayRequest, signal: AbortSignal): Promise<T> {
  const res = await relayFetch(req, signal);
  const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!res.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : `Your account's provider didn't answer (${res.status}).`);
  return data;
}
