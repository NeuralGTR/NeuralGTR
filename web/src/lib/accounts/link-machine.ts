/**
 * The /link page's lifecycle (docs/product/desktop.md#signing-in, and the extension's, docs/product/browser-extension.md#signing-in; web/AGENTS.md#lifecycles-are-state-machines): check
 * who is signed in (sending the person to sign-in and back if no one is), ask once whether to sign the app in, then
 * hand the browser back to the app on this computer. Pure; components/account/link-desktop.tsx is the driver.
 */

export interface LinkAsk {
  email: string;
  /** The app's name for itself, as it opened the page. */
  name: string;
}

export type LinkState =
  | { status: "loading"; attempt: number }
  /** Not signed in: the page sends the person to sign-in and back. */
  | { status: "sign-in" }
  | { status: "ask"; ask: LinkAsk; error: string | null }
  | { status: "deciding"; ask: LinkAsk; approve: boolean }
  /** The browser is on its way back to the app, which finishes signing in by itself. */
  | { status: "done"; approved: boolean; name: string; redirect: string }
  | { status: "failed"; error: string };

export type LinkEvent =
  | { type: "loaded"; attempt: number; email: string | null; name: string }
  | { type: "load-failed"; attempt: number; error: string }
  | { type: "decide"; approve: boolean }
  | { type: "decided"; redirect: string }
  | { type: "decide-failed"; error: string; gone: boolean };

export const startLink = (): LinkState => ({ status: "loading", attempt: 1 });

export type LinkParams = ({ port: string; client?: "cli" } | { extension: string }) & { state: string; challenge: string; name: string };

/**
 * The page's query, as far as the page can tell: the desktop app's `port` (with `client=cli`, ngtr's, which signs in
 * for chats and Code only: docs/product/desktop.md#ngtr-and-your-account), or the browser extension's id as
 * `extension` (docs/product/browser-extension.md#signing-in). The server checks it properly when the person decides.
 */
export function linkParams(q: URLSearchParams): LinkParams | null {
  const port = q.get("port");
  const extension = q.get("extension");
  const state = q.get("state") ?? "";
  const challenge = q.get("challenge") ?? "";
  if (!state || !challenge) return null;
  const name = (q.get("name") ?? "").slice(0, 60);
  // One client per link: a port and an extension together is no link at all (the server refuses it too).
  if (extension !== null && port !== null) return null;
  if (extension !== null) return /^[a-p]{32}$/.test(extension) ? { extension, state, challenge, name: name || "NeuralGTR for Chrome" } : null;
  if (port === null || !/^\d{4,5}$/.test(port)) return null;
  const client = q.get("client");
  if (client === "cli") return { port, client, state, challenge, name: name || "ngtr" };
  return client === null ? { port, state, challenge, name: name || "NeuralGTR Desktop" } : null;
}

export function transition(s: LinkState, ev: LinkEvent): LinkState {
  switch (ev.type) {
    case "loaded":
      if (s.status !== "loading" || s.attempt !== ev.attempt) return s;
      return ev.email ? { status: "ask", ask: { email: ev.email, name: ev.name }, error: null } : { status: "sign-in" };
    case "load-failed":
      return s.status === "loading" && s.attempt === ev.attempt ? { status: "failed", error: ev.error } : s;
    case "decide":
      // Claimed here, before the request: a second click finds "deciding" and does nothing.
      return s.status === "ask" ? { status: "deciding", ask: s.ask, approve: ev.approve } : s;
    case "decided":
      return s.status === "deciding" ? { status: "done", approved: s.approve, name: s.ask.name, redirect: ev.redirect } : s;
    case "decide-failed":
      if (s.status !== "deciding") return s;
      return ev.gone ? { status: "failed", error: ev.error } : { status: "ask", ask: s.ask, error: ev.error };
  }
}
