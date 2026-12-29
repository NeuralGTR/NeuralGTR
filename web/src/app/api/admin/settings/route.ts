import type { AdminSettings } from "@/lib/accounts/types";
import { electronRelease } from "@/lib/changelog/update-feed";
import { accountsMode, adminHandler, body, json } from "@/lib/server/accounts/http";
import { audit, getSettings, updateSettings } from "@/lib/server/accounts/store";
import { loadReleases } from "@/lib/server/changelog";

/**
 * Site settings plus the server's fixed ones (from environment variables), shown read-only, and the desktop release
 * the update feed offers now (for Release to everyone now; null when GitHub doesn't answer).
 */
export const GET = adminHandler("settings.view", async () => {
  const list = await loadReleases();
  const tag = list.status === "ok" ? electronRelease(list.releases)?.tag : undefined;
  const release = tag && /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  return json({ settings: await getSettings(), release: release || null, env: { mode: accountsMode(), adminEmails: Boolean(process.env.NEURALGTR_ADMIN_EMAILS?.trim()) } });
});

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
