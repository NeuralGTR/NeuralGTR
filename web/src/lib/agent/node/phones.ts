/**
 * Paired devices in the agent host (docs/product/phone.md, docs/product/remote.md): each pairing is a room on its
 * relay, joined as the desktop side, with an end-to-end encrypted channel (lib/pairing/channel.ts) carrying
 * `agent-protocol/v1` the same way stdio and the window do (wire.ts), limited to the device's access. A device with
 * full access also gets the desktop calls a workspace needs, and its commands are re-checked against the computer's
 * own projects and settings (lib/pairing/remote-guard.ts). The main process keeps the pairings
 * (encrypted with the OS keychain) and sends the list here; a new pairing made here goes back to it to be stored.
 */

import { randomUUID } from "node:crypto";

import { createChannel, exportKey, importKey, offerToFragment, startPairing, type PairingOffer, type PairingUse } from "@/lib/pairing/channel";
import { accessOf, commandsFor, PAIRING_TTL_MS, remoteCallAllowed, pairingUse, type Access, type PhonePairing, type PushReply, type PushRequest, type PushTarget, type VapidKeys } from "@/lib/pairing/pairing";
import { guardCommand, keepLocal, keepShown, RemoteSessions, type DesktopFacts } from "@/lib/pairing/remote-guard";
import { connectRelay, relayOrigin, RelayPostError, type RelayLink, type RelayState } from "@/lib/pairing/relay-client";
import { countOne, GUEST_INVITE_TTL_MS, type DayCount, type GuestTerms } from "@/lib/pairing/guests";

import type { AgentHost } from "../host";
import type { HostEvent, HostView } from "../protocol";
import { serveAnywhere, type AnywhereOptions } from "./anywhere";
import { serveHost, type Connection, type ServeOptions } from "../wire";
import { pushEndpointAllowed, pushSender, vapidKeys, type PushMessage } from "./web-push";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";

/** A call to the desktop's main process, answered only from its remote allowlist (desktop/src/code/host.ts callFromRemote). */
export type RemoteCall = (channel: string, arg?: unknown) => Promise<unknown>;

export interface PhoneLinks {
  /** The pairings as stored now: connects new ones, drops removed ones, reconnects changed ones. */
  set(list: PhonePairing[]): void;
  /**
   * Opens a pairing link for a phone to scan; `onPaired` hears when one joins. One at a time. With `guest`, it is an
   * invite for another person to this computer's models, open for a day (docs/product/local-anywhere.md#sharing-with-other-people).
   */
  pair(relay: string, access: Access, use?: PairingUse, guest?: GuestTerms): Promise<{ link: string; expiresAt: number }>;
  cancel(): void;
  /**
   * Pairing through the account (docs/product/remote.md#pairing-through-your-account): with a relay, keeps one standing
   * offer open on it for a browser signed in to the same account; null closes it. Each offer is used once.
   */
  lobby(relay: string | null): void;
  /** Tells every phone that turned notifications on (docs/product/phone.md#notifications). */
  notify(m: PushMessage): void;
  stop(): void;
}

/** Guests' request counts per day, by pairing id, kept by the host across restarts (host-process.ts). */
export interface GuestUsage {
  get(id: string): DayCount | undefined;
  set(id: string, c: DayCount): void;
}

/** How a standing offer reaches the account and asks the person (the main process does both). */
export interface Lobby {
  /** The offer to list in the account now, or null to stop listing it. */
  offer(o: PairingOffer | null): void;
  /** A browser proved it has the listed offer: the access the person gave it in the native dialog, or null. */
  ask(j: { name: string; code: string; use: PairingUse }): Promise<Access | null>;
}

/** A push message from the phone, or null for agent-protocol traffic. */
function pushRequest(text: string): PushRequest | null {
  if (!text.startsWith('{"push"')) return null;
  try {
    const m = JSON.parse(text) as Record<string, unknown>;
    if (m.push === "key" || m.push === "off") return { push: m.push };
    if (m.push === "subscribe" && typeof m.endpoint === "string" && typeof m.p256dh === "string" && typeof m.auth === "string")
      return { push: "subscribe", endpoint: m.endpoint, p256dh: m.p256dh, auth: m.auth };
  } catch {
    // not ours
  }
  return null;
}

/**
 * `onPush` stores a pairing's push subscription (or forgets it with null) in the main process, which sends the list
 * back through `set`.
 */
export function phoneLinks(
  host: AgentHost,
  onPaired: (p: PhonePairing) => void,
  remote: RemoteCall,
  lobby: Lobby,
  onPush: (id: string, push: PushTarget | null) => void,
  anywhere: Pick<AnywhereOptions, "computer" | "models" | "working"> & { usage?: GuestUsage },
): PhoneLinks {
  // Sessions kept to this computer: followed before any connection hears an event, and left out of what devices see.
  const kept = new RemoteSessions((id) => host.snapshot().sessions[id]);
  kept.seed(host.snapshot());
  host.subscribe((ev) => kept.see(ev));
  const shown = { view: (v: HostView) => kept.view(v), event: (ev: HostEvent) => kept.event(ev) };

  // What a connection may do, from the pairing's access. Facts are read fresh for every command, so a project removed
  // or a sandbox turned off a moment ago is what counts.
  const serving = (p: PhonePairing): ServeOptions => {
    const access = accessOf(p);
    if (access !== "full") return { allow: commandsFor(access), shown, guard: async (cmd) => keepShown(keepLocal(cmd, kept.isLocal), host.snapshot()) };
    const facts = async (): Promise<DesktopFacts> => {
      const [projects, info] = await Promise.all([remote("code:projects") as Promise<CodeProject[]>, remote("code:info") as Promise<{ sandbox: boolean; platform: string }>]);
      return { projects, sandbox: info.sandbox, platform: info.platform };
    };
    return {
      allow: commandsFor(access),
      shown,
      guard: async (cmd) => keepShown(guardCommand(cmd, await facts(), kept.isLocal), host.snapshot()),
      call: async (channel, arg) => {
        if (!remoteCallAllowed(channel, arg)) throw new Error("This device can't do that.");
        return remote(channel, arg);
      },
    };
  };

  const links = new Map<string, { same: string; close: () => void }>();
  /** The pairings as last stored, push subscriptions included. */
  const current = new Map<string, PhonePairing>();
  const send = pushSender();
  // What decides whether a link must reconnect: a changed push subscription doesn't.
  const same = (p: PhonePairing) => JSON.stringify({ ...p, push: undefined });
  let pending: { close: () => void } | null = null;
  /** Guests' counts: the host's file in the desktop app; in memory where nothing keeps them (ngtr shares no models). */
  const guestCounts: GuestUsage = anywhere.usage ?? memoryUsage();
  /** Background replies each models pairing started, kept across its connections. */
  const replies = new Map<string, Set<string>>();

  function connect(p: PhonePairing): () => void {
    let stopped = false;
    let vapid: VapidKeys | undefined;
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
        onMessage: (text) => {
          const req = pairingUse(p) === "code" ? pushRequest(text) : null;
          if (!req) return conn?.receive(text);
          const reply = (r: PushReply) => void channel.send(JSON.stringify(r)).catch(() => {});
          if (req.push === "key") {
            // The pairing's key, made once: a phone that subscribes again keeps the same one.
            vapid ??= current.get(p.id)?.push?.vapid ?? vapidKeys();
            return reply({ push: "key", key: vapid.publicKey });
          }
          if (req.push === "off") {
            onPush(p.id, null);
            return reply({ push: "saved", on: false });
          }
          if (!vapid) return reply({ push: "error", error: "Ask for the computer's key first." });
          if (!pushEndpointAllowed(req.endpoint)) return reply({ push: "error", error: "This browser's push service isn't one NeuralGTR sends to." });
          onPush(p.id, { endpoint: req.endpoint, p256dh: req.p256dh, auth: req.auth, vapid });
          return reply({ push: "saved", on: true });
        },
        // The phone opened the page again: a fresh protocol connection, which it subscribes on.
        onPeer: () => {
          drop();
          const send = (text: string) =>
            channel.send(text).catch((e: unknown) => {
              // The phone left: stop sending until it opens again (it catches up from its last seq).
              if (e instanceof RelayPostError && e.status === 409) drop();
              throw e;
            });
          if (pairingUse(p) === "models") {
            if (!replies.has(p.id)) replies.set(p.id, new Set());
            const usage = guestCounts;
            const guest = p.guest ? { terms: p.guest, used: () => usage.get(p.id), count: () => usage.set(p.id, countOne(usage.get(p.id), Date.now())) } : undefined;
            conn = serveAnywhere({ computer: anywhere.computer, models: anywhere.models, working: anywhere.working, replies: replies.get(p.id)!, send, ...(guest ? { guest } : {}) });
          } else conn = serveHost(host, (m) => void send(JSON.stringify(m)).catch(() => {}), serving(p));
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

  // The standing offer: like a QR code nobody has to scan, handed out by the account instead. A browser that proves it
  // has the offer's key gets nothing until the person allows it on the computer; allowed or not, the offer is used up
  // and a fresh one replaces it, so a copy of the old one is worth nothing.
  let lobbyOrigin: string | null = null;
  let lobbyStop: (() => void) | null = null;
  function openLobby(origin: string): () => void {
    let stopped = false;
    let relay: RelayLink | null = null;
    let listed = false;
    let deciding = false;
    void startPairing().then((offer) => {
      if (stopped) return;
      relay = connectRelay({
        origin,
        room: offer.offer.room,
        as: "desktop",
        onOnline: () => {},
        onState: (s) => {
          if (stopped) return;
          if (s === "online" && !listed) {
            listed = true;
            lobby.offer(offer.offer);
          } else if (s === "off" && listed) {
            listed = false;
            lobby.offer(null);
          }
        },
        onFrame: (frame) =>
          void offer.accept(frame).then(async (a) => {
            if (!a || deciding || stopped) return;
            deciding = true;
            // The browser can't make the key without it; it still gets nothing until the person allows it.
            await relay?.post(a.welcome).catch(() => {});
            const access = await lobby.ask({ name: a.name, code: a.code, use: a.use }).catch(() => null);
            if (stopped) return;
            rotate();
            if (access)
              onPaired({ id: randomUUID(), name: a.name, relay: origin, room: offer.offer.room, key: await exportKey(a.key), createdAt: Date.now(), access, via: "account", ...(a.use === "models" ? { use: a.use } : {}) });
          }),
      });
    });
    return () => {
      stopped = true;
      relay?.close();
    };
  }
  const rotate = () => {
    lobbyStop?.();
    lobbyStop = lobbyOrigin ? openLobby(lobbyOrigin) : null;
  };

  return {
    set(list) {
      const next = new Map(list.map((p) => [p.id, p]));
      current.clear();
      for (const p of list) current.set(p.id, p);
      for (const [id, l] of links) {
        const p = next.get(id);
        if (p && same(p) === l.same) continue;
        l.close();
        links.delete(id);
        if (!p) replies.delete(id);
      }
      for (const p of list) if (!links.has(p.id)) links.set(p.id, { same: same(p), close: connect(p) });
    },
    notify(m) {
      // A session kept to this computer doesn't reach phones, not even its title.
      if (kept.isLocal(m.session)) return;
      for (const p of current.values()) {
        if (!p.push) continue;
        const target = p.push;
        void send(p.id, target, p.relay, m).then((r) => {
          // The phone dropped the subscription (notifications turned off in its settings, the site's data cleared).
          if (r === "gone" && current.get(p.id)?.push === target) onPush(p.id, null);
        });
      }
    },
    async pair(raw, access, use = "code", guest) {
      cancel();
      const origin = relayOrigin(raw);
      if (!origin) throw new Error(translator("anywhere")("errors.needRelay"));
      if (guest && use !== "models") throw new Error(translator("anywhere")("errors.onlyModels"));
      const offer = await startPairing();
      const ttl = guest ? GUEST_INVITE_TTL_MS : PAIRING_TTL_MS;
      const expiresAt = Date.now() + ttl;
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
            // The phone makes the key from this; a phone that misses it fails its pairing and scans again.
            await relay.post(a.welcome).catch(() => {});
            close();
            onPaired({
              id: randomUUID(),
              // A guest is listed by the name the owner gave them; their browser's own name says little to the owner.
              name: guest ? guest.label : a.name,
              relay: origin,
              room: offer.offer.room,
              key: await exportKey(a.key),
              createdAt: Date.now(),
              access,
              ...(use === "models" ? { use } : {}),
              ...(guest ? { guest } : {}),
            });
          }),
      });
      const timer = setTimeout(() => close(), ttl);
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
        link: `${origin}${use === "models" ? "/pair/models" : "/pair"}#${offerToFragment(offer.offer)}`,
        expiresAt,
      };
    },
    cancel,
    lobby(raw) {
      const origin = raw ? relayOrigin(raw) : null;
      if (origin === lobbyOrigin) return;
      lobbyOrigin = origin;
      if (!origin) lobby.offer(null);
      rotate();
    },
    stop() {
      cancel();
      lobbyStop?.();
      lobbyStop = null;
      for (const l of links.values()) l.close();
      links.clear();
    },
  };
}

function memoryUsage(): GuestUsage {
  const counts = new Map<string, DayCount>();
  return { get: (id) => counts.get(id), set: (id, c) => void counts.set(id, c) };
}
