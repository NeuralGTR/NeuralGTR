"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { SearchIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import type { Conversation } from "@/types/chat";

interface SearchDialogProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  onSelect: (id: string) => void;
}

interface Hit {
  chat: Conversation;
  /** Text around the first match in a message, or null when only the title matched. */
  snippet: { before: string; match: string; after: string } | null;
}

const MAX_RESULTS = 50;

/** Case-insensitive search over chat titles and message text (all local, in this browser). */
export function searchChats(conversations: Conversation[], query: string): Hit[] {
  const q = query.trim().toLowerCase();
  const chats = conversations.filter((c) => c.messages.length > 0);
  if (!q) return chats.slice(0, MAX_RESULTS).map((chat) => ({ chat, snippet: null }));
  const hits: Hit[] = [];
  for (const chat of chats) {
    let snippet: Hit["snippet"] = null;
    for (const m of chat.messages) {
      const i = m.content.toLowerCase().indexOf(q);
      if (i < 0) continue;
      const start = Math.max(0, i - 40);
      snippet = {
        before: (start > 0 ? "…" : "") + m.content.slice(start, i).replace(/\s+/g, " "),
        match: m.content.slice(i, i + q.length),
        after: m.content.slice(i + q.length, i + q.length + 80).replace(/\s+/g, " "),
      };
      break;
    }
    if (snippet || chat.title.toLowerCase().includes(q)) hits.push({ chat, snippet });
    if (hits.length >= MAX_RESULTS) break;
  }
  return hits;
}

export function SearchDialog(props: SearchDialogProps) {
  const t = useTranslations("chat.searchDialog");
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t("searchChats")}
      hideTitle
      className="mt-[12vh] mb-auto w-[min(40rem,calc(100vw-2rem))]"
    >
      <SearchBody {...props} />
    </Modal>
  );
}

function SearchBody({ conversations, onSelect, onClose }: SearchDialogProps) {
  const t = useTranslations("chat.searchDialog");
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const hits = useMemo(() => searchChats(conversations, query), [conversations, query]);
  const index = Math.min(cursor, Math.max(0, hits.length - 1));
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector(`#search-hit-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const choose = (id: string) => {
    onSelect(id);
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // IME: Enter confirms the composition
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor(Math.min(index + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor(Math.max(index - 1, 0));
    } else if (e.key === "Enter" && hits[index]) {
      e.preventDefault();
      choose(hits[index].chat.id);
    }
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
        <SearchIcon size={18} className="shrink-0 text-muted" />
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          onKeyDown={onKeyDown}
          data-autofocus
          placeholder={t("searchChats2")}
          aria-label={t("searchChats")}
          role="combobox"
          aria-expanded
          aria-controls="search-results"
          aria-activedescendant={hits[index] ? `search-hit-${index}` : undefined}
          className="flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted"
        />
      </div>
      <ul ref={list} id="search-results" role="listbox" aria-label={t("results")} className="max-h-[55dvh] overflow-y-auto p-2">
        {hits.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{t("noChatsMatch", { trim: query.trim() })}</li>}
        {hits.map((h, i) => (
          <li key={h.chat.id} id={`search-hit-${i}`} role="option" aria-selected={i === index}>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => choose(h.chat.id)}
              onMouseMove={() => i !== index && setCursor(i)}
              className={`flex w-full flex-col gap-0.5 rounded-2xl px-3.5 py-2.5 text-left ${i === index ? "bg-surface" : ""}`}
            >
              <span className="truncate text-sm font-medium">{h.chat.title}</span>
              {h.snippet && (
                <span className="line-clamp-2 text-xs text-muted">
                  {h.snippet.before}
                  <mark className="rounded-sm bg-accent-soft text-accent-ink">{h.snippet.match}</mark>
                  {h.snippet.after}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
