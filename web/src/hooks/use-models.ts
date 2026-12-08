"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { fetchModels, type ModelInfo } from "@/lib/chat/api-client";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { localModelOf } from "@/lib/models/local-models";
import { chooseModel } from "@/lib/models/model-choice";
import { withCustomModels } from "@/lib/models/model-options";
import type { ChatSettings } from "@/types/chat";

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
    setSettings((s) => {
      // In the desktop app a chosen local model that isn't running stays chosen; useLocalModels starts it again.
      const keep = desktopBridge() ? (id: string) => localModelOf(id) !== null : undefined;
      const model = chooseModel(withCustomModels(list, s.customModels), s.model, firstLoad, "chat", keep);
      return model === s.model ? s : { ...s, model };
    });
  }, [setSettings, t]);
  const applyModelsError = useCallback((e: unknown) => setServerError(e instanceof Error ? e.message : String(e)), []);

  const refreshModels = useCallback(
    () => fetchModels().then(applyModels, applyModelsError),
    [applyModels, applyModelsError],
  );

  // Ask the model server what it is serving once on mount, and again when this device's provider
  // connections change (Settings → Models).
  useEffect(() => {
    fetchModels().then(applyModels, applyModelsError);
    return onDeviceConnections(() => void fetchModels().then(applyModels, applyModelsError));
  }, [applyModels, applyModelsError]);

  return { models, serverError, setServerError, refreshModels };
}
