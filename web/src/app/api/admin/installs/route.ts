import { isInstallRange } from "@/lib/analytics/installs";
import { latestRelease } from "@/lib/changelog/changelog";
import { installerDownloads } from "@/lib/changelog/downloads";
import { adminHandler, json } from "@/lib/server/accounts/http";
import { installsReport } from "@/lib/server/analytics/installs";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { loadReleases } from "@/lib/server/changelog";
import { ngtrDownloads } from "@/lib/server/npm-downloads";

/** Installed copies of the desktop app and the version each is on (docs/product/admin.md#app-installs): `?range=7d`. */
export const GET = adminHandler("analytics.view", async ({ request }) => {
  const range = new URL(request.url).searchParams.get("range");
  const [report, list, ngtr] = await Promise.all([installsReport(isInstallRange(range) ? range : "7d"), loadReleases(), ngtrDownloads()]);
  const releases = list.status === "ok" ? list.releases : null;
  return json({
    enabled: analyticsEnabled(),
    report: { ...report, ngtr, downloads: releases && installerDownloads(releases), latest: (releases && latestRelease(releases)?.tag.replace(/^v/, "")) ?? null },
  });
});
