/**
 * The user's side of a cloud computer (docs/product/cloud-coding.md#the-invitation): it makes the pairing offer the
 * broker turns into the worker's invitation, accepts the first join that proves it holds the offer and no other, and
 * checks the worker's `ready` against the run it started before sending it anything. Calls wait while the worker is
 * away and give up after CALL_MS. Isomorphic: it runs in the page today, and in the agent host when sessions use it.
 */

import { createChannel, startPairing, type Channel, type PairingOffer } from "@/lib/pairing/channel";
import { RelayPostError, type RelayLink, type RelayOptions } from "@/lib/pairing/relay-client";
import { uuid } from "@/lib/secure-context";

import { readWorkerMessage, type Ready } from "./protocol";
import type { WorkerTool } from "./worker-tools";

/** waiting: no worker yet; connected: it joined and is the run's; away: it was, and isn't reachable now; refused: it wasn't the run's. */
export type LinkState = "waiting" | "connected" | "away" | "refused";

/** How long one call waits for its answer, the worker's absence included. */
export const CALL_MS = 120_000;
const AWAY_RETRY_MS = 3_000;

export class CloudCallError extends Error {}

export interface CloudLink {
  offer: PairingOffer;
  /** The random id the worker's requests are bound to. */
  session: string;
  /** The run the broker made for this offer, and the commit it copies: the worker's `ready` must say the same. */
  bind(run: string, commit: string): void;
  call(name: WorkerTool, args?: Record<string, unknown>): Promise<{ output: string; cut: boolean }>;
  close(): void;
}

export async function openCloudLink(o: {
  origin: string;
  connect: (r: RelayOptions) => RelayLink;
  onState: (s: LinkState) => void;
}): Promise<CloudLink> {
  const pairing = await startPairing();
  const session = uuid().replace(/-/g, "");
  let bound: { run: string; commit: string } | null = null;
  let joined: { name: string } | null = null;
  let ready: Ready | null = null;
  let channel: Channel | null = null;
  let state: LinkState = "waiting";
  let closed = false;
  let nextId = 0;
  const pending = new Map<number, { resolve: (v: { output: string; cut: boolean }) => void; reject: (e: Error) => void }>();
  // Frames before the join is accepted are taken one at a time, so two joins can't both be accepted.
  let queue: Promise<unknown> = Promise.resolve();

  const set = (s: LinkState) => {
    if (state === s || state === "refused") return;
    state = s;
    o.onState(s);
  };
  const refuse = () => {
    set("refused");
    shut(new CloudCallError("The cloud computer that answered isn't the one this run started."));
  };
  const shut = (why: Error) => {
    link.close();
    for (const p of pending.values()) p.reject(why);
    pending.clear();
  };
  // The worker is the run's only when everything it said, and its join, match what the broker made.
  const check = () => {
    if (!bound || !ready || !joined) return;
    if (ready.run !== bound.run || ready.session !== session || ready.commit !== bound.commit || joined.name !== `cloud:${bound.run}`) return refuse();
    set("connected");
  };

  const link = o.connect({
    origin: o.origin,
    room: pairing.offer.room,
    as: "desktop",
    onOnline: () => void channel?.open().catch(() => {}),
    onFrame: (frame) => {
      queue = queue.then(() => take(frame)).catch(() => {});
    },
  });

  async function take(frame: string) {
    if (closed || state === "refused") return;
    if (channel) return channel.receive(frame);
    // One use: after the first good join, every other join is ignored.
    const accepted = await pairing.accept(frame);
    if (!accepted || channel) return;
    joined = { name: accepted.name };
    await link.post(accepted.welcome).catch(() => {});
    channel = createChannel({
      room: pairing.offer.room,
      key: accepted.key,
      role: "desktop",
      post: (f) => link.post(f),
      onMessage: (text) => {
        const m = readWorkerMessage(text);
        if (m?.t === "ready") {
          ready = m;
          return check();
        }
        if (m?.t !== "result" || state === "waiting") return;
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        if (m.ok) p.resolve({ output: m.output, cut: m.cut });
        else p.reject(new CloudCallError(m.error));
      },
    });
    await channel.open();
  }

  return {
    offer: pairing.offer,
    session,
    bind(run, commit) {
      bound = { run, commit };
      check();
    },
    call(name, args = {}) {
      if (closed || state === "refused") return Promise.reject(new CloudCallError("This cloud computer is closed."));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new CloudCallError("The cloud computer didn't answer in time."));
        }, CALL_MS);
        pending.set(id, {
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        const text = JSON.stringify({ t: "tool", id, session, name, args });
        // Sent once the worker proved it's the run's. While it's away the request waits and is sent again: the
        // channel's key is the pairing's, so whoever answers is still that worker.
        const send = async (): Promise<void> => {
          while (pending.has(id) && !closed) {
            if (state === "waiting") {
              await new Promise((r) => setTimeout(r, AWAY_RETRY_MS));
              continue;
            }
            try {
              await channel!.send(text);
              set("connected");
              return;
            } catch (e) {
              if (!(e instanceof RelayPostError) || e.status !== 409) throw e;
              set("away");
              await new Promise((r) => setTimeout(r, AWAY_RETRY_MS));
            }
          }
        };
        send().catch((e: unknown) => pending.get(id)?.reject(e instanceof Error ? e : new CloudCallError(String(e))));
      });
    },
    close() {
      if (closed) return;
      closed = true;
      shut(new CloudCallError("This cloud computer is closed."));
    },
  };
}
