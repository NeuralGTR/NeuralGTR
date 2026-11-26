/**
 * How `agent-protocol/v1` travels over a byte stream or a socket (docs/product/agent-host.md#the-wire): JSON messages,
 * one per line on stdio, one per frame on a WebSocket. `serveHost` is the host's side, `createClient` in sdk.ts the
 * client's. A client sends `subscribe` with the last `seq` it has and gets either the events it missed or a whole
 * snapshot; events follow as they happen, and commands are answered by id.
 */

import type { AgentHost } from "./host";
import { COMMAND_TYPES, PROTOCOL, type HostCommand, type HostEvent, type HostView } from "./protocol";

export type ClientMessage =
  | { t: "subscribe"; id: number; since: number }
  | { t: "command"; id: number; cmd: HostCommand };

export type Caught = { events: HostEvent[] } | { snapshot: HostView };

export type ServerMessage =
  /** First message on a new connection. */
  | { t: "hello"; protocol: typeof PROTOCOL }
  | { t: "reply"; id: number; ok: true; value: unknown }
  | { t: "reply"; id: number; ok: false; error: string }
  | { t: "event"; ev: HostEvent };

/** The largest message a host takes from a client (a message with attached images can be a few MB). */
export const MAX_MESSAGE = 32 * 1024 * 1024;

/** A client's message, checked: null when it isn't one. Command fields are checked further by the host. */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  const m = (typeof raw === "string" ? safeJson(raw) : raw) as Partial<Record<string, unknown>> | null;
  if (!m || typeof m !== "object" || typeof m.id !== "number" || !Number.isSafeInteger(m.id)) return null;
  if (m.t === "subscribe") return typeof m.since === "number" && m.since >= 0 ? { t: "subscribe", id: m.id, since: m.since } : null;
  if (m.t === "command") {
    const cmd = m.cmd as { type?: unknown } | null;
    return cmd && typeof cmd === "object" && typeof cmd.type === "string" && COMMAND_TYPES.has(cmd.type as HostCommand["type"]) ? { t: "command", id: m.id, cmd: cmd as HostCommand } : null;
  }
  return null;
}

function safeJson(s: string): unknown {
  if (s.length > MAX_MESSAGE) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export interface Connection {
  /** A message from the client (a parsed object or a JSON string). */
  receive(raw: unknown): void;
  close(): void;
}

/**
 * Serves one client: `send` delivers a message to it. Commands may be limited to `allow` (a paired phone gets fewer
 * than the window). Events reach the client only after it subscribed, so it never applies an event before its start.
 */
export function serveHost(host: AgentHost, send: (m: ServerMessage) => void, allow: ReadonlySet<HostCommand["type"]> = COMMAND_TYPES): Connection {
  let unsubscribe: (() => void) | null = null;
  let closed = false;
  const reply = (id: number, work: () => Promise<unknown>) =>
    void work().then(
      (value) => !closed && send({ t: "reply", id, ok: true, value: value ?? null }),
      (e: unknown) => !closed && send({ t: "reply", id, ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
  send({ t: "hello", protocol: PROTOCOL });
  return {
    receive(raw) {
      if (closed) return;
      const data = typeof raw === "string" ? safeJson(raw) : raw;
      const m = parseClientMessage(data);
      if (!m) {
        const id = (data as { id?: unknown } | null)?.id;
        if (typeof id === "number") send({ t: "reply", id, ok: false, error: "Not a protocol message." });
        return;
      }
      if (m.t === "subscribe")
        return reply(m.id, async () => {
          await host.load();
          unsubscribe?.();
          // Taken and subscribed with no await between, so no event falls in the gap.
          const missed = host.since(m.since);
          const caught: Caught = missed && m.since > 0 ? { events: missed } : { snapshot: host.snapshot() };
          unsubscribe = host.subscribe((ev) => !closed && send({ t: "event", ev }));
          return caught;
        });
      if (!allow.has(m.cmd.type)) return send({ t: "reply", id: m.id, ok: false, error: "This client can't do that." });
      reply(m.id, async () => {
        await host.load();
        return host.handle(m.cmd);
      });
    },
    close() {
      closed = true;
      unsubscribe?.();
    },
  };
}
