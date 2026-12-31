import { allDownloads } from "@/lib/analytics/installs";
import { parseReportQuery } from "@/lib/analytics/report";
import { installerDownloads } from "@/lib/changelog/downloads";
import { adminHandler, json } from "@/lib/server/accounts/http";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { people } from "@/lib/server/analytics/store";
import { loadReleases } from "@/lib/server/changelog";

/**
 * How many people use the app, guests included (docs/product/analytics.md#people): `?range=7d&tz=Europe/Berlin`, and the
 * desktop app's downloads since its first release, whatever the range (null when GitHub couldn't be reached).
 */
export const GET = adminHandler("analytics.view", async ({ request }) => {
  const q = parseReportQuery(new URL(request.url).searchParams);
  const [report, list] = await Promise.all([people({ ...q, filters: {} }), loadReleases()]);
  return json({ enabled: analyticsEnabled(), report, downloads: list.status === "ok" ? allDownloads(installerDownloads(list.releases)) : null });
});
