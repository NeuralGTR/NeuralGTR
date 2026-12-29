/**
 * Connecting and removing a connector in Settings → Connectors (docs/product/connectors.md), as a state machine
 * (web/AGENTS.md#lifecycles-are-state-machines). A connector is one of your MCP servers, so connecting saves your
 * whole server list with it added (the desktop app keeps the stored secrets of the others: their names go back with
 * null values), then, for one that signs in with OAuth, opens its sign-in. The driver is the component's hook.
 */

import type { McpServerInput, McpServerView } from "@/lib/agent/sessions";

import { sameUrl, tokenHeader, type Connector } from "./directory";

/** What is being connected: a directory entry (with the token the user pasted), or a custom address. */
export type Target = { kind: "connector"; connector: Connector; token: string } | { kind: "custom"; name: string; url: string; headers: Record<string, string> };

export type ConnectState =
  | { status: "idle"; attempt: number }
  | { status: "working"; attempt: number; name: string; step: "saving" | "signingIn" | "removing" }
  | { status: "failed"; attempt: number; name: string; error: string };

export type ConnectEvent =
  | { type: "connect"; name: string }
  | { type: "remove"; name: string }
  | { type: "saved"; attempt: number; signIn: boolean }
  | { type: "done"; attempt: number }
  | { type: "failed"; attempt: number; error: string }
  | { type: "dismiss" };

export type ConnectEffect = { type: "save" } | { type: "signIn"; name: string } | { type: "remove"; name: string };

export const IDLE: ConnectState = { status: "idle", attempt: 0 };

export function transition(state: ConnectState, event: ConnectEvent): { state: ConnectState; effects: ConnectEffect[] } {
  const same = { state, effects: [] };
  switch (event.type) {
    case "connect":
    case "remove": {
      // One change at a time: the list is saved whole, so two at once would lose one.
      if (state.status === "working") return same;
      const attempt = state.attempt + 1;
      return event.type === "connect"
        ? { state: { status: "working", attempt, name: event.name, step: "saving" }, effects: [{ type: "save" }] }
        : { state: { status: "working", attempt, name: event.name, step: "removing" }, effects: [{ type: "remove", name: event.name }] };
    }
    case "saved":
      if (state.status !== "working" || state.attempt !== event.attempt || state.step !== "saving") return same;
      if (!event.signIn) return { state: { status: "idle", attempt: state.attempt }, effects: [] };
      return { state: { ...state, step: "signingIn" }, effects: [{ type: "signIn", name: state.name }] };
    case "done":
      if (state.status !== "working" || state.attempt !== event.attempt) return same;
      return { state: { status: "idle", attempt: state.attempt }, effects: [] };
    case "failed":
      if (state.status !== "working" || state.attempt !== event.attempt) return same;
      return { state: { status: "failed", attempt: state.attempt, name: state.name, error: event.error }, effects: [] };
    case "dismiss":
      return state.status === "failed" ? { state: { status: "idle", attempt: state.attempt }, effects: [] } : same;
  }
}

/** The server being worked on, for the busy label on its row. */
export const busyName = (s: ConnectState): string | null => (s.status === "working" ? s.name : null);

/** A saved server as it goes back in a save: its stored values kept (null), nothing retyped. */
export function keepInput(v: McpServerView): McpServerInput {
  return v.type === "stdio"
    ? { name: v.name, type: "stdio", command: v.command ?? "", args: v.args ?? [], env: Object.fromEntries(v.envKeys.map((k) => [k, null])) }
    : { name: v.name, type: "http", url: v.url ?? "", headers: Object.fromEntries(v.headerKeys.map((k) => [k, null])) };
}

/** A name for the new server that no saved one uses: the connector's id, else id-2, id-3... */
export function freeName(base: string, saved: readonly McpServerView[]): string {
  const taken = new Set(saved.map((s) => s.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Your server list with the target added (or the same connector's saved server updated, e.g. a new token). Returns
 * the name it is saved under and whether it then signs in with OAuth.
 */
export function withTarget(saved: readonly McpServerView[], target: Target): { servers: McpServerInput[]; name: string; signIn: boolean } {
  const url = target.kind === "connector" ? target.connector.url : target.url;
  const existing = saved.find((s) => s.type === "http" && !!s.url && sameUrl(s.url, url));
  const name = existing?.name ?? freeName(target.kind === "connector" ? target.connector.id : target.name, saved);
  const headers = target.kind === "connector" ? tokenHeader(target.connector, target.token) : target.headers;
  const added: McpServerInput = { name, type: "http", url, headers: Object.keys(headers).length || !existing ? headers : Object.fromEntries(existing.headerKeys.map((k) => [k, null])) };
  const servers = [...saved.filter((s) => s.name !== name).map(keepInput), added];
  // A custom address may sign in with OAuth or not; the first message tells (it asks for a sign-in then).
  return { servers, name, signIn: target.kind === "connector" && target.connector.auth === "oauth" };
}
