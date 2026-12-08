import { parseReportQuery } from "@/lib/analytics/report";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { report } from "@/lib/server/analytics/store";
import { adminHandler, json } from "@/lib/server/accounts/http";

/** The console's analytics report (docs/product/analytics.md#the-console): `?range=7d&tz=Europe/Berlin&f.country=DE`. */
export const GET = adminHandler("analytics.view", async ({ request }) => {
  const q = parseReportQuery(new URL(request.url).searchParams);
  return json({ enabled: analyticsEnabled(), report: await report(q) });
});
