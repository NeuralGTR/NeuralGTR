"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { loadsAhead } from "@/lib/models/local-load";
import { localGone, localToLoad, watchLocalModels, type ImportView, type LocalStatus } from "@/lib/models/local-models";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * In NeuralGTR Desktop: local models appear in the model picker (lib/models/local-models.ts). The chat's chosen one is
 * loaded when the window opens and when the user picks another, so a message doesn't wait for it, as far as Settings
 * says so for this `place`; one that was unloaded after a while without use is loaded by the next message.
 * `onGone` runs when the chosen one was deleted, for the chat to pick another; `onStatus` hears each new list.
 */
export function useLocalModels(place: "chat" | "code", model: string, onGone: () => void, onStatus?: (s: LocalStatus) => void): void {
  const latest = useRef({ model, onGone, onStatus });
  /** The chosen model already looked at: each is loaded ahead once, not again after it was unloaded. */
  const ahead = useRef<string | null>(null);
  const status = useRef<LocalStatus | null>(null);
  const look = useCallback((s: LocalStatus) => {
    const chosen = latest.current.model;
    if (ahead.current === chosen) return;
    // The first choice shown is the saved one, not one just picked (it is empty until the settings are read).
    const opening = !ahead.current;
    ahead.current = chosen;
    const id = localToLoad(s, chosen);
    // One that can't load says so when the message asks for it.
    if (id && loadsAhead(s.settings, place, opening, s.models.some((m) => m.running))) desktopCall("local-models:start", { id }).catch(() => undefined);
  }, [place]);
  useEffect(() => {
    latest.current = { model, onGone, onStatus };
    if (status.current) look(status.current);
  }, [model, onGone, onStatus, look]);
  useEffect(
    () =>
      watchLocalModels((s) => {
        status.current = s;
        latest.current.onStatus?.(s);
        if (localGone(s, latest.current.model)) return latest.current.onGone();
        look(s);
      }),
    [look],
  );
}

/**
 * Importing Safetensors weights in NeuralGTR Desktop (Settings → Models → On this computer → Import): the main process
 * runs the import and its lifecycle (desktop/src/local-convert-machine.ts) and reports each change; this mirrors it and
 * sends the user's choices. A request the main process refuses comes back as `error`.
 */
export function useLocalImport() {
  const [view, setView] = useState<ImportView>({ status: "idle" });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    desktopCall<ImportView>("local-models:import-status").then((v) => live && setView(v), () => undefined);
    const off = onDesktopEvent("local-models:import", (v) => setView(v as ImportView));
    return () => {
      live = false;
      off();
    };
  }, []);
  const call = useCallback((channel: string, arg?: unknown) => {
    setError(null);
    desktopCall<ImportView>(channel, arg).then(setView, (e) => setError(message(e)));
  }, []);
  return {
    view,
    error,
    check: (repo: string, quant?: string) => call("local-models:import-check", { repo, quant }),
    checkFolder: (quant?: string) => call("local-models:import-check", { folder: true, quant }),
    setQuant: (quant: string) => call("local-models:import-quant", { quant }),
    start: () => call("local-models:import-start"),
    cancel: () => call("local-models:import-cancel"),
  };
}
