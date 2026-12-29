import { gate } from "@/lib/server/accounts/http";
import { wakeModel } from "@/lib/server/models";

/** Starts a model's GPU ahead of the first message (voice mode, docs/product/web.md#voice-mode). Body: `{ model }`. */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const body = (await request.json().catch(() => null)) as { model?: unknown } | null;
  const model = typeof body?.model === "string" ? body.model.slice(0, 200) : "";
  await wakeModel(model);
  return new Response(null, { status: 204 });
}
