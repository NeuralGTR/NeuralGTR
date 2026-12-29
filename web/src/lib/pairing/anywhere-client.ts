/**
 * Local Anywhere on the device that uses a computer's models (docs/product/local-anywhere.md#on-the-other-device): the
 * chat client's requests for a model on one of the user's computers go to that computer (anywhere-link.ts) instead of
 * our server. Loaded only once such a model is used (lib/chat/model-fetch.ts). The browser app, the desktop app's
 * window, the extension's panel and `ngtr` all use this; they differ only in how they reach a relay (`AnywhereReach`).
 */

import { deviceName } from "@/lib/accounts/client";
import { translator } from "@/lib/i18n/core";
import { anywhereId, anywhereModel, type AnywhereComputer } from "@/lib/models/anywhere";

import { anywhereLink, ComputerAway, type AnywhereLink } from "./anywhere-link";
import type { LinkState } from "./anywhere-machine";
import { MODELS_PATH, parseOffer, type Method } from "./anywhere-protocol";
import { dropComputer, keepComputer, keptComputer, keptComputers, type KeptComputer } from "./anywhere-store";
import { MAX_MESSAGE, offerFromFragment, type PairingOffer } from "./channel";
import { NoWelcome, sendJoin } from "./join";
import { relayOrigin, RelayPostError } from "./relay-client";

/** How this device reaches the relay a computer listens on. */
export interface AnywhereReach {
  /**
   * The relay address this device uses for a computer that listens at `site` (a pasted link's origin, or null for the
   * account's computers), or null when this device can't reach that site.
   */
  relayFor(site: string | null): Promise<string | null>;
  /** What the device calls itself in the computer's list. */
  name(): string;
  /** A page keeps the key non-extractable in IndexedDB; a program with a private file of its own exports it. */
  extractable: boolean;
}

/**
 * A page's way: its own origin, whose relay route it may call (connect-src 'self'). In the desktop app's window that
 * route is the main process's forward to the account service's relay (desktop/src/account.ts `relayForward`), so a
 * link must be for that service.
 */
export async function pageReach(): Promise<AnywhereReach> {
  const { desktopBridge, desktopCall } = await import("@/lib/desktop/desktop-bridge");
  const own = window.location.origin;
  const desktop = !!desktopBridge();
  return {
    extractable: false,
    name: () => deviceName(navigator.userAgent),
    async relayFor(site) {
      if (!desktop) return site === null || site === own ? own : null;
      const server = await desktopCall<{ server?: string }>("account:status").then(
        (a) => a.server || null,
        () => null,
      );
      return server && (site === null || site === server) ? own : null;
    },
  };
}

let reachSet: Promise<AnywhereReach> | null = null;
/** How this device reaches relays, when it isn't a page of the app's own site (the extension, `ngtr`). */
export function setAnywhereReach(r: AnywhereReach): void {
  reachSet = Promise.resolve(r);
}
const reachNow = () => (reachSet ??= pageReach());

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

function linkOf(c: Pick<KeptComputer, "id" | "room" | "key" | "relay">): AnywhereLink {
  let link = links.get(c.id);
  if (!link) {
    link = anywhereLink({
      // Kept before computers had their own relay: only the browser app had any, on its own origin.
      origin: c.relay ?? window.location.origin,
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
async function readOffer(c: Pick<KeptComputer, "id" | "room" | "key" | "relay">): Promise<Pick<AnywhereComputer, "name" | "platform" | "models" | "guest">> {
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
  if (now && JSON.stringify([now.name, now.platform, now.models, now.guest]) !== JSON.stringify([offer.name, offer.platform, offer.models, offer.guest])) await keepComputer({ ...now, ...offer });
}

/** Keeps a computer that let this browser in, with the models it has. Resolves once it answered. */
async function addComputer(p: { room: string; key: CryptoKey; relay: string; account?: string }): Promise<KeptComputer> {
  const base = { id: anywhereId(p.room), room: p.room, key: p.key, relay: p.relay, pairedAt: Date.now(), ...(p.account ? { account: p.account } : {}) };
  const c: KeptComputer = { ...base, ...(await readOffer(base)) };
  await keepComputer(c);
  return c;
}

/** How long the person has to allow this browser on the computer (one asked through the account). */
const ALLOW_MS = 2 * 60_000;

/**
 * Connects this device to a computer from its offer. `site`: where the offer's link was made (null for a computer in the
 * account, reached through the account's own relay). `onCode` hears the digits the computer's question shows, when it
 * asks. Throws with words for the person.
 */
export async function joinComputer(offer: PairingOffer, account: string | null, onCode: (code: string) => void, site: string | null = null): Promise<KeptComputer> {
  const t = translator("anywhere");
  if ((typeof window !== "undefined" && !window.isSecureContext) || !globalThis.crypto?.subtle) throw new Error(t("errors.insecure"));
  const reach = await reachNow();
  const relay = await reach.relayFor(site);
  if (!relay) throw new Error(site ? t("errors.otherSite", { site }) : t("errors.noRelay"));
  let joined: Awaited<ReturnType<typeof sendJoin>>;
  try {
    joined = await sendJoin(offer, "models", { relay, name: reach.name(), extractable: reach.extractable });
  } catch (e) {
    if ((e instanceof RelayPostError && e.status === 409) || e instanceof NoWelcome) throw new Error(account ? t("errors.noAnswer") : t("errors.linkGone"));
    throw e;
  }
  if (account) onCode(joined.code);
  const p = { room: offer.room, key: joined.key, relay, ...(account ? { account } : {}) };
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

/**
 * A computer's link (`https://<site>/pair/models#…`, what its code holds), read: the offer and the site it was made on.
 * Throws with words for the person when it isn't one.
 */
export function readLink(link: string): { offer: PairingOffer; site: string } {
  const t = translator("anywhere");
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    throw new Error(t("errors.notLink"));
  }
  const site = relayOrigin(u.origin);
  const offer = offerFromFragment(u.hash);
  if (!site || u.pathname !== "/pair/models" || !offer) throw new Error(t("errors.notLink"));
  return { offer, site };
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
