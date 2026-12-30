import { createHmac, timingSafeEqual } from "node:crypto";

import { revalidateTag } from "next/cache";

import { AccountError } from "@/lib/server/accounts/core";
import { clientOf, errorResponse, limitedBytes, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { RELEASES_TAG } from "@/lib/server/changelog";
import { requestSurface } from "@/lib/server/request-surface";

/** GitHub describes each of a release's files, about 70 of them, so its message is some hundred kilobytes. */
const MAX_BODY = 2_000_000;
const PER_HOUR = 60;
const MIN_SECRET = 32;

/**
 * POST /api/releases/changed: GitHub's webhook saying that a release was published, changed or taken back
 * (docs/product/web.md#changelog). It counts only with GitHub's signature over the body, made with
 * `NEURALGTR_GITHUB_WEBHOOK_SECRET`; without that secret the route isn't there. What the message says is never used,
 * so one sent twice does no more than have the list read again.
 */
export async function POST(request: Request) {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const secret = process.env.NEURALGTR_GITHUB_WEBHOOK_SECRET?.trim() ?? "";
    const surface = await requestSurface();
    if (secret.length < MIN_SECRET || surface === "desktop" || surface === "admin") return answer(404);
    rateLimit(`releases-changed:${networkOf(clientOf(request).ip)}`, PER_HOUR, 3_600_000);
    const body = await limitedBytes(request, MAX_BODY, "Too large.");
    const got = Buffer.from(request.headers.get("x-hub-signature-256") ?? "");
    const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return answer(401);
    if (request.headers.get("x-github-event") === "release") revalidateTag(RELEASES_TAG, { expire: 0 });
    return answer(204);
  } catch (e) {
    if (e instanceof AccountError) return answer(e.status);
    return errorResponse(e);
  }
}
