import { DESKTOP_METHOD } from "@/lib/server/accounts/auth";
import { json, limitedBody, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { AccountError } from "@/lib/server/accounts/store";
import { accountConnectors, deleteAccountConnector, saveAccountConnector } from "@/lib/server/connectors/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * The connectors kept in the account (docs/product/connectors.md#where-a-connector-is-kept), sign-ins included. Only a
 * desktop app's own session may call it, and only its main process holds one: the window's requests never come here
 * (desktop/src/account-rules.ts `accountRoute` leaves this path out), and a browser's session gets a 403.
 */
const desktopOnly = (method: string) => {
  if (method !== DESKTOP_METHOD) throw new AccountError(errorText("connectors.desktopOnly"), 403);
};

export const GET = userHandler(async ({ user, method }) => {
  desktopOnly(method);
  const connectors = await accountConnectors(user.id);
  if (!connectors) return json({ error: errorText("connectors.unreadable") }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return json({ connectors }, { headers: { "Cache-Control": "no-store" } });
});

export const PUT = userHandler(async ({ request, user, method, client }) => {
  desktopOnly(method);
  rateLimit(`connectors:${user.id}`, 60, 60_000);
  return json({ connector: await saveAccountConnector(user.id, await limitedBody(request, 32_000, errorText("connectors.invalid")), client.ip) });
});

export const DELETE = userHandler(async ({ request, user, method, client }) => {
  desktopOnly(method);
  rateLimit(`connectors:${user.id}`, 60, 60_000);
  await deleteAccountConnector(user.id, new URL(request.url).searchParams.get("name") ?? "", client.ip);
  return json({ ok: true });
});
