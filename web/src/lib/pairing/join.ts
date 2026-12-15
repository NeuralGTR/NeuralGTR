/**
 * A browser answering a pairing offer (a scanned code, or a computer listed in the account): its sealed `join`, sent
 * until the computer listens for it. For Code (hooks/use-phone.ts) and for local models (anywhere-client.ts).
 */

import { deviceName } from "@/lib/accounts/client";

import { joinPairing, type PairingOffer, type PairingUse } from "./channel";
import { connectRelay, RelayPostError } from "./relay-client";

/** How long a join keeps trying to reach the computer. */
const JOIN_MS = 60_000;
/** How long the computer has to answer a join it took with its `welcome`. */
const WELCOME_MS = 20_000;

/** The computer took the join but never answered it (a link it no longer shows, or an app that refused the join). */
export class NoWelcome extends Error {}

/** Where the join goes and what the device calls itself; a page's own origin and browser by default. */
export interface JoinFrom {
  relay: string;
  name: string;
  /** For a program that keeps the key in a file of its own (joinPairing). */
  extractable?: boolean;
}

export async function sendJoin(offer: PairingOffer, use: PairingUse, from?: JoinFrom): Promise<{ key: CryptoKey; code: string }> {
  const j = await joinPairing(offer, from?.name ?? deviceName(navigator.userAgent), use, from?.extractable ?? false);
  let welcomed: (key: CryptoKey) => void = () => {};
  const welcome = new Promise<CryptoKey>((resolve) => (welcomed = resolve));
  let settled: () => void = () => {};
  const listening = new Promise<void>((resolve) => (settled = resolve));
  const relay = connectRelay({
    origin: from?.relay ?? location.origin,
    room: offer.room,
    as: "phone",
    // Anything that isn't the computer's welcome for this join is dropped.
    onFrame: (f) => void j.finish(f).then((key) => key && welcomed(key)),
    onOnline: () => {},
    // Up, or it couldn't be reached: either way the join is posted next, so an offline relay fails at once.
    onState: (st) => st !== "connecting" && settled(),
  });
  const until = Date.now() + JOIN_MS;
  try {
    // Listening first, so the computer's welcome has somewhere to go.
    if (j.welcome) await listening;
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = !j.welcome ? await j.finish() : await Promise.race([welcome, new Promise<null>((r) => (timer = setTimeout(() => r(null), WELCOME_MS)))]);
    clearTimeout(timer);
    if (!key) throw new NoWelcome("The computer didn't answer the pairing.");
    return { key, code: j.code };
  } finally {
    relay.close();
  }
}
