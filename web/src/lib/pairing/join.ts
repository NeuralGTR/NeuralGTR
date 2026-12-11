/**
 * A browser answering a pairing offer (a scanned code, or a computer listed in the account): its sealed `join`, sent
 * until the computer listens for it. For Code (hooks/use-phone.ts) and for local models (anywhere-client.ts).
 */

import { deviceName } from "@/lib/accounts/client";

import { joinPairing, type PairingOffer, type PairingUse } from "./channel";
import { connectRelay, RelayPostError } from "./relay-client";

/** How long a join keeps trying to reach the computer. */
const JOIN_MS = 60_000;

/** Where the join goes and what the device calls itself; a page's own origin and browser by default. */
export interface JoinFrom {
  relay: string;
  name: string;
  /** For a program that keeps the key in a file of its own (joinPairing). */
  extractable?: boolean;
}

export async function sendJoin(offer: PairingOffer, use: PairingUse, from?: JoinFrom): Promise<{ key: CryptoKey; code: string }> {
  const j = await joinPairing(offer, from?.name ?? deviceName(navigator.userAgent), use, from?.extractable ?? false);
  const relay = connectRelay({ origin: from?.relay ?? location.origin, room: offer.room, as: "phone", onFrame: () => {}, onOnline: () => {} });
  const until = Date.now() + JOIN_MS;
  try {
    // The computer listens while its code is showing; until then the relay says it isn't connected.
    for (;;) {
      try {
        await relay.post(j.frame);
        return { key: j.key, code: j.code };
      } catch (e) {
        if (!(e instanceof RelayPostError) || e.status !== 409 || Date.now() > until) throw e;
        await new Promise((r) => setTimeout(r, 2_000));
      }
    }
  } finally {
    relay.close();
  }
}
