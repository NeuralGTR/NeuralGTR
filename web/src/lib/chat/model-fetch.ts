/**
 * Where a model request goes: our server, or the user's own computer when the model runs there (Local Anywhere,
 * docs/product/local-anywhere.md). The one switch between them, so every request about a chat (the reply, its title,
 * summaries, memory) goes to the same place.
 */

import { anywhereModel } from "@/lib/models/anywhere";
import { providerHeaders } from "@/lib/models/device-providers";

export async function modelFetch(model: string | undefined, path: string, init: RequestInit = {}): Promise<Response> {
  if (anywhereModel(model)) return (await import("@/lib/pairing/anywhere-client")).anywhereRequest(model!, path, init);
  return fetch(path, init);
}

/** A JSON POST with this device's connections, which stay here when the model is on the user's own computer. */
export const modelPost = (model: string | undefined, path: string, body: string, init: RequestInit = {}): Promise<Response> =>
  modelFetch(model, path, { ...init, method: "POST", headers: { "Content-Type": "application/json", ...(anywhereModel(model) ? {} : providerHeaders()) }, body });
