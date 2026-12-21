import { ACCOUNT_FEATURES } from "@/lib/accounts/features";
import { AccountError } from "@/lib/server/accounts/core";
import { body, featuresCookies, featuresOf, json, rateLimit, userHandler } from "@/lib/server/accounts/http";

/**
 * POST /api/account/features `{ feature, on }`: turns one of the things this browser does through the account on or off
 * (docs/product/accounts.md#through-your-account). Kept in a cookie of this browser; the account and its other devices
 * don't change.
 */
export const POST = userHandler(async ({ request, user }) => {
  rateLimit(`features:${user.id}`, 60, 60_000);
  const b = await body<{ feature?: unknown; on?: unknown }>(request);
  const feature = ACCOUNT_FEATURES.find((f) => f === b.feature);
  if (!feature || typeof b.on !== "boolean") throw new AccountError("Unknown setting.", 400);
  const features = { ...featuresOf(request), [feature]: b.on };
  const headers = new Headers();
  for (const line of featuresCookies(request, features)) headers.append("Set-Cookie", line);
  return json({ features }, { headers });
});
