import { clientOf, errorResponse, json, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { codeShareByToken } from "@/lib/server/sharing/code-sessions";
import { linkView } from "@/lib/server/sharing/store";
import type { LinkView } from "@/lib/sharing/types";

type P = { token: string };

/** Link views per network address per minute: far more than a person reads, far too few to try tokens. */
const VIEWS_PER_MINUTE = 120;

/**
 * A read-only link's chat or Code session (docs/product/sharing.md#read-only-link), for anyone with the link (no account
 * needed). Never indexed.
 */
export async function GET(request: Request, { params }: { params: Promise<P> }) {
  try {
    rateLimit(`share-view:${networkOf(clientOf(request).ip)}`, VIEWS_PER_MINUTE, 60_000);
    const token = (await params).token;
    const code = await codeShareByToken(token);
    const view: LinkView = code ? { kind: "code", session: code.content } : { kind: "chat", ...(await linkView(token)) };
    return json(view, { headers: { "X-Robots-Tag": "noindex, nofollow" } });
  } catch (e) {
    return errorResponse(e);
  }
}
