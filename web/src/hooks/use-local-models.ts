"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import type { SearchJob } from "@/lib/models/local-jobs";
import { loadsAhead } from "@/lib/models/local-load";
import { localGone, localToLoad, watchLocalModels, type DownloadState, type Engine, type ImportView, type LocalStatus, type RepoFiles, type SearchResult } from "@/lib/models/local-models";
import { IDLE, openRepo, transition, type SearchState } from "@/lib/models/local-search-machine";

/** Hugging Face can be slow; past this a search or a file list ends as failed instead of loading forever. */
const TIMEOUT = 25_000;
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
 * The local models' status in NeuralGTR Desktop (null in a browser and until the first answer), kept current: the
 * list on every change, the download's state as it moves. `onChanged` runs after each new list.
 */
export function useLocalStatus(onChanged?: () => void): LocalStatus | null {
  const [status, setStatus] = useState<LocalStatus | null>(null);
  // The caller's callback may change every render; subscribe once and call the latest one.
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  }, [onChanged]);
  useEffect(
    () =>
      watchLocalModels((s) => {
        setStatus(s);
        changed.current?.();
      }),
    [],
  );
  useEffect(() => onDesktopEvent("local-models:progress", (d) => setStatus((s) => (s ? { ...s, download: d as DownloadState } : s))), []);
  return status;
}

/**
 * A Hugging Face search for an engine's models as the user types (Settings → Models and the model picker): searched once typing
 * pauses, every request ending in a state (found, failed or timed out, lib/models/local-search-machine.ts), and a
 * result's sizes opened and closed with `toggleSizes`. An empty query is idle.
 */
export function useModelSearch(query: string, engine: Engine = "llama", job: SearchJob = "chat"): { search: SearchState; toggleSizes: (repo: string) => void } {
  const t = useTranslations("localModels.search");
  const [search, dispatch] = useReducer(transition, IDLE);
  const attempt = useRef(0);
  const timeout = t("timeout");

  useEffect(() => {
    const timer = setTimeout(() => {
      const id = ++attempt.current;
      const q = query.trim();
      dispatch({ type: "search", query: q, attempt: id });
      if (!q) return;
      const late = setTimeout(() => dispatch({ type: "searchFailed", attempt: id, error: timeout }), TIMEOUT);
      desktopCall<SearchResult[]>("local-models:search", { query: q, engine, job })
        .then(
          (results) => dispatch({ type: "found", attempt: id, results }),
          (e) => dispatch({ type: "searchFailed", attempt: id, error: message(e) }),
        )
        .finally(() => clearTimeout(late));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, engine, job, timeout]);

  const toggleSizes = useCallback(
    (repo: string) => {
      if (openRepo(search) === repo) return dispatch({ type: "close" });
      const id = ++attempt.current;
      dispatch({ type: "open", repo, attempt: id });
      const late = setTimeout(() => dispatch({ type: "filesFailed", attempt: id, error: timeout }), TIMEOUT);
      desktopCall<RepoFiles>("local-models:files", { repo, engine })
        .then(
          (files) => dispatch({ type: "files", attempt: id, files }),
          (e) => dispatch({ type: "filesFailed", attempt: id, error: message(e) }),
        )
        .finally(() => clearTimeout(late));
    },
    [search, engine, timeout],
  );

  return { search, toggleSizes };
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
