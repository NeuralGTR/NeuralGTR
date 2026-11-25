import { errorResponse, json } from "@/lib/server/accounts/http";
import { linkView } from "@/lib/server/sharing/store";

type P = { token: string };

/** A read-only link's chat, for anyone with the link (no account needed). Never indexed. */
export async function GET(_: Request, { params }: { params: Promise<P> }) {
  try {
    return json(await linkView((await params).token), { headers: { "X-Robots-Tag": "noindex, nofollow" } });
  } catch (e) {
    return errorResponse(e);
  }
}
