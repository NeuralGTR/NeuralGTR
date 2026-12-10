import { CONTENT_POLICY } from "@/lib/server/config";
import { gate } from "@/lib/server/accounts/http";
import { listModels } from "@/lib/server/models";

/**
 * NeuralGTR's hosted models in the OpenAI list format a model server answers with (`context_length`, llama.cpp's
 * `architecture.input_modalities`), for NeuralGTR Desktop's bundled server, which lists this service as one of its
 * model servers (docs/product/desktop.md#hosted-models). Only this deployment's own models, never a provider
 * connection. `filtered` says this deployment's content setting applies to their chats.
 */
export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const { models } = await listModels();
  const data = models
    .filter((m) => !m.provider)
    .map((m) => {
      const input = [...(m.vision ? ["image"] : []), ...(m.video ? ["video"] : [])];
      return {
        id: m.id,
        object: "model",
        owned_by: "neuralgtr",
        ...(m.context_length ? { context_length: m.context_length } : {}),
        ...(input.length ? { architecture: { input_modalities: input } } : {}),
        ...(CONTENT_POLICY === "none" ? {} : { filtered: true }),
      };
    });
  return Response.json({ object: "list", data }, { headers: { "Cache-Control": "no-store" } });
}
