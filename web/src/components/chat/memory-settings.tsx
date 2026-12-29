"use client";

import { useTranslations } from "next-intl";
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
  /** Signed in with account sync: where memories are kept can be chosen. */
  signedIn?: boolean;
}

const select = "rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted";
const iconBtn = "rounded-md p-1.5 text-muted hover:bg-hover hover:text-foreground";

/** Settings -> Memory: the switches, and every memory to search, add, edit, pin, scope or forget. */
export function MemorySettings(props: MemorySettingsProps) {
  const t = useTranslations("settings.memory");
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
        title={t("rememberThingsAboutMe")}
        hint={t("theAssistantSavesLasting")}
      >
        <Switch checked={settings.memory} onChange={(v) => set("memory", v)} label={t("rememberThingsAboutMe")} />
      </Row>
      {props.signedIn && (
        <Row title={t("keepMemories")} hint={settings.memorySync === "device" ? t("keepMemoriesDeviceHint") : t("keepMemoriesAccountHint")}>
          <select
            className={select}
            value={settings.memorySync ?? "account"}
            onChange={(e) => set("memorySync", e.target.value === "device" ? "device" : "account")}
            aria-label={t("keepMemories")}
          >
            <option value="account">{t("inMyAccount")}</option>
            <option value="device">{t("onlyOnEachDevice")}</option>
          </select>
        </Row>
      )}
      <Row
        title={t("referenceEarlierChats")}
        hint={t("whenYouMentionAn")}
      >
        <Switch checked={settings.chatRecall} onChange={(v) => set("chatRecall", v)} label={t("referenceEarlierChats")} />
      </Row>
      <Row
        title={t("whatTheAssistantRemembers")}
        hint={t("ofPinnedMemoriesAre", { length: memories.length, maxMemories: MAX_MEMORIES })}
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
            placeholder={t("addSomethingToRemember")}
            aria-label={t("newMemory")}
            className={input}
          />
          <div className="flex gap-2">
            <select value={draftCategory} onChange={(e) => setDraftCategory(e.target.value as MemoryCategory)} aria-label={t("category")} className={select}>
              {MEMORY_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {t("categoryName", { id: c.id })}
                </option>
              ))}
            </select>
            {projects.length > 0 && (
              <select value={draftScope} onChange={(e) => setDraftScope(e.target.value)} aria-label={t("usedIn")} className={select}>
                <option value="">{t("allChats")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" disabled={!draft.trim()} className={`${secondaryBtn} inline-flex items-center gap-1 disabled:opacity-40`}>
              <PlusIcon size={15} /> {t("add")}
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
                  placeholder={t("searchMemories")}
                  aria-label={t("searchMemories")}
                  className={`${input} pl-9`}
                />
              </label>
            )}
            {groups.length ? (
              groups.map((g) => (
                <section key={g.id} aria-label={t("categoryName", { id: g.id })} className="flex flex-col gap-1.5">
                  <h3 className="label text-xs text-muted">{t("categoryName", { id: g.id })}</h3>
                  <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
                    {g.items.map((m) => (
                      <MemoryRow key={m.id} memory={m} projects={projects} onUpdate={props.onUpdate} onDelete={props.onDelete} />
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <p className="text-sm text-muted">{t("noMemoryMatches", { query })}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadFile("neuralgtr-memories.json", JSON.stringify(memories, null, 2), "application/json")}
                className={secondaryBtn}
              >
                {t("exportMemories")}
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
                    {t("forgetAll", { length: memories.length })}
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)} className={secondaryBtn}>
                    {t("cancel")}
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmClear(true)} className={secondaryBtn}>
                  {t("forgetEverything")}
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted">{t("nothingRememberedYetTell")}</p>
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
  const t = useTranslations("settings.memory");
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
            // A memory is one line (line breaks are dropped when it's saved): Enter saves, Escape cancels.
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              } else if (e.key === "Escape") {
                // Only the edit closes, not Settings around it.
                e.preventDefault();
                e.stopPropagation();
                setEditing(null);
              }
            }}
            maxLength={300}
            rows={2}
            aria-label={t("editMemory")}
            className={`${input} resize-y`}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={m.category ?? "other"}
              onChange={(e) => onUpdate(m.id, { category: e.target.value as MemoryCategory })}
              aria-label={t("category")}
              className={select}
            >
              {MEMORY_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {t("categoryName", { id: c.id })}
                </option>
              ))}
            </select>
            {(projects.length > 0 || m.projectId) && (
              <select
                value={m.projectId ?? ""}
                onChange={(e) => onUpdate(m.id, { projectId: e.target.value || undefined })}
                aria-label={t("usedIn")}
                className={select}
              >
                <option value="">{t("allChats")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <span className="flex-1" />
            <button type="button" onClick={() => setEditing(null)} className={iconBtn} aria-label={t("cancel")} title={t("cancel")}>
              <CloseIcon size={15} />
            </button>
            <button type="submit" className={iconBtn} aria-label={t("save")} title={t("save")}>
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
            m.pinned ? t("meta.pinned") : "",
            m.source === "manual" ? t("meta.manual") : t("meta.fromChat"),
            m.projectId ? (project ? t("meta.onlyIn", { project: project.name }) : t("meta.deletedProject")) : "",
            m.uses ? t("meta.used", { count: m.uses }) : "",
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
          aria-label={m.pinned ? t("unpin", { text: m.text }) : t("pin", { text: m.text })}
          title={m.pinned ? t("unpin2") : t("pinAlwaysUsedNever")}
          className={`${iconBtn} ${m.pinned ? "text-foreground" : ""}`}
        >
          <PinIcon size={15} />
        </button>
        <button type="button" onClick={() => setEditing(m.text)} aria-label={t("edit", { text: m.text })} title={t("edit2")} className={iconBtn}>
          <EditIcon size={15} />
        </button>
        <button type="button" onClick={() => onDelete(m.id)} aria-label={t("forget", { text: m.text })} title={t("forget2")} className={iconBtn}>
          <TrashIcon size={15} />
        </button>
      </div>
    </li>
  );
}
