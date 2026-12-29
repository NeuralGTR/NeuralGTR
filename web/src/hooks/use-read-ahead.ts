"use client";

import { useEffect, useSyncExternalStore } from "react";

import { isLocalModel, localReady, onLocalStates } from "@/lib/models/local-label";
import { forgetRead, IDLE, onReadAhead, planRead, readAheadState, unplanRead, type ReadAhead } from "@/lib/models/read-ahead";

/** Settings, chats and tools settle for this long before the model is asked to read them. */
const SETTLE_MS = 400;

/**
 * Has the chosen local model read a new chat's instructions and tools once it is loaded (lib/models/read-ahead.ts), while
 * chats are on screen (`on`): Code has its own instructions, and shouldn't share the model with a chat nobody is in.
 * `read` changes with everything that goes into them, and reading the same thing twice does nothing.
 */
export function useReadAhead(on: boolean, model: string, label: string | undefined, read: () => Promise<void>): void {
  const ready = useSyncExternalStore(onLocalStates, () => isLocalModel(model) && localReady(label) === true, () => false);
  useEffect(() => {
    // What an unloaded model had read is gone with it.
    if (!ready) forgetRead();
  }, [ready, model]);
  useEffect(() => {
    if (!on || !ready) return;
    planRead(model);
    const timer = setTimeout(() => void read().then(unplanRead, unplanRead), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [on, ready, read, model]);
  useEffect(() => {
    if (!on) unplanRead();
  }, [on]);
}

export const useReadAheadState = (): ReadAhead => useSyncExternalStore(onReadAhead, readAheadState, () => IDLE);
