/**
 * Paired phones in the agent host (docs/product/phone.md): each pairing is a room on its relay, joined as the
 * desktop side, with an end-to-end encrypted channel (lib/pairing/channel.ts) carrying `agent-protocol/v1` the same
 * way stdio and the window do (wire.ts), limited to what a phone may do. The main process keeps the pairings
 * (encrypted with the OS keychain) and sends the list here; a new pairing made here goes back to it to be stored.
 */

import { randomUUID } from "node:crypto";

import { createChannel, exportKey, importKey, offerToFragment, startPairing } from "@/lib/pairing/channel";
import { PAIRING_TTL_MS, PHONE_COMMANDS, WATCH_ONLY, type PhonePairing } from "@/lib/pairing/pairing";
import { connectRelay, relayOrigin, RelayPostError, type RelayLink, type RelayState } from "@/lib/pairing/relay-client";

import type { AgentHost } from "../host";
import { serveHost, type Connection } from "../wire";

export interface PhoneLinks {
  /** The pairings as stored now: connects new ones, drops removed ones, reconnects changed ones. */
  set(list: PhonePairing[]): void;
  /** Opens a pairing link for a phone to scan; `onPaired` hears when one joins. One at a time. */
  pair(relay: string, canAct: boolean): Promise<{ link: string; expiresAt: number }>;
  cancel(): void;
  stop(): void;
}

export function phoneLinks(host: AgentHost, onPaired: (p: PhonePairing) => void): PhoneLinks {
  const links = new Map<string, { same: string; close: () => void }>();
  let pending: { close: () => void } | null = null;

  function connect(p: PhonePairing): () => void {
    let stopped = false;
    let relay: RelayLink | null = null;
    let conn: Connection | null = null;
    void importKey(p.key).then((key) => {
      if (stopped) return;
      const drop = () => {
        conn?.close();
        conn = null;
      };
      const channel = createChannel({
        room: p.room,
        key,
        role: "desktop",
        post: (f) => relay!.post(f),
        onMessage: (text) => conn?.receive(text),
        // The phone opened the page again: a fresh protocol connection, which it subscribes on.
        onPeer: () => {
          drop();
          conn = serveHost(
            host,
            (m) =>
              void channel.send(JSON.stringify(m)).catch((e: unknown) => {
                // The phone left: stop sending until it opens again (it catches up from its last seq).
                if (e instanceof RelayPostError && e.status === 409) drop();
              }),
            p.canAct ? PHONE_COMMANDS : WATCH_ONLY,
          );
        },
      });
      relay = connectRelay({
        origin: p.relay,
        room: p.room,
        as: "desktop",
        onFrame: (f) => void channel.receive(f),
        // Our side is up: say so. Nobody may be listening yet; the phone's own open then reaches us.
        onOnline: () => void channel.open().catch(() => {}),
      });
    });
    return () => {
      stopped = true;
      conn?.close();
      relay?.close();
    };
  }

  const cancel = () => {
    pending?.close();
    pending = null;
  };

  return {
    set(list) {
      const next = new Map(list.map((p) => [p.id, p]));
      for (const [id, l] of links) {
        const p = next.get(id);
        if (p && JSON.stringify(p) === l.same) continue;
        l.close();
        links.delete(id);
      }
      for (const p of list) if (!links.has(p.id)) links.set(p.id, { same: JSON.stringify(p), close: connect(p) });
    },
    async pair(raw, canAct) {
      cancel();
      const origin = relayOrigin(raw);
      if (!origin) throw new Error("Give the relay's address, starting with https://.");
      const offer = await startPairing();
      const expiresAt = Date.now() + PAIRING_TTL_MS;
      let done = false;
      let up: (s: RelayState) => void = () => {};
      const first = new Promise<RelayState>((resolve) => (up = resolve));
      const relay = connectRelay({
        origin,
        room: offer.offer.room,
        as: "desktop",
        onOnline: () => {},
        onState: (s) => s !== "connecting" && up(s),
        // The first join that proves it has the link's key is the phone; nothing else is taken.
        onFrame: (frame) =>
          void offer.accept(frame).then(async (a) => {
            if (!a || done || Date.now() > expiresAt) return;
            done = true;
            close();
            onPaired({
              id: randomUUID(),
              name: a.name,
              relay: origin,
              room: offer.offer.room,
              key: await exportKey(a.key),
              createdAt: Date.now(),
              canAct,
            });
          }),
      });
      const timer = setTimeout(() => close(), PAIRING_TTL_MS);
      const close = () => {
        clearTimeout(timer);
        relay.close();
        if (pending === me) pending = null;
      };
      const me = { close };
      pending = me;
      // The link is only worth showing once the relay listens for the phone.
      const state = await Promise.race([first, new Promise<"offline">((r) => setTimeout(() => r("offline"), 15_000))]);
      if (state !== "online") {
        close();
        throw new Error(
          state === "off"
            ? `${new URL(origin).host} doesn't run the phone relay. Its owner turns it on with NEURALGTR_PHONE_RELAY=on.`
            : `Couldn't reach ${new URL(origin).host}. Check the address and your connection.`,
        );
      }
      return {
        link: `${origin}/pair#${offerToFragment(offer.offer)}`,
        expiresAt,
      };
    },
    cancel,
    stop() {
      cancel();
      for (const l of links.values()) l.close();
      links.clear();
    },
  };
}
