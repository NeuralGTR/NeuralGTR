"use client";

import { useMemo, useState } from "react";

import { CheckIcon, CloseIcon, EditIcon, PinIcon, PlusIcon, SearchIcon, TrashIcon } from "@/components/ui/icons";
import { downloadFile } from "@/lib/chat/chat-export";
import { MAX_MEMORIES, MEMORY_CATEGORIES } from "@/lib/chat/memory";
import type { ChatSettings, Memory, MemoryCategory, Project } from "@/types/chat";

import { input, Row, secondaryBtn, Switch } from "./settings-controls";

export type MemoryPatch = Partial<Pick<Memory, "text" | "category" | "pinned" | "projectId">>;

interface MemorySettingsProps {
  settings: ChatSettings;
  set: <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => void;
  memories: Memory[];
  projects: Project[];
  onAdd: (text: string, category: MemoryCategory, projectId?: string) => void;
  onUpdate: (id: string, patch: MemoryPatch) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}

const select = "rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted";
const iconBtn = "rounded-md p-1.5 text-muted hover:bg-hover hover:text-foreground";

/** Settings -> Memory: the switches, and every memory to search, add, edit, pin, scope or forget. */
export function MemorySettings(props: MemorySettingsProps) {
  const { settings, set, memories, projects } = props;
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [draftCategory, setDraftCategory] = useState<MemoryCategory>("other");
  const [draftScope, setDraftScope] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = q ? memories.filter((m) => m.text.toLowerCase().includes(q)) : memories;
    return MEMORY_CATEGORIES.map((c) => ({
      ...c,
      items: shown
        .filter((m) => (m.category ?? "other") === c.id)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)),
    })).filter((g) => g.items.length);
  }, [memories, query]);

  const add = () => {
    if (!draft.trim()) return;
    props.onAdd(draft, draftCategory, draftScope || undefined);
    setDraft("");
  };

  return (
    <>
      <Row
        title="Remember things about me"
        hint="The assistant saves lasting facts you tell it (your name, work, preferences, projects), updates them when they change, and uses the ones that matter in each chat. Stored in this browser, and in your account (encrypted) when you are signed in; private and shared chats never use it."
      >
        <Switch checked={settings.memory} onChange={(v) => set("memory", v)} label="Remember things about me" />
      </Row>
      <Row
        title="Reference earlier chats"
        hint={`When you mention an earlier conversation ("like we discussed last time"), the assistant looks it up in your saved chats.`}
      >
        <Switch checked={settings.chatRecall} onChange={(v) => set("chatRecall", v)} label="Reference earlier chats" />
      </Row>
      <Row
        title="What the assistant remembers"
        hint={`${memories.length} of ${MAX_MEMORIES}. Pinned memories are always used and the model never changes them. When memory is full, the least used of the ones it saved go first.`}
        stack
      >
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={300}
            placeholder="Add something to remember…"
            aria-label="New memory"
            className={input}
          />
          <div className="flex gap-2">
            <select value={draftCategory} onChange={(e) => setDraftCategory(e.target.value as MemoryCategory)} aria-label="Category" className={select}>
              {MEMORY_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            {projects.length > 0 && (
              <select value={draftScope} onChange={(e) => setDraftScope(e.target.value)} aria-label="Used in" className={select}>
                <option value="">All chats</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" disabled={!draft.trim()} className={`${secondaryBtn} inline-flex items-center gap-1 disabled:opacity-40`}>
              <PlusIcon size={15} /> Add
            </button>
          </div>
        </form>

        {memories.length > 0 ? (
          <>
            {memories.length > 8 && (
              <label className="relative">
                <SearchIcon size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search memories"
                  aria-label="Search memories"
                  className={`${input} pl-9`}
                />
              </label>
            )}
            {groups.length ? (
              groups.map((g) => (
                <section key={g.id} aria-label={g.label} className="flex flex-col gap-1.5">
                  <h3 className="label text-xs text-muted">{g.label}</h3>
                  <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
                    {g.items.map((m) => (
                      <MemoryRow key={m.id} memory={m} projects={projects} onUpdate={props.onUpdate} onDelete={props.onDelete} />
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <p className="text-sm text-muted">No memory matches “{query}”.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadFile("neuralgtr-memories.json", JSON.stringify(memories, null, 2), "application/json")}
                className={secondaryBtn}
              >
                Export memories
              </button>
              {confirmClear ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      props.onClear();
                      setConfirmClear(false);
                    }}
                    className={`${secondaryBtn} border-danger text-danger`}
                  >
                    Forget all {memories.length}
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)} className={secondaryBtn}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmClear(true)} className={secondaryBtn}>
                  Forget everything
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted">Nothing remembered yet. Tell the assistant about yourself in a chat, or add something here.</p>
        )}
      </Row>
    </>
  );
}

function MemoryRow({
  memory: m,
  projects,
  onUpdate,
  onDelete,
}: {
  memory: Memory;
  projects: Project[];
  onUpdate: (id: string, patch: MemoryPatch) => void;
  onDelete: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const project = projects.find((p) => p.id === m.projectId);

  if (editing !== null)
    return (
      <li className="px-3 py-2.5">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onUpdate(m.id, { text: editing });
            setEditing(null);
          }}
        >
          <textarea
            value={editing}
            onChange={(e) => setEditing(e.target.value)}
            maxLength={300}
            rows={2}
            aria-label="Edit memory"
            className={`${input} resize-y`}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={m.category ?? "other"}
              onChange={(e) => onUpdate(m.id, { category: e.target.value as MemoryCategory })}
              aria-label="Category"
              className={select}
            >
              {MEMORY_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            {(projects.length > 0 || m.projectId) && (
              <select
                value={m.projectId ?? ""}
                onChange={(e) => onUpdate(m.id, { projectId: e.target.value || undefined })}
                aria-label="Used in"
                className={select}
              >
                <option value="">All chats</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <span className="flex-1" />
            <button type="button" onClick={() => setEditing(null)} className={iconBtn} aria-label="Cancel" title="Cancel">
              <CloseIcon size={15} />
            </button>
            <button type="submit" className={iconBtn} aria-label="Save" title="Save">
              <CheckIcon size={15} />
            </button>
          </div>
        </form>
      </li>
    );

  return (
    <li className="flex items-start gap-3 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="break-words">{m.text}</p>
        <p className="mt-0.5 text-xs text-muted">
          {[
            m.pinned ? "Pinned" : "",
            m.source === "manual" ? "Added by you" : "Saved from a chat",
            m.projectId ? `Only in ${project?.name ?? "a deleted project"}` : "",
            m.uses ? `Used ${m.uses}×` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={() => onUpdate(m.id, { pinned: !m.pinned })}
          aria-pressed={!!m.pinned}
          aria-label={m.pinned ? `Unpin: ${m.text}` : `Pin: ${m.text}`}
          title={m.pinned ? "Unpin" : "Pin (always used, never changed automatically)"}
          className={`${iconBtn} ${m.pinned ? "text-foreground" : ""}`}
        >
          <PinIcon size={15} />
        </button>
        <button type="button" onClick={() => setEditing(m.text)} aria-label={`Edit: ${m.text}`} title="Edit" className={iconBtn}>
          <EditIcon size={15} />
        </button>
        <button type="button" onClick={() => onDelete(m.id)} aria-label={`Forget: ${m.text}`} title="Forget" className={iconBtn}>
          <TrashIcon size={15} />
        </button>
      </div>
    </li>
  );
}
