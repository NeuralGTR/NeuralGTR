/**
 * What a signed-in browser or desktop app does through the account, each with a switch in Settings → Your data
 * (docs/product/accounts.md#through-your-account). The choice belongs to that browser or app, not to the account, and is
 * enforced where the page can't get around it: by the server for a browser (a cookie, checked in
 * lib/server/accounts/http.ts and providers/context.ts), by the main process for NeuralGTR Desktop (desktop/src/account.ts).
 */

import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export const ACCOUNT_FEATURES = ["providers", "sync", "schedules", "sharing"] as const;
export type AccountFeature = (typeof ACCOUNT_FEATURES)[number];
export type AccountFeatures = Record<AccountFeature, boolean>;

/** What a request to a feature that is off gets back, in the page's own words. */
export const featureOffMessage = (id: AccountFeature, where: "app" | "browser") => errorText("accounts.featureOff", { id, where });

/** The saved switches (`{ off: [...] }`); anything unreadable leaves everything on. */
export function readFeatures(input: unknown): AccountFeatures {
  const off = input && typeof input === "object" && Array.isArray((input as { off?: unknown }).off) ? (input as { off: unknown[] }).off : [];
  return Object.fromEntries(ACCOUNT_FEATURES.map((f) => [f, !off.includes(f)])) as AccountFeatures;
}

export const savedFeatures = (f: AccountFeatures) => ({ off: ACCOUNT_FEATURES.filter((k) => !f[k]) });

/**
 * Which feature an account request belongs to: "account" for the account itself (always on), a feature for one that can
 * be turned off, or null for anything else. In NeuralGTR Desktop these are also the window's requests that go to the
 * service once signed in; the rest stay with the bundled server. Testing a provider key stays on this computer: a key
 * kept on this device must not reach the service.
 */
export function accountRoute(method: string, pathname: string): AccountFeature | "account" | null {
  if (pathname === "/api/auth/session") return method === "GET" ? "account" : null;
  if (pathname === "/api/sync") return method === "GET" || method === "POST" ? "sync" : null;
  // The account's changes as they happen (another device synced, or saved a provider or the search engine).
  if (pathname === "/api/sync/events") return method === "GET" ? "sync" : null;
  if (pathname === "/api/schedules" || pathname.startsWith("/api/schedules/")) return pathname !== "/api/schedules/tick" ? "schedules" : null;
  // Shared chats and reports about them live on the service: people on other devices read and write them there.
  if (pathname === "/api/shared" || pathname.startsWith("/api/shared/")) return "sharing";
  if (pathname === "/api/shared-projects") return "sharing";
  // Code sessions shared as links: the stripped copy lives on the service, where the link is opened.
  if (pathname === "/api/shared-sessions" || pathname.startsWith("/api/shared-sessions/")) return "sharing";
  if (pathname === "/api/reports") return method === "POST" ? "sharing" : null;
  // Listing, saving and removing the account's provider keys (Settings → Models); using them goes through the relay.
  if (pathname === "/api/providers") return method === "GET" || method === "POST" || method === "DELETE" ? "providers" : null;
  // Shared models (docs/product/sharing.md#shared-models): your shares and the ones you're in live on the service; their
  // chats go through the relay like your own providers', under the same switch.
  if (pathname === "/api/model-shares" || pathname === "/api/model-shares/join" || pathname === "/api/model-shares/members") return "providers";
  // The account's search engine (Settings → Tools → Search with); searching with it goes through the relay too.
  if (pathname === "/api/providers/search") return method === "GET" || method === "PUT" || method === "DELETE" ? "providers" : null;
  // The account's sections in Settings. Adding a passkey stays on the service's site: a passkey belongs to its address.
  if (pathname === "/api/account/passkeys") return method === "GET" ? "account" : null;
  if (pathname === "/api/account" || pathname.startsWith("/api/account/")) return "account";
  return null;
}
