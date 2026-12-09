"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { createClient, type AgentClient, type Transport } from "@/lib/agent/sdk";
import { translator } from "@/lib/i18n/core";
import { emptyView, type HostCommand, type HostView } from "@/lib/agent/protocol";
import type { ServerMessage } from "@/lib/agent/wire";
import { createChannel, joinPairing, offerFromFragment, type Channel, type PairingOffer } from "@/lib/pairing/channel";
import { startPhone, transition, type PhoneEffect, type PhoneEvent, type PhoneState } from "@/lib/pairing/phone-machine";
import { clearPairing, deviceName, loadPairing, savePairing } from "@/lib/pairing/phone-store";
import type { PushReply, PushRequest } from "@/lib/pairing/pairing";
import { connectRelay, RelayPostError, type RelayLink } from "@/lib/pairing/relay-client";

/** How often the phone says hello again while the computer hasn't answered. */
const HELLO_MS = 4_000;
/**
 * How long a subscription may take before it is asked for again. Its answer is the whole Code view, which can take a
 * while through the relay; asking again sooner only makes the computer start sending it over, behind the first copy.
 */
const SUBSCRIBE_MS = 90_000;
/** How long a scanned link's join keeps trying to reach the computer. */
const JOIN_MS = 60_000;
/** How long a notification request waits for the computer's answer. */
const PUSH_MS = 20_000;

type Machine = { state: PhoneState; effects: PhoneEffect[] };
const reduce = (m: Machine, ev: PhoneEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/**
 * The phone page's driver (lib/pairing/phone-machine.ts): joins from a scanned link, keeps the pairing, and talks to
 * the computer's agent host through the relay with the SDK over the encrypted channel.
 */
export function usePhone() {
  const [m, dispatch] = useReducer(reduce, {
    state: startPhone(),
    effects: [],
  });
  const [view, setView] = useState<HostView>(emptyView());
  const link = useRef<{
    relay: RelayLink;
    client: AgentClient;
    timer: ReturnType<typeof setInterval>;
    push: (req: PushRequest) => Promise<PushReply>;
  } | null>(null);
  const done = useRef(new Set<PhoneEffect>());
  /** The scanned link's fragment, read once (React may run the effect twice in development). */
  const offer = useRef<PairingOffer | null | undefined>(undefined);
  /** The link came from Code -> Your computers: the computer asks before it answers (docs/product/remote.md). */
  const viaAccount = useRef(false);
  /** The account's id of the computer the link is for (`computer=` beside `via=account`). */
  const linkComputer = useRef<string | null>(null);
  /** The account's id of the computer this browser is paired with, when it was paired through the account. */
  const [pairedComputer, setPairedComputer] = useState<string | null>(null);

  const disconnect = () => {
    if (!link.current) return;
    clearInterval(link.current.timer);
    link.current.relay.close();
    link.current = null;
  };

  useEffect(() => {
    if (offer.current === undefined) {
      offer.current = offerFromFragment(window.location.hash);
      const q = new URLSearchParams(window.location.hash.slice(1));
      viaAccount.current = q.get("via") === "account";
      linkComputer.current = viaAccount.current ? q.get("computer") : null;
      // The link's key must not stay in the address bar or the history.
      if (window.location.hash) history.replaceState(null, "", window.location.pathname);
    }
    const secure = window.isSecureContext && !!globalThis.crypto?.subtle;
    void (async () => {
      const kept = secure ? await loadPairing() : undefined;
      setPairedComputer(kept?.computer ?? null);
      // Already paired with the computer this link asks: connect with that pairing. Joining again would make the
      // computer ask to allow this browser once more, every time.
      const again = !!kept && !!linkComputer.current && kept.computer === linkComputer.current;
      dispatch({ type: "start", secure, link: !!offer.current && !again, kept: !!kept });
    })();
    // A code scanned while this page is already open only changes the hash: start over with it.
    const rescan = () => offerFromFragment(window.location.hash) && window.location.reload();
    window.addEventListener("hashchange", rescan);
    return () => {
      window.removeEventListener("hashchange", rescan);
      disconnect();
    };
  }, []);

  useEffect(() => {
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      if (e.type === "disconnect") disconnect();
      if (e.type === "clear") void clearPairing().then(() => setPairedComputer(null));
      if (e.type === "join")
        void join(e.attempt, offer.current ?? null, viaAccount.current ? { computer: linkComputer.current } : null, dispatch).then((c) => c !== undefined && setPairedComputer(c));
      if (e.type === "connect") {
        disconnect();
        void connect(e.attempt, dispatch, setView).then((l) => (link.current = l));
      }
    }
  }, [m.effects]);

  const command = useCallback(async (cmd: HostCommand) => {
    if (!link.current) throw new Error("Not connected to your computer.");
    return link.current.client.command(cmd);
  }, []);

  return {
    state: m.state,
    /** The account's id of the computer this browser is paired with (null: none, or paired with a link). */
    pairedComputer,
    view,
    command,
    /** The SDK client while connected: a remote Code workspace runs on it (components/code/remote-code.tsx). */
    client: useCallback(() => link.current?.client ?? null, []),
    /** Asks the computer about notifications (docs/product/phone.md#notifications), beside agent-protocol on the channel. */
    push: useCallback(async (req: PushRequest) => {
      if (!link.current) throw new Error("Not connected to your computer.");
      return link.current.push(req);
    }, []),
    forget: () => dispatch({ type: "forget" }),
  };
}

/** Joins the offer and keeps the pairing; resolves to the paired computer's account id (null for a link), or undefined when it failed. */
async function join(
  attempt: number,
  offer: PairingOffer | null,
  account: { computer: string | null } | null,
  dispatch: (e: PhoneEvent) => void,
): Promise<string | null | undefined> {
  const t = translator("pairing");
  if (!offer) {
    dispatch({
      type: "failed",
      attempt,
      error: t("phone.linkIncomplete"),
    });
    return undefined;
  }
  try {
    const j = await joinPairing(offer, deviceName(navigator.userAgent));
    const relay = connectRelay({
      origin: location.origin,
      room: offer.room,
      as: "phone",
      onFrame: () => {},
      onOnline: () => {},
    });
    const until = Date.now() + JOIN_MS;
    try {
      // The computer listens while its code is showing; until then the relay says it isn't connected.
      for (;;) {
        try {
          await relay.post(j.frame);
          break;
        } catch (e) {
          if (!(e instanceof RelayPostError) || e.status !== 409 || Date.now() > until) throw e;
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
    } finally {
      relay.close();
    }
    const computer = account?.computer ?? null;
    await savePairing({ room: offer.room, key: j.key, pairedAt: Date.now(), ...(computer ? { computer } : {}) });
    dispatch({ type: "joined", attempt, code: account ? j.code : null });
    return computer;
  } catch (e) {
    const why =
      e instanceof RelayPostError && e.status === 409
        ? t("phone.codeGone")
        : e instanceof Error
          ? e.message
          : String(e);
    dispatch({ type: "failed", attempt, error: why });
    return undefined;
  }
}

async function connect(attempt: number, dispatch: (e: PhoneEvent) => void, setView: (v: HostView) => void) {
  const t = translator("pairing");
  const kept = await loadPairing();
  if (!kept) {
    dispatch({
      type: "failed",
      attempt,
      error: t("phone.notPaired"),
    });
    return null;
  }
  const handlers = new Set<(m: ServerMessage) => void>();
  // One notification request at a time: the computer answers each in order.
  let pushWaiting: ((r: PushReply) => void) | null = null;
  let live = false;
  /** When the subscription now on its way was asked for (null: none is). */
  let asked: number | null = null;
  // Subscribe (again) from the last seq this page has; live once the computer answered with the view.
  const subscribe = () => {
    const at = Date.now();
    asked = at;
    void client.connect().then(
      () => {
        if (asked !== at) return;
        asked = null;
        live = true;
        dispatch({ type: "live", attempt });
      },
      () => {
        if (asked === at) asked = null;
      },
    );
  };
  const transport: Transport = {
    send: (msg) => void channel.send(JSON.stringify(msg)).catch(() => {}),
    onMessage: (fn) => {
      handlers.add(fn);
      return () => handlers.delete(fn);
    },
  };
  const client = createClient(transport);
  client.onChange(setView);
  const channel: Channel = createChannel({
    room: kept.room,
    key: kept.key,
    role: "phone",
    post: (f) => relay.post(f),
    onMessage: (text) => {
      if (text.startsWith('{"push"')) {
        try {
          pushWaiting?.(JSON.parse(text) as PushReply);
        } catch {
          // not a reply we can read
        }
        pushWaiting = null;
        return;
      }
      let msg: ServerMessage;
      try {
        msg = JSON.parse(text) as ServerMessage;
      } catch {
        return;
      }
      for (const h of handlers) h(msg);
    },
    // The computer (re)started its side: catch up.
    onPeer: () => {
      live = false;
      subscribe();
    },
  });
  const relay = connectRelay({
    origin: location.origin,
    room: kept.room,
    as: "phone",
    onFrame: (f) => void channel.receive(f),
    onOnline: () => {
      live = false;
      void channel.open().catch(() => {});
      // The computer may still have its side up: then it won't open again, so subscribe on our own.
      if (channel.peered()) subscribe();
    },
    onState: (state) => dispatch({ type: "relay", attempt, state }),
  });
  // Until the computer answers (the app was closed, the Mac asleep, a message lost), try again now and then; a
  // subscription on its way is waited for, unless it's been so long that it must have been lost.
  const timer = setInterval(() => {
    if (live || (asked !== null && Date.now() - asked < SUBSCRIBE_MS)) return;
    if (channel.peered()) subscribe();
    else void channel.open().catch(() => {});
  }, HELLO_MS);
  const push = (req: PushRequest) =>
    new Promise<PushReply>((resolve, reject) => {
      if (pushWaiting) return reject(new Error("Still waiting for your computer's answer."));
      const t = setTimeout(() => {
        pushWaiting = null;
        reject(new Error("Your computer didn't answer. Check that NeuralGTR is open on it."));
      }, PUSH_MS);
      pushWaiting = (r) => {
        clearTimeout(t);
        resolve(r);
      };
      void channel.send(JSON.stringify(req)).catch((e: unknown) => {
        clearTimeout(t);
        pushWaiting = null;
        reject(e instanceof Error ? e : new Error(String(e)));
      });
    });
  return { relay, client, timer, push };
}
