"use client";

import { useEffect, useState } from "react";

import { SEARCH_BACKEND_KINDS, SEARCH_BACKENDS, normalizeSearchBackend, type SearchBackendKind } from "@/lib/search/backends";
import { deviceSearchBackend, onDeviceSearchBackend, setDeviceSearchBackend } from "@/lib/search/device-search";

import { input, Row, secondaryBtn } from "./settings-controls";

/**
 * Settings → Tools → **Search with** (docs/product/search.md#search-backends): our SearXNG, or a search API with your
 * own key, kept in this browser and sent with each request (never stored on the server).
 */
export function SearchBackendSettings() {
  const [saved, setSaved] = useState(() => deviceSearchBackend());
  const [kind, setKind] = useState<SearchBackendKind | "searxng">(saved?.kind ?? "searxng");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onDeviceSearchBackend(() => setSaved(deviceSearchBackend())), []);

  const preset = kind === "searxng" ? null : SEARCH_BACKENDS[kind];
  const save = () => {
    if (kind === "searxng") {
      setDeviceSearchBackend(null);
      setError(null);
      return;
    }
    const b = normalizeSearchBackend({ kind, key });
    if (!b) return setError(`Paste your ${SEARCH_BACKENDS[kind].label} API key.`);
    setDeviceSearchBackend(b);
    setKey("");
    setError(null);
  };
  const changed = kind === "searxng" ? !!saved : saved?.kind !== kind || !!key.trim();

  return (
    <Row
      title="Search with"
      hint={
        saved ? (
          <>
            Searching with {SEARCH_BACKENDS[saved.kind].label} on your own key (kept in this browser, sent with each search,
            never stored by NeuralGTR). {SEARCH_BACKENDS[saved.kind].label} charges {SEARCH_BACKENDS[saved.kind].price}.
          </>
        ) : (
          "NeuralGTR's own search (SearXNG). Or use a search API with your own key; it's kept in this browser."
        )
      }
      stack
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as SearchBackendKind | "searxng");
            setError(null);
          }}
          aria-label="Search backend"
          className={`${input} sm:w-48`}
        >
          <option value="searxng">NeuralGTR search</option>
          {SEARCH_BACKEND_KINDS.map((k) => (
            <option key={k} value={k}>
              {SEARCH_BACKENDS[k].label}
            </option>
          ))}
        </select>
        {preset && (
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={saved?.kind === kind ? "Key saved · paste to replace" : `${preset.label} API key`}
            aria-label={`${preset.label} API key`}
            autoComplete="off"
            className={`${input} min-w-0 flex-1`}
          />
        )}
        <button type="button" onClick={save} disabled={!changed} className={`${secondaryBtn} disabled:opacity-40`}>
          Save
        </button>
      </div>
      {preset && (
        <p className="text-xs text-muted">
          {preset.price}.{" "}
          <a href={preset.keysUrl} target="_blank" rel="noreferrer" className="underline">
            Get a {preset.label} key
          </a>
        </p>
      )}
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </Row>
  );
}
