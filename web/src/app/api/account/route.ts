import type { AccountDetails } from "@/lib/accounts/types";
import { SESSION_COOKIE, body, clearCookie, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { listPasskeys } from "@/lib/server/accounts/passkeys";
import { deleteOwnAccount, googleLinkFor, listSessions, recoveryCodesLeft, toPublic, updateProfile, usageSummary } from "@/lib/server/accounts/store";
import { mailEnabled } from "@/lib/server/mail/mail";
import { requestSurface } from "@/lib/server/request-surface";
import { adminLink } from "@/lib/surface";

/** The signed-in account: profile, devices, usage. */
export const GET = userHandler(async ({ user, sessionId }) =>
  json({
    user: toPublic(user),
    sessions: await listSessions(user.id, sessionId),
    usage: await usageSummary(user),
    recoveryCodesLeft: recoveryCodesLeft(user),
    passkeys: await listPasskeys(user.id),
    googleLink: await googleLinkFor(user.id),
    passwordChangedAt: user.password_changed_at,
    mail: mailEnabled(),
    adminUrl: user.role === "admin" ? adminLink(await requestSurface()) : null,
  } satisfies AccountDetails),
);

/** Edits the profile (display name). Email changes go through /api/account/email. */
export const PATCH = userHandler(async ({ request, user }) => {
  const b = await body<{ name?: unknown }>(request);
  return json({ user: toPublic(await updateProfile(user.id, b)) });
});

/** Deletes the account for good (password required). */
export const DELETE = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 10, 15 * 60_000);
  const { password } = await body<{ password?: unknown }>(request);
  await deleteOwnAccount(user.id, password, client, sessionId);
  return json({ ok: true }, { headers: { "Set-Cookie": clearCookie(request, SESSION_COOKIE) } });
});
