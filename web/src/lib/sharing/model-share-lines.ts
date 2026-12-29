/** The lines under a shared connection and the people in it, on the page and in the native app. */

import { translator } from "@/lib/i18n/core";

import type { JoinedModelShare, OwnedModelShare } from "./model-shares";

const usedLine = (used: number, perDay: number): string => {
  const t = translator("settings");
  return perDay ? t("sharedModels.usedOf", { used, perDay }) : t("sharedModels.usedAny", { used });
};

export function ownedLine(s: OwnedModelShare): string {
  const t = translator("settings");
  return t("sharedModels.ownedLine", { connection: s.connectionLabel, count: s.models.length, people: s.members.length, max: s.maxMembers });
}

export const memberLine = (m: OwnedModelShare["members"][number], perDay: number): string => `${m.email} · ${usedLine(m.usedToday, perDay)}`;

export function joinedLine(s: JoinedModelShare): string {
  const t = translator("settings");
  return `${t("sharedModels.joinedLine", { owner: s.owner, count: s.models.length })} · ${usedLine(s.usedToday, s.perDay)}`;
}

/** The models named in the form, or all the connection lists when none are. */
export const sharedList = (typed: string, listed: string[]): string[] =>
  typed.trim()
    ? typed
        .split(/[\n,]/)
        .map((m) => m.trim())
        .filter(Boolean)
    : listed;
