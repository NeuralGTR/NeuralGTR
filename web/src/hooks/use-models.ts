"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { fetchModels, type ModelInfo } from "@/lib/chat/api-client";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { anywhereModels } from "@/lib/models/anywhere";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { localModelOf } from "@/lib/models/local-models";
import { chooseModel } from "@/lib/models/model-choice";
import { takePick } from "@/lib/models/picked";
import { withCustomModels } from "@/lib/models/model-options";
import { keptComputers, onComputers } from "@/lib/pairing/anywhere-store";
import type { ChatSettings } from "@/types/chat";

/**
 * Every model on offer: the server's, and in a browser those of the user's own computers (Local Anywhere,
 * docs/product/local-anywhere.md), which work even when our server has none.
 */
async function listModels(): Promise<ModelInfo[]> {
  const away = desktopBridge() ? [] : anywhereModels(await keptComputers());
  return fetchModels().then(
    (list) => [...list, ...away],
    (e: unknown) => (away.length ? away : Promise.reject(e)),
  );
}

/** The models the server and this device's connections offer, plus the ones typed by hand; keeps `settings.model` on one that exists. */
export function useModels(customModels: ChatSettings["customModels"], setSettings: Dispatch<SetStateAction<ChatSettings>>) {
  const t = useTranslations("chat.models");
  const [listed, setModels] = useState<ModelInfo[]>([]);
  // The server's list plus models typed by hand in the picker.
  const models = useMemo(() => withCustomModels(listed, customModels), [listed, customModels]);
  const [serverError, setServerError] = useState<string | null>(null);

  // The first model list of this visit drops a research model saved from an earlier one (lib/models/model-choice.ts).
  const modelsLoaded = useRef(false);
  const applyModels = useCallback((list: ModelInfo[]) => {
    setModels(list);
    setServerError(list.length ? null : t("noModelLoaded"));
    const firstLoad = !modelsLoaded.current && list.length > 0;
    if (list.length) modelsLoaded.current = true;
    const picked = list.length ? takePick() : null;
    setSettings((s) => {
      // In the desktop app a chosen local model stays chosen until the list of local models is in.
      const keep = desktopBridge() ? (id: string) => localModelOf(id) !== null : undefined;
      const all = withCustomModels(list, s.customModels);
      const model = picked && all.some((m) => m.id === picked) ? picked : chooseModel(all, s.model, firstLoad, "chat", keep);
      return model === s.model ? s : { ...s, model };
    });
  }, [setSettings, t]);
  const applyModelsError = useCallback((e: unknown) => setServerError(e instanceof Error ? e.message : String(e)), []);

  const refreshModels = useCallback(
    () => listModels().then(applyModels, applyModelsError),
    [applyModels, applyModelsError],
  );

  // Ask the model server what it is serving once on mount, and again when this device's provider
  // connections or the connected computers change (Settings → Models).
  useEffect(() => {
    const read = () => void listModels().then(applyModels, applyModelsError);
    read();
    const offs = [onDeviceConnections(read), onComputers(read)];
    return () => offs.forEach((off) => off());
  }, [applyModels, applyModelsError]);

  return { models, serverError, setServerError, refreshModels };
}
