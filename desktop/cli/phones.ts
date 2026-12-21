/**
 * Phones and browsers paired with ngtr (docs/product/remote.md#from-ngtr): while ngtr runs, each pairing is a room on
 * the relay with the end-to-end encrypted channel the desktop app uses (web/src/lib/agent/node/phones.ts), so the phone
 * page and a browser's remote workspace follow its sessions, answer the agent and send messages, held to the pairing's
 * access and re-checked against ngtr's own folder. Pairings are kept in `phones.json` in ngtr's folder, private to you
 * (ngtr has no keychain; its account session lives there the same way).
 */

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { attentionWatcher, worthAnnouncing } from "@/lib/agent/attention";
import type { AgentHost } from "@/lib/agent/host";
import { phoneLinks, type PhoneLinks } from "@/lib/agent/node/phones";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import type { PairingOffer } from "@/lib/pairing/channel";
import { LISTED_BEAT_MS } from "@/lib/pairing/computers";
import { ACCESS_LEVELS, addPairing, cleanPairing, lobbyDecision, MAX_PHONES, type Access, type PhonePairing } from "@/lib/pairing/pairing";
import { qrText } from "@/lib/pairing/qr-text";
import type { SessionComputer } from "@/lib/sync/code-session-copy";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";
import type { Line } from "./tui.js";

const say = translator("ngtr.phones", ngtrLocale);

const file = (dir: string) => path.join(dir, "phones.json");

export function readPhones(dir: string): PhonePairing[] {
  try {
    const list = JSON.parse(readFileSync(file(dir), "utf8")) as unknown;
    // Code pairings only: ngtr doesn't share local models (that's the desktop app's Local Anywhere).
    return Array.isArray(list) ? list.map(cleanPairing).filter((p): p is PhonePairing => p !== null && p.use !== "models").slice(0, MAX_PHONES) : [];
  } catch {
    return [];
  }
}

function writePhones(dir: string, list: PhonePairing[]): void {
  if (!list.length) return rmSync(file(dir), { force: true });
  writeFileSync(file(dir), `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
}

/** A pairing named as the user typed it: its name (any case) or the start of its id. */
export function findPhone(list: readonly PhonePairing[], what: string): PhonePairing | null {
  const w = what.trim().toLowerCase();
  if (!w) return null;
  return list.find((p) => p.name.toLowerCase() === w) ?? list.find((p) => p.id.startsWith(w)) ?? null;
}

/**
 * A browser of the account that proved it holds ngtr's listed offer (docs/product/remote.md#from-ngtr): what to ask the
 * person about, or null to turn it down unasked. ngtr doesn't share local models (that's the desktop app's Local
 * Anywhere), and turns joins down when every pairing came from a scanned link and the list is full (lobbyDecision).
 */
export function accountJoin(list: readonly PhonePairing[], j: { name: string; code: string; use: string }): { name: string; code: string } | null {
  if (j.use !== "code" || lobbyDecision("ask", list).kind === "refuse") return null;
  // The name is the browser's own words, shown in the terminal: no control characters (escape sequences) and no
  // invisible format characters (bidi overrides that could make it read as something else).
  const name = j.name.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 60) || "Browser";
  // The code is worked out here from both keys (pairingCode): "123 456".
  return { name, code: j.code.slice(0, 7) };
}

export interface NgtrPhones {
  list(): PhonePairing[];
  /** A link for a phone to scan, for `access`; `onPaired` hears when one joins. */
  pair(access: Access): Promise<{ link: string; expiresAt: number }>;
  cancel(): void;
  remove(id: string): void;
  /** Takes ngtr off the account's list (as it ends); resolves once the service answered or gave up. */
  unlist(): Promise<void>;
  stop(): void;
}

/**
 * Starts the links for the pairings kept in `dir` (none: nothing connects until `/phone`). `remote` answers a full
 * device's calls the way the desktop's main process does: its folder as the one project, then ngtr's own calls.
 */
export function ngtrPhones(o: {
  dir: string;
  host: AgentHost;
  relay: string;
  project: CodeProject;
  sandbox: boolean;
  call: (channel: string, arg?: unknown) => Promise<unknown>;
  models: () => Promise<unknown>;
  onPaired: (p: PhonePairing) => void;
  /**
   * Pairing through the account (docs/product/remote.md#from-ngtr): signed in, ngtr lists itself as `computer` with a
   * standing offer, so a browser of the same account can **Continue on …** one of its synced sessions. `call` goes to
   * the account's service; `ask` asks the person in the terminal and is the only way a browser gets in.
   */
  account?: {
    computer: SessionComputer;
    call: (path: string, init?: RequestInit) => Promise<Response>;
    ask: (name: string, code: string) => Promise<Access | null>;
  };
}): NgtrPhones {
  let list = readPhones(o.dir);
  let links: PhoneLinks | null = null;
  const save = (next: PhonePairing[]) => {
    list = next;
    writePhones(o.dir, list);
    links?.set(list);
  };
  const start = () =>
    (links ??= phoneLinks(
      o.host,
      (p) => {
        save(addPairing(list, p));
        o.onPaired(p);
      },
      async (channel, arg) => {
        if (channel === "code:projects") return [o.project];
        if (channel === "code:info") return { sandbox: o.sandbox, platform: process.platform };
        if (channel === "code:models") return o.models();
        return o.call(channel, arg);
      },
      { offer: (next) => void setOffer(next), ask: (j) => askBrowser(j) },
      (id, push) => save(list.map((p) => (p.id !== id ? p : push ? { ...p, push } : { ...p, push: undefined }))),
      { computer: { name: "ngtr", platform: process.platform }, models: () => new Map(), working: () => {} },
    ));
  // The standing offer, listed in the account while it is open on the relay and said again every LISTED_BEAT_MS.
  const account = o.account;
  let offer: PairingOffer | null = null;
  /** ngtr is ending: nothing is listed again. */
  let ending = false;
  const publish = (): Promise<void> => {
    if (!account) return Promise.resolve();
    const c = account.computer;
    const req = offer
      ? account.call("/api/account/computers", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: c.id, name: c.name, platform: c.platform, room: offer.room, key: offer.desktopKey, models: false }), signal: AbortSignal.timeout(15_000) })
      : account.call(`/api/account/computers?id=${encodeURIComponent(c.id)}`, { method: "DELETE", signal: AbortSignal.timeout(15_000) });
    // Not listed this time (offline, signed out elsewhere): the next beat tries again, and a browser sees it as off.
    return req.then(
      () => {},
      () => {},
    );
  };
  const setOffer = (next: PairingOffer | null) => {
    if (ending && next) return Promise.resolve();
    offer = next;
    return publish();
  };
  const beat = account ? setInterval(() => offer && void publish(), LISTED_BEAT_MS) : null;
  beat?.unref();
  /** A browser proved it holds the listed offer: only the person at the terminal lets it in. */
  let deciding = false;
  const askBrowser = async (j: { name: string; code: string; use: string }): Promise<Access | null> => {
    const q = account && !deciding ? accountJoin(list, j) : null;
    if (!account || !q) return null;
    deciding = true;
    try {
      return await account.ask(q.name, q.code);
    } finally {
      deciding = false;
    }
  };
  if (list.length || account) start().set(list);
  if (account) start().lobby(o.relay);
  // Phones that turned notifications on hear when a session needs an answer, or finished a turn that took a while
  // (docs/product/phone.md#notifications); ngtr can't tell whether you're looking at the terminal.
  const watch = attentionWatcher();
  const off = o.host.subscribe((ev) => {
    if (ev.type !== "run.changed" || !links || !list.some((p) => p.push)) return;
    const a = watch(ev.id, ev.run, o.host.snapshot().sessions[ev.id]?.title ?? "");
    if (a && worthAnnouncing(a)) links.notify({ kind: a.kind, session: a.session, title: a.title, body: a.body });
  });
  return {
    list: () => list,
    pair: (access) => start().pair(o.relay, access, "code"),
    cancel: () => links?.cancel(),
    remove: (id) => save(list.filter((p) => p.id !== id)),
    unlist: () => {
      ending = true;
      if (beat) clearInterval(beat);
      // Off the account's list as ngtr ends, so a browser doesn't offer to continue on it.
      return account ? setOffer(null) : Promise.resolve();
    },
    stop: () => {
      off();
      if (beat) clearInterval(beat);
      links?.stop();
    },
  };
}

/**
 * `/phone` in either interface (docs/product/remote.md#from-ngtr): no argument or an access level shows a pairing link
 * and its QR code, `list` the paired devices, `remove <name>` unpairs one.
 */
export async function phoneCommand(phones: NgtrPhones | null, args: string): Promise<Line[]> {
  const [verb = "", ...rest] = args.trim().split(/\s+/);
  if (!phones) return [[{ text: say("noRelay"), style: "error" }]];
  if (verb === "list") {
    const list = phones.list();
    if (!list.length) return [[{ text: say("none"), style: "muted" }]];
    return [
      ...list.map((p): Line => [{ text: "● ", style: "ok" }, { text: say("item", { name: p.name, access: p.access, push: p.push ? "on" : "off" }) }]),
      [],
      [{ text: say("listHint"), style: "faint" }],
    ];
  }
  if (verb === "remove") {
    const name = rest.join(" ");
    const p = findPhone(phones.list(), name);
    if (!p) return [[{ text: say("notFound", { name }), style: "error" }]];
    phones.remove(p.id);
    return [[{ text: say("removed", { name: p.name }), style: "muted" }]];
  }
  const access = verb === "" ? "steer" : (ACCESS_LEVELS as readonly string[]).includes(verb) ? (verb as Access) : null;
  if (!access) return [[{ text: say("usage"), style: "error" }]];
  try {
    const { link, expiresAt } = await phones.pair(access);
    const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000));
    return [
      [{ text: say("scan"), style: "bold" }],
      [],
      ...qrText(link)
        .split("\n")
        .map((row): Line => [{ text: `  ${row}` }]),
      [],
      [{ text: link, style: "accent" }],
      [],
      [{ text: say("access", { access }), style: "muted" }],
      [{ text: say("once", { minutes }), style: "faint" }],
    ];
  } catch (e) {
    return [[{ text: e instanceof Error ? e.message : String(e), style: "error" }]];
  }
}

/** A device paired: the line either interface shows. */
export const pairedText = (name: string) => say("paired", { name });
