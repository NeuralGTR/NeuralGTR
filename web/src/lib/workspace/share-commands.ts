/**
 * Connections shared with other accounts, for the native app (commands.ts; docs/product/sharing.md#shared-models). The
 * service keeps and enforces everything; this asks it and gives the lines the page shows. A provider's key is never in it.
 */

import { api } from "@/lib/accounts/client";
import { listAccountConnections } from "@/lib/models/provider-api";
import { joinedLine, memberLine, ownedLine, sharedList } from "@/lib/sharing/model-share-lines";
import { DEFAULT_MODEL_SHARE, modelShareLink, type JoinedModelShare, type OwnedModelShare } from "@/lib/sharing/model-shares";

import type { Command, Reach } from "./commands";
import { oneOf, optional, text, whole } from "./fields";
import type { ModelSharesView } from "./protocol";

const SHARES = "/api/model-shares";
const member = (share: string, user?: string) => `${SHARES}/members?${new URLSearchParams(user ? { share, user } : { share })}`;

async function shares({ now }: Reach): Promise<ModelSharesView> {
  const [{ owned, joined }, connections] = await Promise.all([api<{ owned: OwnedModelShare[]; joined: JoinedModelShare[] }>(SHARES), listAccountConnections()]);
  // Links others open point at the service, never at this computer.
  const base = now().features.app?.server ?? "";
  return {
    owned: owned.map((s) => ({
      id: s.id,
      name: s.name,
      line: ownedLine(s),
      perDay: s.perDay,
      link: s.token && base ? modelShareLink(base, s.token) : null,
      members: s.members.map((m) => ({ id: m.id, name: m.name, line: memberLine(m, s.perDay) })),
    })),
    joined: joined.map((s) => ({ id: s.id, name: s.name, line: joinedLine(s) })),
    connections: connections.filter((c) => !owned.some((s) => s.connection === c.id)).map(({ id, label, models }) => ({ id, label, models })),
    ...DEFAULT_MODEL_SHARE,
  };
}

/** Each change answers with how the shares are after it. */
export const shareCommands: Record<string, Command> = {
  "model-shares": (_a, r) => shares(r),
  /** `models`: as typed, one a line or with commas; nothing means all the connection lists. */
  "model-shares.create": async (a, r) => {
    const id = text(a.connection, "connection", 200);
    const connection = (await listAccountConnections()).find((c) => c.id === id);
    const models = sharedList(typeof a.models === "string" ? a.models.slice(0, 20_000) : "", connection?.models ?? []);
    await api(SHARES, { body: { connection: id, name: text(a.name, "name", 60).trim(), models, perDay: whole(a.perDay, "perDay"), maxMembers: Math.max(1, whole(a.maxMembers, "maxMembers")) } });
    return shares(r);
  },
  /** `link`: "new" makes one, and ends the one before; "off" ends it. */
  "model-shares.change": async (a, r) => {
    const perDay = optional(a.perDay, (v) => whole(v, "perDay"));
    const link = optional(a.link, (v) => oneOf(v, ["new", "off"] as const, "link"));
    await api(SHARES, { method: "PATCH", body: { id: text(a.id, "id", 200), ...(perDay === undefined ? {} : { perDay }), ...(link ? { link } : {}) } });
    return shares(r);
  },
  "model-shares.delete": async (a, r) => {
    await api(`${SHARES}?${new URLSearchParams({ id: text(a.id, "id", 200) })}`, { method: "DELETE" });
    return shares(r);
  },
  "model-shares.remove": async (a, r) => {
    await api(member(text(a.id, "id", 200), text(a.user, "user", 200)), { method: "DELETE" });
    return shares(r);
  },
  /** Leaves somebody else's: its models go from the list. */
  "model-shares.leave": async (a, r) => {
    await api(member(text(a.id, "id", 200)), { method: "DELETE" });
    r.now().chat.refreshModels();
    return shares(r);
  },
};
