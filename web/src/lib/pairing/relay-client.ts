/**
 * Talking to the phone relay (app/api/relay, docs/product/phone.md#the-relay) from the phone's page or the desktop
 * app's agent host: one listening stream per side, read with fetch (so it works the same in a browser and in Node),
 * reconnected with a growing wait when it drops, and frames posted one request each.
 */

import type { Role } from "./channel";

/** Where a relay is: an https address, or http on this machine for development. Null when it isn't one. */
export function relayOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export type RelayState = "connecting" | "online" | "offline" | "off";

export interface RelayLink {
  post(frame: string): Promise<void>;
  close(): void;
}

export interface RelayOptions {
  origin: string;
  room: string;
  as: Role;
  onFrame: (frame: string) => void;
  /** The stream is up (first time or again): the side sends its `open` now. */
  onOnline: () => void;
  onState?: (s: RelayState) => void;
}

/** Thrown by `post` with the relay's own words ("The phone isn't connected."). */
export class RelayPostError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function connectRelay(o: RelayOptions): RelayLink {
  const url = `${o.origin}/api/relay/${o.room}?as=${o.as}`;
  let stopped = false;
  let abort: AbortController | null = null;
  let wait = 1_000;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const again = () => {
    if (stopped) return;
    o.onState?.("offline");
    timer = setTimeout(() => void listen(), wait);
    wait = Math.min(wait * 2, 30_000);
  };

  async function listen() {
    if (stopped) return;
    o.onState?.("connecting");
    abort = new AbortController();
    try {
      const res = await fetch(url, {
        signal: abort.signal,
        headers: { Accept: "text/event-stream" },
        cache: "no-store",
      });
      if (res.status === 404) {
        // The relay is turned off on that server: try now and then, not every second.
        o.onState?.("off");
        wait = 60_000;
        timer = setTimeout(() => void listen(), wait);
        return;
      }
      if (!res.ok || !res.body) return again();
      wait = 1_000;
      o.onState?.("online");
      o.onOnline();
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const event = buf.slice(0, i);
          buf = buf.slice(i + 2);
          for (const line of event.split("\n")) if (line.startsWith("data: ")) o.onFrame(line.slice(6));
        }
        if (buf.length > 1024 * 1024) break; // not the relay's stream
      }
    } catch {
      // dropped or stopped
    }
    again();
  }

  void listen();
  return {
    async post(frame) {
      const res = await fetch(url, {
        method: "POST",
        body: frame,
        headers: { "Content-Type": "text/plain" },
        cache: "no-store",
      });
      if (res.ok) return;
      const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The relay didn't take the message.";
      throw new RelayPostError(error, res.status);
    },
    close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      abort?.abort();
    },
  };
}
