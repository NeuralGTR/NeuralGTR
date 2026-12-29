import { body, currentUser, handler, json, rateLimit } from "@/lib/server/accounts/http";
import { AccountError, CLI_METHOD } from "@/lib/server/accounts/store";
import { publishSync } from "@/lib/server/sync/events";
import { codeSessionOwners, push } from "@/lib/server/sync/store";
import { cleanComputer, cleanSyncedSession, MAX_SESSIONS } from "@/lib/sync/code-session-copy";
import { ID_PATTERN } from "@/lib/sync/types";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");
const GONE_MAX = 500;

/**
 * ngtr's Code sessions in the account (docs/product/sync.md#code-sessions). PUT {computer, sessions, gone}: the
 * signed-in ngtr (its bearer session, `ngtr login`) saves the copies of its sessions that changed and deletes the ones
 * it deleted or kept to the computer; the computer's copies past its MAX_SESSIONS newest go too. Several ngtr runs on
 * one computer each send only their own changes, so none deletes another's. It writes nothing but `code-session` items,
 * never one another computer wrote, and reads nothing back: ngtr's token still can't read the account's chats.
 */
export const PUT = handler(async ({ request }) => {
  const s = await currentUser(request, { bearer: true });
  if (!s) throw new AccountError(errorText("accounts.signInFirst"), 401);
  if (s.method !== CLI_METHOD) throw new AccountError(errorText("codeSessions.notThisClient"), 403);
  rateLimit(`code-sessions:${s.user.id}`, 30, 60_000);
  const b = await body<{ computer?: unknown; sessions?: unknown; gone?: unknown }>(request);
  const computer = cleanComputer(b.computer);
  const goneIn = b.gone ?? [];
  if (!computer || !Array.isArray(b.sessions) || b.sessions.length > MAX_SESSIONS || !Array.isArray(goneIn) || goneIn.length > GONE_MAX)
    throw new AccountError(errorText("codeSessions.invalid"), 400);
  const owners = await codeSessionOwners(s.user.id);
  const free = (id: string) => (owners.get(id)?.computer ?? computer.id) === computer.id;
  const sessions = b.sessions.flatMap((x) => {
    const c = cleanSyncedSession(x, computer);
    return c && free(c.id) ? [c] : [];
  });
  const gone = new Set(goneIn.filter((id): id is string => typeof id === "string" && ID_PATTERN.test(id) && owners.get(id)?.computer === computer.id));
  // The computer's copies after this: its MAX_SESSIONS newest stay, as a desktop app's do.
  const mine = new Map([...owners].filter(([id, o]) => o.computer === computer.id && !gone.has(id)).map(([id, o]) => [id, o.updatedAt]));
  for (const x of sessions) mine.set(x.id, x.updatedAt);
  for (const [id] of [...mine].sort((x, y) => y[1] - x[1]).slice(MAX_SESSIONS)) gone.add(id);
  const kept = sessions.filter((x) => !gone.has(x.id));
  const deleted = [...gone].filter((id) => owners.has(id));
  if (!kept.length && !deleted.length) return json({ saved: 0, deleted: 0 });
  const now = Date.now();
  const res = await push(s.user.id, [
    ...kept.map((x) => ({ kind: "code-session", id: x.id, stamp: now, data: x })),
    ...deleted.map((id) => ({ kind: "code-session", id, stamp: now, deleted: true })),
  ]);
  publishSync(s.user.id, { type: "sync", rev: res.rev });
  return json({ saved: kept.length, deleted: deleted.length });
});
