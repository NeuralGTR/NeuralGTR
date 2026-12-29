/**
 * What connects to this computer, for the native app (commands.ts): Code's plugins, the browser extension, paired phones and
 * browsers (docs/product/phone.md) and Local Anywhere (docs/product/local-anywhere.md). The main process keeps all of it
 * and asks in its own dialogs; here it gets the words the page shows. Changing one is the main process's own call.
 */

import { encode } from "uqr";

import { pluginAdds, pluginSource } from "@/lib/agent/plugin-words";
import type { PluginInfo } from "@/lib/agent/plugins";
import { desktopBrowserCommand, desktopBrowserStatus } from "@/lib/browser/client";
import { browserSummary } from "@/lib/browser/summary";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { DEFAULT_PER_DAY, GUEST_LENGTHS } from "@/lib/pairing/guests";
import { ACCESS_LEVELS, type AccountTrust, type ModelsTrust } from "@/lib/pairing/pairing";
import { guestLine, hostOf, phoneLine, type ShownPhone } from "@/lib/pairing/shown";

import type { Command } from "./commands";
import { bool, object, oneOf, optional, text, whole, type Fields } from "./fields";
import { takeThemes } from "./plugin-looks";
import type { AnywhereView, BrowserLinkView, PairView, PhonesView, PluginView } from "./protocol";

interface Phones {
  phones: ShownPhone[];
  relay: string;
  keychain: boolean;
  listed: boolean;
  trust?: AccountTrust;
  account: string | null;
}
const phones = () => desktopCall<Phones>("phone:list");

const DAY = 86_400_000;
/** Who an invite is for, with the end counted from now. */
const guest = (g: Fields) => {
  const days = oneOf(String(whole(g.days, "days")), GUEST_LENGTHS.map(String), "days");
  return { label: text(g.label, "label", 60).trim(), perDay: whole(g.perDay, "perDay"), ...(days !== "0" ? { until: Date.now() + Number(days) * DAY } : {}) };
};

export const deviceCommands: Record<string, Command> = {
  /** The user's own plugins; with `ask`, the app's dialog asks about each one that isn't on yet first. */
  "code.plugins": async (a): Promise<PluginView[]> => {
    const { plugins } = await desktopCall<{ plugins: PluginInfo[] }>("code:plugins", { ask: a.ask === true });
    takeThemes(plugins);
    return plugins.map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version ?? null,
      description: p.description ?? null,
      on: p.approved,
      error: p.error ?? null,
      adds: pluginAdds(p),
      from: pluginSource(p).text,
      source: p.source?.kind ?? null,
      panels: (p.approved ? (p.slots ?? []) : []).flatMap((s) => (s.slot === "panel" && s.place === "settings" ? [{ id: s.id, title: s.title }] : [])),
    }));
  },
  /** How the browser link is, after starting (`pair` true) or ending a pairing. Null while it can't be told. */
  "code.browser": async (a): Promise<BrowserLinkView | null> => {
    const pair = optional(a.pair, (v) => bool(v, "pair"));
    if (pair !== undefined) await desktopBrowserCommand(pair ? "browser.pair" : "browser.pair-cancel");
    const s = await desktopBrowserStatus();
    return s && { summary: browserSummary(s), failed: !!s.error, paired: s.paired > 0, code: s.pairing?.code ?? null };
  },
  "code.phones": async (): Promise<PhonesView> => {
    const v = await phones();
    return {
      phones: v.phones.filter((p) => p.use !== "models").map((p) => ({ id: p.id, name: p.name, access: p.access, line: phoneLine(p) })),
      relay: v.relay,
      keychain: v.keychain,
      listed: v.listed,
      account: v.account && hostOf(v.account),
      trust: v.trust ?? "ask",
    };
  },
  anywhere: async (): Promise<AnywhereView> => {
    const [s, v] = await Promise.all([desktopCall<{ on: boolean; awake: boolean; trust: ModelsTrust }>("anywhere:get"), phones()]);
    const own = v.phones.filter((p) => p.use === "models");
    const now = Date.now();
    return {
      on: s.on,
      awake: s.awake,
      trust: s.trust,
      // Signed in: the site the other devices are most likely signed in to as well.
      relay: v.account ?? v.relay,
      keychain: v.keychain,
      account: v.listed && !!v.account,
      devices: own.filter((p) => !p.guest).map((p) => ({ id: p.id, name: p.name, since: translator("anywhere")("share.since", { when: new Date(p.createdAt) }) })),
      guests: own.flatMap((p) => {
        if (!p.guest) return [];
        const { text: line, ended } = guestLine(p, p.guest, now);
        return [{ id: p.id, name: p.name, line, ended, perDay: p.guest.perDay }];
      }),
      perDay: DEFAULT_PER_DAY,
      lengths: GUEST_LENGTHS,
    };
  },
  /** A link for one device: for Code with an `access`, else for the models, a `guest`'s or the user's own. `phone:paired` says who used it. */
  pair: async (a): Promise<PairView> => {
    const relay = text(a.relay, "relay", 300);
    const access = optional(a.access, (v) => oneOf(v, ACCESS_LEVELS, "access"));
    const terms = optional(a.guest, (v) => guest(object(v, "guest")));
    const made = await desktopCall<{ link: string; expiresAt: number }>("phone:pair", access ? { relay, access } : { relay, use: "models", ...(terms ? { guest: terms } : {}) });
    const code = encode(made.link, { ecc: "M", border: 2 }).data.map((row) => row.map((on) => (on ? "1" : "0")).join(""));
    return { link: made.link, expiresAt: made.expiresAt, code };
  },
};
