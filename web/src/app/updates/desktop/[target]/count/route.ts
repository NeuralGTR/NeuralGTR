import { INSTALL_TARGET, parsePing } from "@/lib/analytics/installs";
import { AccountError } from "@/lib/server/accounts/core";
import { clientOf, errorResponse, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { countInstall } from "@/lib/server/analytics/installs";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { loadReleases } from "@/lib/server/changelog";
import { requestSurface } from "@/lib/server/request-surface";

const MAX_BODY = 512;
/** A copy reports once a day, so this many an hour leaves room for an office behind one address; the rest try again later. */
const PER_HOUR = 60;

/**
 * POST /updates/desktop/<platform>-<arch>/count: an installed copy of the desktop app saying it was used today
 * (docs/product/analytics.md#app-installs): its version, the days since it last said so and the version it was on
 * then. Adds one to the day's total; no address, cookie or id is read into it. Only versions we released count, so
 * the table can't be filled with made-up ones. Anything but a 204 makes the app try again at its next check.
 */
export async function POST(request: Request, { params }: { params: Promise<{ target: string }> }) {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const surface = await requestSurface();
    const { target } = await params;
    const m = INSTALL_TARGET.exec(target);
    if (!m || surface === "desktop" || surface === "admin") return answer(404);
    // JSON only: a page on another site can't send it without a preflight, which nothing here answers.
    if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return answer(415);
    rateLimit(`installs:${networkOf(clientOf(request).ip)}`, PER_HOUR, 3_600_000);
    if (!analyticsEnabled()) return answer(204);
    const text = await request.text();
    if (text.length > MAX_BODY) return answer(413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return answer(400);
    }
    const ping = parsePing(raw);
    if (!ping) return answer(400);
    const list = await loadReleases();
    if (list.status !== "ok") return answer(503);
    const released = (v: string) => list.releases.some((r) => r.tag === `v${v}`);
    if (!released(ping.version)) return answer(404);
    await countInstall({ ...ping, from: ping.from && released(ping.from) ? ping.from : null }, m[1], m[2]);
    return answer(204);
  } catch (e) {
    if (e instanceof AccountError) return answer(e.status);
    return errorResponse(e);
  }
}
