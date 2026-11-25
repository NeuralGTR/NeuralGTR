import { CONTENT_POLICY, MODEL_API_URLS } from "@/lib/server/config";
import { listModels } from "@/lib/server/models";
import { gate } from "@/lib/server/accounts/http";
import { withConnections } from "@/lib/server/providers/context";

/**
 * The models of every reachable model server (see NEURALGTR_API_URLS), then the user's own
 * provider connections (docs/product/providers.md). 502 only when there is nothing to chat with.
 */
export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const { models, down } = await withConnections(request, who.user, listModels);
  if (!models.length) {
    return Response.json(
      { object: "list", data: [], error: `Model server unreachable at ${MODEL_API_URLS.join(", ")}`, ...(down.length ? { down } : {}) },
      { status: 502 },
    );
  }
  // A hosting channel's content setting applies to every model's chats (api/chat/route.ts): the picker tags them.
  const data = CONTENT_POLICY === "none" ? models : models.map((m) => ({ ...m, filtered: true }));
  return Response.json({ object: "list", data, ...(down.length ? { down } : {}) });
}
