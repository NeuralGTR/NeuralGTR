/**
 * The agent SDK (docs/product/agent-host.md#sdk), experimental: a small typed client for `agent-protocol/v1`. It works
 * over any transport that carries JSON messages both ways (stdio lines, a WebSocket, a MessagePort). It keeps a view
 * of the host (sessions, running turns, automations) folded from events, sends commands and waits for their answers,
 * and catches up from its last `seq` when it connects again.
 *
 *   const client = createClient(transport);
 *   await client.connect();
 *   await client.command({ type: "session.send", id, text: "Fix the failing test", ctx });
 */

import { applyEvent, emptyView, PROTOCOL, type HostCommand, type HostEvent, type HostResults, type HostView } from "./protocol";
import type { Caught, ClientMessage, ServerMessage } from "./wire";

export interface Transport {
  send(m: ClientMessage): void;
  /** Messages from the host; returns a function that stops listening. */
  onMessage(fn: (m: ServerMessage) => void): () => void;
  /** Called once when the connection is gone. */
  onClose?(fn: (reason: string) => void): void;
}

export interface AgentClient {
  /** Subscribes (again) from the last `seq` this client has; resolves with the view once it is current. */
  connect(transport?: Transport): Promise<HostView>;
  command<C extends HostCommand>(cmd: C): Promise<HostResults[C["type"]]>;
  /** A call to the desktop app, where the host serves them to this client (docs/product/remote.md). */
  call<T = unknown>(channel: string, arg?: unknown): Promise<T>;
  view(): HostView;
  /** Called after every change to the view. */
  onChange(fn: (view: HostView) => void): () => void;
}

export class ProtocolError extends Error {}

export function createClient(first: Transport): AgentClient {
  let transport = first;
  let off: (() => void) | null = null;
  let view = emptyView();
  let nextId = 0;
  // Events that arrive while catching up (between the subscribe and its answer) wait and go on top of it.
  let early: HostEvent[] | null = null;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Set<(v: HostView) => void>();
  const set = (next: HostView) => {
    if (next === view) return;
    view = next;
    for (const fn of listeners) fn(view);
  };

  const attach = (t: Transport) => {
    off?.();
    transport = t;
    off = t.onMessage((m) => {
      if (m.t === "event") {
        if (early) early.push(m.ev);
        else set(applyEvent(view, m.ev));
        return;
      }
      if (m.t === "hello") {
        if (m.protocol !== PROTOCOL) for (const w of waiting.values()) w.reject(new ProtocolError(`The host speaks ${m.protocol}, this client ${PROTOCOL}.`));
        return;
      }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.ok) w?.resolve(m.value);
      else w?.reject(new Error(m.error));
    });
    t.onClose?.((reason) => {
      for (const w of waiting.values()) w.reject(new Error(reason));
      waiting.clear();
    });
  };

  type Outgoing = ClientMessage extends infer M ? (M extends ClientMessage ? Omit<M, "id"> : never) : never;
  const request = <T>(m: Outgoing) =>
    new Promise<T>((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      transport.send({ ...m, id } as ClientMessage);
    });

  attach(first);
  return {
    async connect(t) {
      if (t) attach(t);
      early = [];
      try {
        const caught = await request<Caught>({ t: "subscribe", since: view.seq });
        const base = "snapshot" in caught ? { ...caught.snapshot, loaded: true } : caught.events.reduce(applyEvent, view);
        set(early.reduce(applyEvent, base));
      } finally {
        early = null;
      }
      return view;
    },
    command: (cmd) => request({ t: "command", cmd }),
    call: (channel, arg) => request({ t: "call", channel, arg }),
    view: () => view,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
