"use client";

import { useState } from "react";

import { ChevronDownIcon, GlobeIcon } from "@/components/ui/icons";
import type { SearchInfo } from "@/types/chat";

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Web search status line above a reply, with the sources it used. */
export function SearchSources({ search }: { search: SearchInfo }) {
  const [open, setOpen] = useState(false);
  const sources = search.sources ?? [];
  const busy = search.status === "searching" || search.status === "reading";
  const what = search.research ? "Researching" : "Searching";
  const round = search.research && search.round ? ` (round ${search.round})` : "";
  const pages = `${sources.length} linked ${sources.length === 1 ? "page" : "pages"}`;
  const label = search.links
    ? search.status === "failed"
      ? `Couldn't read the links: ${search.error ?? "unknown error"}`
      : search.status === "reading"
        ? `Reading ${pages}…`
        : search.status === "stopped"
          ? "Reading the links stopped"
          : `Read ${pages}`
    : search.status === "failed"
      ? `Web search failed: ${search.error ?? "unknown error"}`
      : search.status === "stopped"
        ? `${what} stopped${sources.length ? ` · ${sources.length} sources found` : ""}`
      : search.status === "searching"
        ? search.queries?.length
          ? `${what}${round}: ${search.queries.join(" · ")}`
          : `${what} the web…`
        : search.status === "reading"
          ? `${what}${round}: reading ${sources.length} pages…`
          : sources.length
            ? `${search.research ? "Researched" : "Searched"} ${search.queries?.length ?? 1} ${search.queries?.length === 1 ? "query" : "queries"} · ${sources.length} sources`
            : "Searched the web: no results";

  return (
    <div className="mb-1 text-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={!sources.length || busy}
        aria-expanded={open}
        className={`flex max-w-full items-center gap-1.5 text-muted transition-colors enabled:hover:text-foreground ${
          search.status === "failed" ? "text-red-600" : ""
        }`}
      >
        <GlobeIcon size={15} className={busy ? "animate-pulse" : ""} />
        <span className="truncate">{label}</span>
        {!!sources.length && !busy && <ChevronDownIcon size={14} className={open ? "rotate-180" : ""} />}
      </button>
      {open && (
        <ol className="mt-2 flex flex-col gap-1.5 border-l border-border pl-3">
          {search.queries && search.queries.length > 0 && (
            <li className="text-xs text-muted">Queries: {search.queries.join(" · ")}</li>
          )}
          {sources.map((s) => (
            <li key={s.n} className="min-w-0">
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="group flex min-w-0 items-baseline gap-2">
                <span className="text-xs text-muted tabular-nums">[{s.n}]</span>
                <span className="min-w-0">
                  <span className="block truncate group-hover:underline">{s.title}</span>
                  <span className="block truncate text-xs text-muted">{host(s.url)}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
