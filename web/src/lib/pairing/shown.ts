/** Paired devices as Settings lists them, on the page and in the native app. */

import { translator } from "@/lib/i18n/core";

import type { PairingUse } from "./channel";
import { guestEnded, type GuestTerms } from "./guests";
import type { Access } from "./pairing";

/** A pairing as the main process shows it (no key). */
export interface ShownPhone {
  id: string;
  name: string;
  relay: string;
  createdAt: number;
  access: Access;
  /** The phone turned notifications on (docs/product/phone.md#notifications). */
  notifications?: boolean;
  /** For Code (phones-settings.tsx), or for the local models (anywhere-settings.tsx). */
  use?: PairingUse;
  /** Another person let in by an invite, with the terms set for them (anywhere-guests.tsx). */
  guest?: GuestTerms;
  /** A guest's requests today. */
  usedToday?: number;
}

export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** How a device of the user's own is connected, and since when. */
export function phoneLine(p: ShownPhone): string {
  const t = translator("settings");
  return t("phones.throughPaired", { hostOf: hostOf(p.relay), when: new Date(p.createdAt), notifications: p.notifications ? "on" : "off" });
}

/** What a guest used today, and until when they are let in. */
export function guestLine(p: ShownPhone, terms: GuestTerms, now: number): { text: string; ended: boolean } {
  const t = translator("anywhere");
  const ended = guestEnded(terms, now);
  const used = p.usedToday ?? 0;
  const today = terms.perDay ? t("guests.usedOf", { used, perDay: terms.perDay }) : t("guests.usedAny", { used });
  if (!terms.until) return { text: today, ended };
  const when = new Date(terms.until);
  return { text: `${today} · ${ended ? t("guests.ended", { when }) : t("guests.until", { when })}`, ended };
}
