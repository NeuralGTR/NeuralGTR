/**
 * Local Anywhere in the browser (docs/product/local-anywhere.md#in-the-browser): the chat client's requests for a model
 * on one of the user's computers go to that computer (anywhere-link.ts) instead of our server. Loaded only once such a
 * model is used (lib/chat/model-fetch.ts).
 */

import { translator } from "@/lib/i18n/core";
import { anywhereId, anywhereModel, type AnywhereComputer } from "@/lib/models/anywhere";

import { anywhereLink, ComputerAway, type AnywhereLink } from "./anywhere-link";
import type { LinkState } from "./anywhere-machine";
import { MODELS_PATH, parseOffer, type Method } from "./anywhere-protocol";
import { dropComputer, keepComputer, keptComputer, keptComputers, type KeptComputer } from "./anywhere-store";
import { MAX_MESSAGE, type PairingOffer } from "./channel";
import { sendJoin } from "./join";
import { RelayPostError } from "./relay-client";

export type Reach = LinkState["status"];

const links = new Map<string, AnywhereLink>();
const reach = new Map<string, Reach>();
const watchers = new Set<() => void>();
/** When each computer was last asked for its models alongside a chat, and how often that happens. */
const heard = new Map<string, number>();
const OFFER_MS = 5 * 60_000;

/** Whether a computer answered lately, for Settings. */
export const reachOf = (id: string): Reach => reach.get(id) ?? "idle";
export function onReach(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

function linkOf(c: Pick<KeptComputer, "id" | "room" | "key">): AnywhereLink {
  let link = links.get(c.id);
  if (!link) {
    link = anywhereLink({
      origin: window.location.origin,
      room: c.room,
      key: c.key,
      onState: (s) => {
        reach.set(c.id, s);
        watchers.forEach((fn) => fn());
      },
    });
    links.set(c.id, link);
  }
  return link;
}

/** What the computer offers now; kept for the model list when it changed. */
async function readOffer(c: Pick<KeptComputer, "id" | "room" | "key">): Promise<Pick<AnywhereComputer, "name" | "platform" | "models">> {
  const res = await linkOf(c).request("GET", MODELS_PATH, undefined, AbortSignal.timeout(30_000));
  const offer = parseOffer(await res.json());
  const t = translator("anywhere");
  if (!offer) throw new Error(t("errors.unreadable"));
  return offer;
}

/** Asks a computer for its models again. Throws when it is away. */
export async function refreshComputer(id: string): Promise<void> {
  const c = await keptComputer(id);
  if (!c) return;
  const offer = await readOffer(c);
  // Removed here while it answered: don't bring it back.
  const now = await keptComputer(id);
  if (now && JSON.stringify([now.name, now.platform, now.models]) !== JSON.stringify([offer.name, offer.platform, offer.models])) await keepComputer({ ...now, ...offer });
}

/** Keeps a computer that let this browser in, with the models it has. Resolves once it answered. */
async function addComputer(p: { room: string; key: CryptoKey; account?: string }): Promise<KeptComputer> {
  const base = { id: anywhereId(p.room), room: p.room, key: p.key, pairedAt: Date.now(), ...(p.account ? { account: p.account } : {}) };
  const c: KeptComputer = { ...base, ...(await readOffer(base)) };
  await keepComputer(c);
  return c;
}

/** How long the person has to allow this browser on the computer (one asked through the account). */
const ALLOW_MS = 2 * 60_000;

/**
 * Connects this browser to a computer from its offer. `onCode` hears the digits the computer's question shows, when it
 * asks. Throws with words for the person.
 */
export async function joinComputer(offer: PairingOffer, account: string | null, onCode: (code: string) => void): Promise<KeptComputer> {
  const t = translator("anywhere");
  if (!window.isSecureContext || !globalThis.crypto?.subtle) throw new Error(t("errors.insecure"));
  let joined: Awaited<ReturnType<typeof sendJoin>>;
  try {
    joined = await sendJoin(offer, "models");
  } catch (e) {
    if (e instanceof RelayPostError && e.status === 409) throw new Error(account ? t("errors.noAnswer") : t("errors.linkGone"));
    throw e;
  }
  if (account) onCode(joined.code);
  const p = { room: offer.room, key: joined.key, ...(account ? { account } : {}) };
  const until = Date.now() + ALLOW_MS;
  // The computer listens once the person allowed it (and has saved it): keep asking until then.
  for (;;) {
    try {
      const c = await addComputer(p);
      // Asked again by an account computer this browser had under an older pairing: the new one replaces it.
      if (account) for (const old of await keptComputers()) if (old.account === account && old.id !== c.id) await forgetComputer(old.id);
      return c;
    } catch (e) {
      if (!(e instanceof ComputerAway || e instanceof TypeError)) throw e;
      if (Date.now() > until) throw new Error(t("errors.noAnswer"));
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }
}

/** Forgets a computer here. The computer lists this browser until it is removed there too. */
export async function forgetComputer(id: string): Promise<void> {
  links.get(id)?.close();
  links.delete(id);
  reach.delete(id);
  await dropComputer(id);
}

/** A model request (`path` on the app's server) sent to the computer that has `model`. */
export async function anywhereRequest(model: string, path: string, init: RequestInit): Promise<Response> {
  const t = translator("anywhere");
  const at = anywhereModel(model)!;
  const c = await keptComputer(at.computer);
  if (!c) throw new Error(t("errors.forgotten"));
  let body: unknown;
  if (typeof init.body === "string") {
    if (init.body.length > MAX_MESSAGE) throw new Error(t("errors.tooBig", { computer: c.name }));
    body = JSON.parse(init.body);
    // The computer knows the model by its own id.
    if (body && typeof body === "object" && "model" in body) body = { ...body, model: at.model };
  }
  try {
    const res = await linkOf(c).request((init.method ?? "GET") as Method, path, body, init.signal ?? undefined);
    // It's on now: a good moment to hear which models it has.
    if (Date.now() - (heard.get(c.id) ?? 0) > OFFER_MS) {
      heard.set(c.id, Date.now());
      void refreshComputer(c.id).catch(() => undefined);
    }
    return res;
  } catch (e) {
    if (!(e instanceof ComputerAway)) throw e;
    // A reply already running there is worth waiting for (a lost connection to the chat client); a new one says why.
    throw path.startsWith("/api/chat/replies/") ? new TypeError("away") : new Error(t("errors.away", { computer: c.name }));
  }
}
