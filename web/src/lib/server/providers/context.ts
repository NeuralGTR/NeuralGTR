import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { providerRefusal, readPolicy } from "@/lib/managed-policy";
import { decodeDeviceConnections, PROVIDERS_HEADER, type ResolvedConnection } from "@/lib/models/providers";

import { featuresOf } from "../accounts/http";
import type { UserRow } from "../accounts/store";
import { withSearchBackend, withSearchEngine } from "../search-backends";
import type { SearchBackend } from "@/lib/search/backends";

import { memberConnections } from "../sharing/model-shares";
import { relayAccount, relayConnections } from "./relay";
import { accountSearchBackend } from "./search-store";
import { accountConnections } from "./store";

/**
 * The provider connections of the request being handled. Model routes (chat, title, memory,
 * summary, models) run inside `withConnections`, so `chatCompletions` and `askModel` reach
 * external models wherever they are called from (the search layer included) without passing keys
 * around. Keys stay in memory for the request only.
 */
const store = new AsyncLocalStorage<Connections>();

/** `unread`: the account's couldn't be read, so one that is missing here may well still be connected. */
type Connections = ResolvedConnection[] & { unread?: boolean };

/**
 * This request's connections: the account's (when signed in; in NeuralGTR Desktop, through the service, relay.ts), with
 * the shared models it is a member of (docs/product/sharing.md#shared-models), then this device's.
 */
export async function requestConnections(request: Request, user: Pick<UserRow, "id"> | null): Promise<Connections> {
  const account = user ? (accountProvidersOn(request) ? await safe(() => accountAndShared(user.id)) : []) : await relayConnections();
  const ids = new Set(account.map((c) => c.id));
  const device = decodeDeviceConnections(request.headers.get(PROVIDERS_HEADER))
    .filter((c) => !ids.has(c.id))
    .map((c) => ({ ...c, headers: c.headers ?? {}, where: "device" as const }));
  // A team's managed policy (desktop app only, docs/product/code.md#managed-policy): connections it doesn't allow
  // are left out here, so no request reaches them whatever the page sends.
  const policy = readPolicy(process.env.NEURALGTR_MANAGED_POLICY);
  const all = [...account, ...device].filter((c) => !providerRefusal(policy, c));
  return (account as Connections).unread ? unread(all) : all;
}

/** Off in this browser (Settings → Your data): the account's keys, search engine and shared models stay out of its chats. */
const accountProvidersOn = (request: Request) => featuresOf(request).providers;

/** The account's own connections, then the shares it is in (an id it already has wins). */
export async function accountAndShared(userId: string): Promise<ResolvedConnection[]> {
  const [own, shared] = await Promise.all([accountConnections(userId), memberConnections(userId).catch(() => [])]);
  const ids = new Set(own.map((c) => c.id));
  return [...own, ...shared.filter((c) => !ids.has(c.id))];
}

const unread = (list: ResolvedConnection[]): Connections => Object.assign(list, { unread: true });

async function safe(fn: () => Promise<ResolvedConnection[]>): Promise<Connections> {
  try {
    return await fn();
  } catch {
    // An account key that can't be decrypted (the server key changed) must not break GTR chats.
    return unread([]);
  }
}

/**
 * Runs a model route with the request's connections, and its search engine for the search layer (search-backends.ts):
 * this device's, else the account's.
 */
export async function withConnections<T>(request: Request, user: Pick<UserRow, "id"> | null, fn: () => T | Promise<T>): Promise<T> {
  const connections = await requestConnections(request, user);
  return withSearchBackend(request, () => store.run(connections, fn), () => accountSearch(request, user));
}

/** The account's search engine for a request: read here when signed in, or through the service in NeuralGTR Desktop. */
export async function accountSearch(request: Request, user: Pick<UserRow, "id"> | null): Promise<SearchBackend | "relay" | null> {
  if (user) return accountProvidersOn(request) ? accountSearchBackend(user.id) : null;
  return (await relayAccount()).search ? "relay" : null;
}

/**
 * For work with no request behind it (a scheduled chat, lib/server/schedules/): only the account's connections and
 * search engine, since keys kept in a browser never reach the server outside a request.
 */
export async function withAccountConnections<T>(userId: string, fn: () => T | Promise<T>): Promise<T> {
  const connections = await safe(() => accountConnections(userId));
  // A key that can't be decrypted is no engine: the search goes to ours, as for a guest.
  const search = await accountSearchBackend(userId).catch(() => null);
  return withSearchEngine(search, () => store.run(connections, fn));
}

/** The account's connections couldn't be read for this request. */
export const connectionsUnread = (): boolean => store.getStore()?.unread === true;

export const currentConnections = (): ResolvedConnection[] => store.getStore() ?? [];
