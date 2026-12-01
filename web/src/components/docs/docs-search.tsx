"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useReducer, useRef, useState } from "react";

import { SearchIcon } from "@/components/ui/icons";
import { docsHref } from "@/lib/docs/links";
import {
  loadingAttempt,
  searchDocs,
  searchIndexTransition,
  type SearchEntry,
} from "@/lib/docs/search";

/**
 * The docs search box (docs/product/docs-site.md#search). The index loads on first focus; results show under the box
 * and follow the arrow keys; `/` or Cmd/Ctrl+K anywhere on the page jumps to it.
 */
export function DocsSearch({
  base,
  sectionLabels,
}: {
  base: string;
  sectionLabels: Record<string, string>;
}) {
  const t = useTranslations("docs.search");
  const [state, dispatch] = useReducer(searchIndexTransition, {
    status: "idle",
  });
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  const attempt = loadingAttempt(state);
  useEffect(() => {
    if (attempt === null) return;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    fetch(`${base}/search.json`, { signal: ctl.signal })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<SearchEntry[]>)
          : Promise.reject(new Error(String(r.status))),
      )
      .then((index) => dispatch({ type: "loaded", attempt, index }))
      .catch(() => dispatch({ type: "failed", attempt }))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [attempt, base]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const cmdK = e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey);
      if (
        !cmdK &&
        (e.key !== "/" ||
          e.metaKey ||
          e.ctrlKey ||
          el?.closest("input, textarea, [contenteditable]"))
      )
        return;
      e.preventDefault();
      input.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const hits = state.status === "ready" ? searchDocs(state.index, query) : [];
  const href = (h: (typeof hits)[number]) =>
    `${docsHref(h.slug, base)}${h.heading ? `#${h.heading.id}` : ""}`;
  const showList = open && query.trim().length > 0;

  return (
    <div ref={box} className="relative w-full">
      <label className="flex h-9 items-center gap-2 rounded-lg border border-[var(--d-line)] bg-[var(--d-subtle)] px-3 text-sm text-[var(--d-muted)] transition-colors hover:border-[var(--d-line-strong)] focus-within:border-[var(--d-line-strong)] focus-within:bg-[var(--d-bg)]">
        <SearchIcon size={15} />
        <span className="sr-only">{t("label")}</span>
        <input
          ref={input}
          type="search"
          value={query}
          placeholder={t("placeholder")}
          aria-controls={listId}
          aria-expanded={showList}
          aria-autocomplete="list"
          role="combobox"
          className="min-w-0 flex-1 bg-transparent text-[var(--d-text)] outline-none placeholder:text-[var(--d-muted)] [&::-webkit-search-cancel-button]:hidden"
          onFocus={() => {
            dispatch({ type: "load" });
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (hits.length)
                setActive(
                  (a) =>
                    (a + (e.key === "ArrowDown" ? 1 : hits.length - 1)) %
                    hits.length,
                );
            } else if (e.key === "Enter" && hits[active]) {
              e.preventDefault();
              window.location.href = href(hits[active]);
            }
          }}
        />
        <kbd className="docs-kbd hidden lg:inline-flex" title={t("shortcut")}>
          /
        </kbd>
      </label>
      {showList && (
        <div className="absolute inset-x-0 top-full z-30 mt-2 max-h-[70dvh] overflow-y-auto rounded-xl border border-[var(--d-line)] bg-[var(--d-bg)] p-1.5 shadow-[var(--d-shadow)] max-sm:fixed max-sm:inset-x-3 max-sm:top-[calc(var(--d-header)-0.25rem)]">
          {state.status === "loading" || state.status === "idle" ? (
            <p className="p-3 text-sm text-[var(--d-muted)]">{t("loading")}</p>
          ) : state.status === "failed" ? (
            <div className="flex items-center justify-between gap-3 p-3 text-sm">
              <p className="text-[var(--d-muted)]">{t("failed")}</p>
              <button
                type="button"
                className="docs-quiet shrink-0 text-[var(--d-text)]!"
                onClick={() => dispatch({ type: "load" })}
              >
                {t("retry")}
              </button>
            </div>
          ) : hits.length === 0 ? (
            <p className="p-3 text-sm text-[var(--d-muted)]">
              {t("noResults", { query: query.trim() })}
            </p>
          ) : (
            <ul
              id={listId}
              role="listbox"
              aria-label={t("results", { count: hits.length })}
            >
              {hits.map((h, i) => (
                <li
                  key={`${h.slug}#${h.heading?.id ?? ""}`}
                  role="option"
                  aria-selected={i === active}
                >
                  <a
                    href={href(h)}
                    onMouseEnter={() => setActive(i)}
                    className={`block rounded-lg px-3 py-2.5 ${i === active ? "bg-[var(--d-hover)]" : ""}`}
                  >
                    <span className="block text-xs text-[var(--d-muted)]">
                      {sectionLabels[h.section] ?? h.section}
                    </span>
                    <span className="block text-sm font-medium text-[var(--d-text)]">
                      {h.title}
                      {h.heading && (
                        <span className="font-normal text-[var(--d-muted)]">
                          {" "}
                          › {h.heading.text}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-[var(--d-muted)]">
                      {h.snippet}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
