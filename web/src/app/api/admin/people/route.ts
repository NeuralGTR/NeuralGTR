import { parseReportQuery } from "@/lib/analytics/report";
import { adminHandler, json } from "@/lib/server/accounts/http";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { people } from "@/lib/server/analytics/store";

/** How many people use the app, guests included (docs/product/analytics.md#people): `?range=7d&tz=Europe/Berlin`. */
export const GET = adminHandler("analytics.view", async ({ request }) => {
  const q = parseReportQuery(new URL(request.url).searchParams);
  return json({ enabled: analyticsEnabled(), report: await people({ ...q, filters: {} }) });
});
