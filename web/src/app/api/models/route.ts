import { MODEL_API_URL } from "@/lib/server/config";

interface UpstreamModel {
  id: string;
  context_length?: number;
  meta?: { n_ctx?: number; n_ctx_train?: number };
  architecture?: { input_modalities?: string[] };
}

/**
 * The model server's models, normalized: `neuralgtr serve` reports `context_length`,
 * llama.cpp reports `meta.n_ctx` and `architecture.input_modalities` (vision).
 */
export async function GET() {
  try {
    const res = await fetch(`${MODEL_API_URL}/v1/models`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const json = (await res.json()) as { data?: UpstreamModel[] };
    const data = (json.data ?? []).map((m) => ({
      id: m.id,
      context_length: m.context_length ?? m.meta?.n_ctx ?? m.meta?.n_ctx_train,
      vision: m.architecture?.input_modalities?.includes("image") ?? false,
    }));
    return Response.json({ object: "list", data });
  } catch {
    return Response.json({ object: "list", data: [], error: `Model server unreachable at ${MODEL_API_URL}` }, { status: 502 });
  }
}
