"use client";

import { useCallback, useEffect, useState } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import type { ApiStatus } from "@/lib/models/local-api-status";

/** The local API for other apps, in NeuralGTR Desktop: how it is, and its changes. `failed` is why it couldn't be read. */
export function useLocalApi() {
  const [api, setApi] = useState<ApiStatus | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const read = () => void desktopCall<ApiStatus>("local-api:status").then(setApi, (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
    read();
    return onDesktopEvent("local-api:changed", read);
  }, []);

  /** Rejects with the words to show. */
  const change = useCallback(async (to: { on?: boolean; port?: number; origins?: string[] }) => setApi(await desktopCall<ApiStatus>("local-api:set", to)), []);
  const newKey = useCallback(async () => setApi(await desktopCall<ApiStatus>("local-api:new-key")), []);
  return { api, failed, change, newKey };
}
