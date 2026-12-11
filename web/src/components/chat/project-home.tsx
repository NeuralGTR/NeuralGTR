"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";

import { Avatar } from "@/components/account/ui";
import {
  BookIcon,
  BulbIcon,
  ChatBubbleIcon,
  CloseIcon,
  CodeIcon,
  EditIcon,
  FileIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShareIcon,
  UploadIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { avatarBackground } from "@/lib/accounts/avatar";
import { useCodeState } from "@/lib/agent/sessions";
import { errorSummary, estimateTokens, formatBytes, readAttachments } from "@/lib/chat/attachments";
import { linkCode, projectChats, projectCodeSessions, projectMemories, unlinkCode } from "@/lib/chat/projects";
import { codeCall, useDesktopBridge, type CodeProject } from "@/lib/desktop/desktop-bridge";
import type { SessionComputer, SyncedCodeSession } from "@/lib/sync/code-sessions";
import type { Conversation, KnowledgeBase, Memory, Project } from "@/types/chat";

import { KnowledgeChoices } from "./knowledge-picker";

/** The tabs of a project's page; People only while the project is shared or can be. */
type Tab = "chats" | "files" | "instructions" | "memory" | "code";

const FILE_ACCEPT =
  ".zip,application/zip,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.jsonl,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.jsx,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.swift,.kt,text/*,application/pdf,application/json";

/** The top of a project's page, above the message box: its tile, name and description (edited in place), and its actions. */
export function ProjectHeader({
  project,
  onUpdate,
  onEdit,
  onShare,
}: {
  project: Project;
  onUpdate: (fn: (p: Project) => Project) => void;
  /** The project's settings (name, description, delete). */
  onEdit: () => void;
  /** Opens sharing; undefined where sharing projects isn't offered. */
  onShare?: () => void;
}) {
  const t = useTranslations("chat.projectHome");
  const shared = project.shared;
  // A member can't rename a project; everyone in it edits its instructions and files.
  const canRename = shared?.role !== "member";
  return (
    <div className="mx-auto w-full max-w-3xl animate-fade-up px-4 pt-8 pb-6 max-sm:pt-4 sm:px-6 sm:pt-16">
      <div className="flex items-start gap-4 max-sm:gap-3">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-[18px] text-2xl font-semibold text-white shadow-sm max-sm:size-12 max-sm:text-xl"
          style={{ background: avatarBackground(project.id, 56) }}
        >
          {project.name.trim().charAt(0).toUpperCase() || "·"}
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <InlineText
            value={project.name}
            disabled={!canRename}
            max={80}
            label={t("rename")}
            className="text-[28px] leading-tight font-semibold tracking-[-0.02em] max-sm:text-[24px]"
            onSave={(name) => name && onUpdate((p) => ({ ...p, name }))}
          />
          <InlineText
            value={project.description ?? ""}
            disabled={!canRename}
            max={200}
            label={t("editDescription")}
            placeholder={t("addDescription")}
            className="mt-0.5 text-[15px] text-muted"
            onSave={(description) =>
              onUpdate((p) => {
                const { description: _old, ...rest } = p;
                void _old;
                return description ? { ...rest, description } : rest;
              })
            }
          />
          {shared && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
              <UsersIcon size={13} />
              {shared.role === "member" ? t("sharedBy", { name: shared.ownerName }) : t("sharedWith", { members: shared.members })}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 pt-1">
          {onShare && (
            <button
              type="button"
              onClick={onShare}
              className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${
                shared ? "bg-accent-soft text-accent-ink" : "bg-accent text-accent-foreground hover:opacity-90"
              }`}
            >
              {shared ? <UsersIcon size={15} /> : <ShareIcon size={15} />}
              <span className="max-sm:hidden">{shared ? t("people") : t("share")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            title={t("projectSettings")}
            className="flex h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-medium text-muted transition-colors hover:bg-hover hover:text-foreground max-sm:w-9 max-sm:justify-center max-sm:px-0"
          >
            <SettingsIcon size={15} />
            <span className="max-sm:hidden">{t("settings")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Text that turns into a field when clicked: Enter or leaving it saves, Escape puts it back. A pencil shows on hover
 * so it reads as editable.
 */
function InlineText({
  value,
  onSave,
  label,
  placeholder,
  max,
  disabled,
  className,
}: {
  value: string;
  onSave: (v: string) => void;
  label: string;
  placeholder?: string;
  max: number;
  disabled?: boolean;
  className: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (disabled) return value ? <p className={`truncate ${className}`}>{value}</p> : null;
  if (draft !== null) {
    const done = (save: boolean) => {
      if (save && draft.trim() !== value) onSave(draft.trim().slice(0, max));
      setDraft(null);
    };
    return (
      <input
        autoFocus
        onFocus={(e) => e.target.select()}
        value={draft}
        maxLength={max}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") done(true);
          if (e.key === "Escape") done(false);
        }}
        className={`-mx-2 w-[calc(100%+1rem)] rounded-lg bg-surface px-2 outline-none ring-1 ring-border focus:ring-muted ${className}`}
      />
    );
  }
  return (
    <button type="button" onClick={() => setDraft(value)} title={label} className={`group/edit -mx-2 flex max-w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 text-left hover:bg-hover ${className}`}>
      <span className={`truncate ${value ? "" : "text-muted/70"}`}>{value || placeholder}</span>
      <EditIcon size={14} className="shrink-0 text-muted opacity-0 transition-opacity group-hover/edit:opacity-100" />
    </button>
  );
}

interface ProjectPanelsProps {
  project: Project;
  conversations: Conversation[];
  memories: Memory[];
  /** Memory is on (Settings → Memory); off, saved memories are kept but not used. */
  memoryOn: boolean;
  bases: KnowledgeBase[];
  codeSessions: SyncedCodeSession[];
  onUpdate: (fn: (p: Project) => Project) => void;
  onOpenChat: (id: string) => void;
  onAddMemory: (text: string) => void;
  onForgetMemory: (id: string) => void;
  /** Opens one of the project's Code sessions, or a new one in its linked folder (desktop app). */
  onOpenCode?: (codeProject: string, sessionId?: string) => void;
}

/**
 * Under the message box on a project's page (docs/product/web.md#projects): its chats, files and knowledge,
 * instructions, memory and Code, one tab at a time so a phone shows one list.
 */
export function ProjectPanels(props: ProjectPanelsProps) {
  const t = useTranslations("chat.projectHome");
  const { project } = props;
  const [tab, setTab] = useState<Tab>("chats");
  const chats = useMemo(() => projectChats(props.conversations, project.id), [props.conversations, project.id]);
  const memories = useMemo(() => projectMemories(props.memories, project.id), [props.memories, project.id]);
  const desktop = useDesktopBridge();
  const codeCount = projectCodeSessions(project, props.codeSessions).length;

  const tabs: { id: Tab; label: string; count?: number; icon: (p: { size?: number }) => ReactNode }[] = [
    { id: "chats", label: t("tabs.chats"), count: chats.length, icon: ChatBubbleIcon },
    { id: "files", label: t("tabs.files"), count: project.files.length + (project.knowledge?.length ?? 0), icon: FileIcon },
    { id: "instructions", label: t("tabs.instructions"), icon: EditIcon },
    { id: "memory", label: t("tabs.memory"), count: memories.length, icon: BulbIcon },
    ...(desktop || project.code?.length ? [{ id: "code" as const, label: t("tabs.code"), count: codeCount, icon: CodeIcon }] : []),
  ];

  const instructions = project.instructions.trim().replace(/\s+/g, " ");
  const cards: { tab: Tab; icon: (p: { size?: number }) => ReactNode; title: string; body: string; empty: boolean }[] = [
    { tab: "instructions", icon: EditIcon, title: t("tabs.instructions"), body: instructions || t("cards.noInstructions"), empty: !instructions },
    {
      tab: "files",
      icon: FileIcon,
      title: t("tabs.files"),
      body: project.files.length ? t("cards.files", { count: project.files.length, names: project.files.slice(0, 3).map((f) => f.name).join(", ") }) : t("cards.noFiles"),
      empty: !project.files.length,
    },
    { tab: "memory", icon: BulbIcon, title: t("tabs.memory"), body: memories.length ? t("cards.memory", { count: memories.length, first: memories[0].text }) : t("cards.noMemory"), empty: !memories.length },
  ];

  return (
    <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto px-4 pb-10 max-sm:order-1 max-sm:px-3 sm:px-6">
      {/* What every chat here starts with, at a glance; each card opens its tab. */}
      <div className="mt-5 grid grid-cols-3 gap-2.5 max-sm:mt-2 max-sm:flex max-sm:snap-x max-sm:overflow-x-auto max-sm:[scrollbar-width:none]">
        {cards.map((c) => (
          <button
            key={c.tab}
            type="button"
            onClick={() => setTab(c.tab)}
            className={`flex min-h-[92px] flex-col gap-1.5 rounded-2xl border p-3.5 text-left transition-colors max-sm:w-[70%] max-sm:shrink-0 max-sm:snap-start ${
              tab === c.tab ? "border-muted/60 bg-surface" : "border-border hover:bg-surface"
            }`}
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
              <c.icon size={14} />
              {c.title}
            </span>
            <span className={`line-clamp-2 text-[13px] leading-5 ${c.empty ? "text-muted/70" : ""}`}>{c.body}</span>
          </button>
        ))}
      </div>
      <div role="tablist" aria-label={t("sections")} className="sticky top-0 z-10 mt-6 mb-4 flex gap-5 overflow-x-auto border-b border-border bg-background [scrollbar-width:none]">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => setTab(x.id)}
            className={`-mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 text-sm transition-colors ${
              tab === x.id ? "border-foreground font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {x.label}
            {!!x.count && <span className="rounded-full bg-surface px-1.5 text-[11px] leading-4 text-muted">{x.count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "chats" && <ChatsTab chats={chats} onOpen={props.onOpenChat} />}
        {tab === "files" && <FilesTab project={project} bases={props.bases} onUpdate={props.onUpdate} />}
        {tab === "instructions" && <InstructionsTab key={project.id} project={project} onUpdate={props.onUpdate} />}
        {tab === "memory" && <MemoryTab memories={memories} memoryOn={props.memoryOn} onAdd={props.onAddMemory} onForget={props.onForgetMemory} />}
        {tab === "code" && <CodeTab project={project} sessions={props.codeSessions} onUpdate={props.onUpdate} onOpen={props.onOpenCode} />}
      </div>
    </div>
  );
}

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-surface text-muted">{icon}</span>
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="max-w-sm text-sm leading-6 text-muted">{children}</p>}
    </div>
  );
}

const lastText = (c: Conversation) => c.messages.findLast((m) => m.content.trim())?.content.replace(/\s+/g, " ").trim() ?? "";

function ChatsTab({ chats, onOpen }: { chats: Conversation[]; onOpen: (id: string) => void }) {
  const t = useTranslations("chat.projectHome");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const [query, setQuery] = useState("");
  if (!chats.length) return <Empty icon={<ChatBubbleIcon size={18} />} title={t("chats.emptyTitle")}>{t("chats.emptyBody")}</Empty>;
  const q = query.trim().toLowerCase();
  const shown = q ? chats.filter((c) => c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q))) : chats;
  return (
    <div className="flex flex-col gap-2">
      {chats.length > 6 && (
        <label className="flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm focus-within:border-muted">
          <SearchIcon size={15} className="text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("chats.search")} className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
      )}
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onOpen(c.id)} className="flex w-full flex-col gap-0.5 px-4 py-3 text-left transition-colors hover:bg-surface">
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{c.title}</span>
                {c.shared && <UsersIcon size={13} className="shrink-0 text-muted" />}
                <span className="shrink-0 text-xs text-muted">{format.relativeTime(c.updatedAt, now)}</span>
              </span>
              <span className="truncate text-sm text-muted">{lastText(c)}</span>
            </button>
          </li>
        ))}
      </ul>
      {q && !shown.length && <p className="px-1 text-sm text-muted">{t("chats.noMatch")}</p>}
    </div>
  );
}

function FilesTab({ project, bases, onUpdate }: { project: Project; bases: KnowledgeBase[]; onUpdate: (fn: (p: Project) => Project) => void }) {
  const t = useTranslations("chat.projectHome");
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const add = async (list: File[]) => {
    if (!list.length) return;
    setError(null);
    setReading((n) => n + 1);
    const errors = await readAttachments(list, {
      onStart: (count) => setReading((n) => n + count - 1),
      onRead: (a) => onUpdate((p) => ({ ...p, files: [...p.files, a] })),
      onDone: () => setReading((n) => n - 1),
    });
    setError(errorSummary(errors));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void add(Array.from(e.dataTransfer.files));
  };
  const tokens = estimateTokens(project.files.map((f) => f.text).join(""));
  return (
    <div className="flex flex-col gap-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex flex-col gap-3 rounded-2xl border border-dashed p-4 transition-colors ${over ? "border-accent bg-accent-soft/40" : "border-border"}`}
      >
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface text-muted">
            <UploadIcon size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t("files.title")}</p>
            <p className="text-xs leading-5 text-muted">
              {project.files.length ? t("files.summary", { count: project.files.length, tokens }) : t("files.hint")}
            </p>
          </div>
          <button type="button" onClick={() => input.current?.click()} className="shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-foreground">
            {t("files.add")}
          </button>
        </div>
        {(project.files.length > 0 || reading > 0) && (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-background">
            {project.files.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
                <FileIcon size={16} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
                <span className="shrink-0 text-xs text-muted">{formatBytes(f.size)}</span>
                <button
                  type="button"
                  onClick={() => onUpdate((p) => ({ ...p, files: p.files.filter((x) => x.id !== f.id) }))}
                  aria-label={t("files.remove", { name: f.name })}
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
                >
                  <CloseIcon size={14} />
                </button>
              </li>
            ))}
            {reading > 0 && <li className="px-3 py-2.5 text-sm text-muted">{t("files.reading")}</li>}
          </ul>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={FILE_ACCEPT}
          onChange={(e) => {
            void add(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
      {bases.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <BookIcon size={15} /> {t("files.knowledge")}
          </h3>
          <p className="text-xs leading-5 text-muted">{t("files.knowledgeHint")}</p>
          <KnowledgeChoices
            bases={bases}
            chosen={project.knowledge ?? []}
            onChange={(ids) =>
              onUpdate((p) => {
                const { knowledge: _old, ...rest } = p;
                void _old;
                return ids.length ? { ...rest, knowledge: ids } : rest;
              })
            }
          />
        </section>
      )}
    </div>
  );
}

function InstructionsTab({ project, onUpdate }: { project: Project; onUpdate: (fn: (p: Project) => Project) => void }) {
  const t = useTranslations("chat.projectHome");
  const [text, setText] = useState(project.instructions);
  // A change from another device (sync) or a project member shows unless you're editing.
  const [seen, setSeen] = useState(project.instructions);
  if (seen !== project.instructions) {
    setSeen(project.instructions);
    if (text === seen) setText(project.instructions);
  }
  const dirty = text !== project.instructions;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm leading-6 text-muted">{t("instructions.hint")}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        placeholder={t("instructions.placeholder")}
        className="w-full resize-y rounded-2xl border border-border bg-background px-4 py-3 text-sm leading-6 outline-none transition-colors focus:border-muted"
      />
      <div className="flex items-center justify-end gap-2">
        {dirty && (
          <button type="button" onClick={() => setText(project.instructions)} className="rounded-full px-4 py-2 text-sm font-medium hover:bg-hover">
            {t("instructions.discard")}
          </button>
        )}
        <button
          type="button"
          disabled={!dirty}
          onClick={() => onUpdate((p) => ({ ...p, instructions: text }))}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40"
        >
          {dirty ? t("instructions.save") : t("instructions.saved")}
        </button>
      </div>
    </div>
  );
}

function MemoryTab({ memories, memoryOn, onAdd, onForget }: { memories: Memory[]; memoryOn: boolean; onAdd: (text: string) => void; onForget: (id: string) => void }) {
  const t = useTranslations("chat.projectHome");
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm leading-6 text-muted">{memoryOn ? t("memory.hint") : t("memory.off")}</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onAdd(text);
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={300}
          placeholder={t("memory.placeholder")}
          className="min-w-0 flex-1 rounded-full border border-border bg-background px-4 py-2 text-sm outline-none focus:border-muted"
        />
        <button type="submit" disabled={!text.trim()} className="flex shrink-0 items-center gap-1 rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40">
          <PlusIcon size={15} />
          {t("memory.add")}
        </button>
      </form>
      {memories.length ? (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {memories.map((m) => (
            <li key={m.id} className="group flex items-start gap-3 px-4 py-3">
              <BulbIcon size={15} className="mt-0.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 text-sm leading-6">{m.text}</span>
              <button
                type="button"
                onClick={() => onForget(m.id)}
                aria-label={t("memory.forget")}
                title={t("memory.forget")}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-foreground focus:opacity-100 max-md:opacity-100"
              >
                <CloseIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={<BulbIcon size={18} />} title={t("memory.emptyTitle")} />
      )}
    </div>
  );
}

function CodeTab({
  project,
  sessions,
  onUpdate,
  onOpen,
}: {
  project: Project;
  sessions: SyncedCodeSession[];
  onUpdate: (fn: (p: Project) => Project) => void;
  onOpen?: (codeProject: string, sessionId?: string) => void;
}) {
  const t = useTranslations("chat.projectHome");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const desktop = useDesktopBridge();
  const code = useCodeState();
  // This computer and its Code projects (desktop app only): what can be linked here.
  const [here, setHere] = useState<{ computer: SessionComputer | null; projects: CodeProject[] } | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void Promise.all([codeCall<{ computer?: SessionComputer }>("code:info").catch(() => null), codeCall<CodeProject[]>("code:projects").catch(() => [])]).then(
      ([info, projects]) => live && setHere({ computer: info?.computer ?? null, projects: projects.filter((p) => !p.worktreeOf && !p.scratch) }),
    );
    return () => {
      live = false;
    };
  }, [desktop]);
  const link = here?.computer ? project.code?.find((l) => l.computer === here.computer!.id) : undefined;
  // This computer's sessions in the linked folder come from the host, live; other computers' from account sync.
  const local = link
    ? Object.values(code.sessions)
        .filter((s) => s.projectId === link.project && !s.lead && s.items.length > 0)
        .map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, where: link.computerName, local: true }))
    : [];
  const synced = projectCodeSessions(project, sessions)
    .filter((s) => !local.some((l) => l.id === s.id))
    .map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, where: s.computer.name, local: false }));
  const list = [...local, ...synced].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-6 text-muted">{t("code.hint")}</p>
      <ul className="flex flex-col gap-2">
        {(project.code ?? []).map((l) => (
          <li key={l.computer} className="flex items-center gap-3 rounded-2xl border border-border px-4 py-3">
            <FolderIcon size={16} className="shrink-0 text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{l.name}</span>
              <span className="block truncate text-xs text-muted">{t("code.on", { computer: l.computerName })}</span>
            </span>
            {l.computer === here?.computer?.id && onOpen && (
              <button type="button" onClick={() => onOpen(l.project)} className="shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-foreground">
                {t("code.newSession")}
              </button>
            )}
            <button type="button" onClick={() => onUpdate((p) => unlinkCode(p, l.computer))} className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted hover:bg-hover hover:text-foreground">
              {t("code.unlink")}
            </button>
          </li>
        ))}
      </ul>
      {desktop && here?.computer && !link && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("code.linkHere", { computer: here.computer.name })}
          <select
            value=""
            onChange={(e) => {
              const p = here.projects.find((x) => x.id === e.target.value);
              if (p) onUpdate((x) => linkCode(x, { computer: here.computer!.id, computerName: here.computer!.name, project: p.id, name: p.name }));
            }}
            className="h-10 rounded-xl border border-border bg-background px-3 text-sm font-normal outline-none focus:border-muted"
          >
            <option value="" disabled>
              {here.projects.length ? t("code.pick") : t("code.noProjects")}
            </option>
            {here.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {list.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t("code.sessions")}</h3>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {list.map((s) => {
              const row = (
                <>
                  <CodeIcon size={15} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate text-sm">{s.title}</span>
                  <span className="shrink-0 text-xs text-muted">{t("code.sessionMeta", { where: s.where, when: format.relativeTime(s.updatedAt, now) })}</span>
                </>
              );
              return (
                <li key={s.id}>
                  {s.local && link && onOpen ? (
                    <button type="button" onClick={() => onOpen(link.project, s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface">
                      {row}
                    </button>
                  ) : (
                    <div className="flex items-center gap-3 px-4 py-3">{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        project.code?.length ? <Empty icon={<CodeIcon size={18} />} title={t("code.emptyTitle")} /> : null
      )}
      {!desktop && !project.code?.length && <Empty icon={<CodeIcon size={18} />} title={t("code.desktopOnly")} />}
    </div>
  );
}

/** A row of member avatars, for a shared project's header and the share dialog. */
export function AvatarStack({ ids, max = 4 }: { ids: string[]; max?: number }) {
  return (
    <span className="flex -space-x-2">
      {ids.slice(0, max).map((id) => (
        <span key={id} className="rounded-full ring-2 ring-background">
          <Avatar id={id} size={24} />
        </span>
      ))}
    </span>
  );
}
