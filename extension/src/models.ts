/** The models the side panel can chat with, as its model menu and the settings page's default model list them. */

import type { ModelInfo } from "@/lib/chat/api-client";
import { errorText } from "@/lib/chat/api-errors";
import { translator } from "@/lib/i18n/core";
import { anywhereModels } from "@/lib/models/anywhere";
import { offeredModels } from "@/lib/models/model-choice";
import { modelTitle } from "@/lib/models/model-strengths";
import { keptComputers } from "@/lib/pairing/anywhere-store";

import { type Account, authHeaders } from "./account";

const say = translator("extension");

/** The model new side-panel chats start with (chrome.storage.local): picked in the panel or on the settings page. */
export const MODEL_KEY = "model";

export const savedModel = async (): Promise<string> => {
  const v = (await chrome.storage.local.get(MODEL_KEY))[MODEL_KEY];
  return typeof v === "string" ? v : "";
};

/** The server's models, then your computers' (Local Anywhere), which are listed even when the server's don't load. */
export async function listModels(a: Account): Promise<ModelInfo[]> {
  const [body, computers] = await Promise.all([
    fetch(`${a.server}/api/models`, { headers: authHeaders(a), credentials: "omit", signal: AbortSignal.timeout(20_000) })
      .then((res) => res.json())
      .catch((e: unknown) => ({ failed: e })) as Promise<{ data?: ModelInfo[]; error?: unknown; failed?: unknown }>,
    keptComputers().catch(() => []),
  ]);
  const list = [...offeredModels(body.data ?? []), ...anywhereModels(computers)];
  if (!list.length) {
    if (body.failed) throw body.failed;
    throw new Error(errorText(body.error, say("panel.theServerHasNoModels")));
  }
  return list;
}

/** A model in a menu: its name, and whose it is when it isn't the server's own. */
export const modelLabel = (m: ModelInfo) => (m.provider ? `${modelTitle(m)} · ${m.provider.label}` : modelTitle(m));

/** The same for the chosen model while it isn't listed (`isMissing`). */
export const missingLabel = (id: string) => say("panel.modelUnreachable", { model: modelTitle({ id }) });
