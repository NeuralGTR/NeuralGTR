import { MODEL_API_URLS } from "@/lib/server/config";
import { listModels } from "@/lib/server/models";

/** The models of every reachable model server (see NEURALGTR_API_URLS). */
export async function GET() {
  const { models, down } = await listModels();
  if (!models.length) {
    return Response.json(
      { object: "list", data: [], error: `Model server unreachable at ${MODEL_API_URLS.join(", ")}` },
      { status: 502 },
    );
  }
  return Response.json({ object: "list", data: models, ...(down.length ? { down } : {}) });
}
