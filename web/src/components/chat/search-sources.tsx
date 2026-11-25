"use client";

import { useState } from "react";

import { AlertIcon, ChevronDownIcon, GlobeIcon } from "@/components/ui/icons";
import { sourcesForReply } from "@/lib/search/citations";
import { repeatedItems, unverifiedFigures, unverifiedNames, type UnverifiedFigure } from "@/lib/search/verify";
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
          search.status === "failed" ? "text-danger" : ""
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
                  <span className="block truncate text-xs text-muted">{host(s.url)}{s.published ? ` · ${s.published}` : ""}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * A small "Sources" button under a finished search reply. It stays closed so the reply stays
 * short; one click lists every numbered source with its link, so each claim can be checked.
 * Cited sources come first; the rest follow, dimmed.
 */
/** `checks`: the warnings about figures not found in the cited sources and repeated items (Settings → Tools → Citation numbers). */
export function SourceList({ content, search, checks = false }: { content: string; search: SearchInfo; checks?: boolean }) {
  const [open, setOpen] = useState(false);
  const list = sourcesForReply(content, search.sources ?? []);
  if (!list.length) return null;
  const hosts = [...new Set(list.map((s) => host(s.url)))].slice(0, 3);
  const unverified = checks ? [...unverifiedFigures(content, search.sources ?? []), ...unverifiedNames(content, search.sources ?? [])] : [];
  const repeated = checks ? repeatedItems(content) : [];
  return (
    <div className="mt-1 text-sm">
      {unverified.length > 0 && <FigureCheck items={unverified} />}
      {repeated.length > 0 && <RepeatCheck items={repeated} />}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Show the pages this answer is based on"
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <GlobeIcon size={13} />
        <span>Sources</span>
        <span className="truncate @max-md:hidden">· {hosts.join(", ")}{list.length > hosts.length ? ` +${list.length - hosts.length}` : ""}</span>
        <ChevronDownIcon size={12} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <ol aria-label="Sources" className="mt-2 flex flex-col gap-1 border-l border-border pl-3">
          {list.map((s) => (
            <li key={s.n} className={`min-w-0 ${s.cited ? "" : "opacity-70"}`}>
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="group flex min-w-0 items-baseline gap-2">
                <span className="text-xs text-muted tabular-nums">[{s.n}]</span>
                <span className="min-w-0 truncate">
                  <span className="group-hover:underline">{s.title}</span>
                  <span className="text-xs text-muted">
                    {" "}
                    · {host(s.url)}
                    {s.published ? ` · ${s.published}` : ""}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** "3.92 and Sam Walton [3]; 18th [5]": figures and names grouped by the sources their sentence cites. */
function describe(items: UnverifiedFigure[]): string {
  const groups = new Map<string, string[]>();
  for (const { figure, cited } of items) {
    const key = cited.map((n) => `[${n}]`).join("");
    groups.set(key, [...(groups.get(key) ?? []), figure]);
  }
  return [...groups].map(([cites, figs]) => `${and(figs)} ${cites}`).join("; ");
}

/**
 * A warning under a search reply when some of its figures or names are not in the sources it
 * cites (lib/search/verify.ts): the model may have mixed up sources or made them up.
 */
function FigureCheck({ items }: { items: UnverifiedFigure[] }) {
  return (
    <p role="note" className="mb-1.5 flex items-start gap-1.5 text-xs text-danger">
      <AlertIcon size={13} className="mt-px shrink-0" />
      <span>
        Not found in the cited sources: {describe(items)}. Check these against the pages below.
      </span>
    </p>
  );
}

/** A note under a search reply whose list names the same item more than once. */
function RepeatCheck({ items }: { items: string[] }) {
  return (
    <p role="note" className="mb-1.5 flex items-start gap-1.5 text-xs text-muted">
      <AlertIcon size={13} className="mt-px shrink-0" />
      <span>Listed more than once: {and(items)}.</span>
    </p>
  );
}
