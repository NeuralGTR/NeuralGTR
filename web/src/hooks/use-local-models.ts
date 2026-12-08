"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { chosenLocal, startLocalModel, watchLocalModels, type DownloadState, type LocalStatus, type RepoFiles, type SearchResult } from "@/lib/models/local-models";
import { IDLE, openRepo, transition, type SearchState } from "@/lib/models/local-search-machine";

/** Hugging Face can be slow; past this a search or a file list ends as failed instead of loading forever. */
const TIMEOUT = 25_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * In NeuralGTR Desktop: running local models appear in the model picker (lib/models/local-models.ts), and the chat's
 * chosen local model is started again when it isn't running (once per model per window, so a model that fails to
 * start isn't retried in a loop). `onGone` runs when the chosen one was deleted, for the chat to pick another.
 */
export function useLocalModels(model: string, onGone: () => void): void {
  const latest = useRef({ model, onGone });
  useEffect(() => {
    latest.current = { model, onGone };
  }, [model, onGone]);
  const tried = useRef(new Set<string>());
  useEffect(
    () =>
      watchLocalModels((s) => {
        const need = chosenLocal(s, latest.current.model);
        if (need?.action === "gone") latest.current.onGone();
        if (need?.action === "start" && !tried.current.has(need.id) && !s.models.some((m) => m.running && !m.running.ready)) {
          tried.current.add(need.id);
          startLocalModel(need.id).catch(() => undefined);
        }
      }),
    [],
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
 * A Hugging Face search for GGUF models as the user types (Settings → Models and the model picker): searched once typing
 * pauses, every request ending in a state (found, failed or timed out, lib/models/local-search-machine.ts), and a
 * result's sizes opened and closed with `toggleSizes`. An empty query is idle.
 */
export function useModelSearch(query: string): { search: SearchState; toggleSizes: (repo: string) => void } {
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
      desktopCall<SearchResult[]>("local-models:search", { query: q })
        .then(
          (results) => dispatch({ type: "found", attempt: id, results }),
          (e) => dispatch({ type: "searchFailed", attempt: id, error: message(e) }),
        )
        .finally(() => clearTimeout(late));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, timeout]);

  const toggleSizes = useCallback(
    (repo: string) => {
      if (openRepo(search) === repo) return dispatch({ type: "close" });
      const id = ++attempt.current;
      dispatch({ type: "open", repo, attempt: id });
      const late = setTimeout(() => dispatch({ type: "filesFailed", attempt: id, error: timeout }), TIMEOUT);
      desktopCall<RepoFiles>("local-models:files", { repo })
        .then(
          (files) => dispatch({ type: "files", attempt: id, files }),
          (e) => dispatch({ type: "filesFailed", attempt: id, error: message(e) }),
        )
        .finally(() => clearTimeout(late));
    },
    [search, timeout],
  );

  return { search, toggleSizes };
}
