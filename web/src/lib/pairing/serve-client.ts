/**
 * The client's side of `ngtr serve` (lib/pairing/serve-protocol.ts), for the Code page it serves, the SDK (sdk/) and
 * anything else with a global WebSocket: connects with a key or token, stays connected (a dropped socket is tried
 * again, waiting longer each time) and catches up from its last event, or from the start when the server restarted.
 */

import { PROTOCOL } from "@/lib/agent/protocol";
import { createClient, ProtocolError, type AgentClient, type Transport } from "@/lib/agent/sdk";
import type { ServerMessage } from "@/lib/agent/wire";

import { SERVE_SESSION, SERVE_SOCKET, socketProtocols, type ServeHello } from "./serve-protocol";

export type ServeState =
  | { status: "connecting" }
  /** The view is current and commands go through. */
  | { status: "live" }
  /** The connection dropped (or the server isn't there yet): trying again. */
  | { status: "lost"; error: string }
  /** The server doesn't take this key or token (any more), or speaks another protocol: it isn't tried again. */
  | { status: "refused"; error: string }
  | { status: "closed" };

export interface ServeLink {
  client: AgentClient;
  state(): ServeState;
  close(): void;
}

const FIRST_WAIT_MS = 500;
const MAX_WAIT_MS = 15_000;
const LOST = "The connection to ngtr serve was lost.";

export function connectServe(o: { origin: string; token: string; onState?: (s: ServeState) => void }): ServeLink {
  const url = new URL(SERVE_SOCKET, o.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  let state: ServeState = { status: "connecting" };
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_WAIT_MS;
  let instance: string | null = null;

  const set = (next: ServeState) => {
    if (state.status === "closed" || state.status === "refused") return;
    state = next;
    o.onState?.(next);
  };
  // Nothing is sent before a socket is up: the client is given a transport for each one below.
  const client = createClient({
    send: () => {
      throw new Error("Not connected to ngtr serve.");
    },
    onMessage: () => () => {},
  });

  const again = async (attempt: WebSocket, opened: boolean) => {
    if (socket !== attempt) return;
    socket = null;
    if (!opened) {
      // A browser doesn't say why a socket was refused; the session route does.
      const res = await fetch(new URL(SERVE_SESSION, o.origin), { headers: { authorization: `Bearer ${o.token}` }, cache: "no-store" }).catch(() => null);
      if (res?.status === 401) return set({ status: "refused", error: "ngtr serve doesn't know this key or browser." });
    }
    if (state.status === "closed" || state.status === "refused") return;
    set({ status: "lost", error: LOST });
    timer = setTimeout(open, wait);
    wait = Math.min(wait * 2, MAX_WAIT_MS);
  };

  function open(): void {
    const ws = new WebSocket(url, socketProtocols(o.token));
    socket = ws;
    let opened = false;
    const handlers = new Set<(m: ServerMessage) => void>();
    const gone = new Set<(reason: string) => void>();
    let fresh = false;
    const transport: Transport = {
      send: (m) => {
        if (ws.readyState !== WebSocket.OPEN) throw new Error(LOST);
        // The numbers of a server that started again say nothing about this one's: ask for everything.
        ws.send(JSON.stringify(m.t === "subscribe" && fresh ? { ...m, since: 0 } : m));
      },
      onMessage: (fn) => {
        handlers.add(fn);
        return () => handlers.delete(fn);
      },
      onClose: (fn) => void gone.add(fn),
    };
    ws.onmessage = (e) => {
      let m: ServerMessage | ServeHello;
      try {
        m = JSON.parse(String(e.data)) as ServerMessage | ServeHello;
      } catch {
        return;
      }
      if (m.t !== "hello") {
        for (const h of handlers) h(m);
        return;
      }
      if (m.protocol !== PROTOCOL) {
        set({ status: "refused", error: new ProtocolError(`ngtr serve speaks ${m.protocol}, this client ${PROTOCOL}.`).message });
        return ws.close();
      }
      opened = true;
      const id = (m as Partial<ServeHello>).instance ?? null;
      fresh = instance !== null && id !== instance;
      instance = id;
      client.connect(transport).then(
        () => {
          if (socket !== ws) return;
          wait = FIRST_WAIT_MS;
          set({ status: "live" });
        },
        () => ws.close(),
      );
    };
    ws.onclose = () => {
      for (const fn of gone) fn(LOST);
      void again(ws, opened);
    };
  }
  open();

  return {
    client,
    state: () => state,
    close() {
      set({ status: "closed" });
      clearTimeout(timer);
      const ws = socket;
      socket = null;
      ws?.close();
    },
  };
}
