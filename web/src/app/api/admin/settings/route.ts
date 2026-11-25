import type { AdminSettings } from "@/lib/accounts/types";
import { accountsMode, adminHandler, body, json } from "@/lib/server/accounts/http";
import { audit, getSettings, updateSettings } from "@/lib/server/accounts/store";

/** Site settings plus the server's fixed ones (from environment variables), shown read-only. */
export const GET = adminHandler("settings.view", async () =>
  json({ settings: await getSettings(), env: { mode: accountsMode(), adminEmails: Boolean(process.env.NEURALGTR_ADMIN_EMAILS?.trim()) } }),
);

export const PATCH = adminHandler("settings.manage", async ({ request, user, client }) => {
  const patch = await body<Partial<AdminSettings>>(request);
  const before = await getSettings();
  const settings = await updateSettings(patch);
  const changed = Object.fromEntries(
    Object.entries(settings).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof AdminSettings])),
  );
  if (Object.keys(changed).length) await audit("admin.settings", { actor: user.id, ip: client.ip, detail: changed });
  return json({ settings });
});
