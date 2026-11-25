"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchModels, type ModelInfo } from "@/lib/chat/api-client";
import { desktopCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { useDesktopCommands } from "@/lib/desktop/desktop-app";
import { useLocalModels } from "@/hooks/use-local-models";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { chooseModel } from "@/lib/models/model-choice";
import type { AgentItem } from "@/lib/agent/loop";
import {
  answer,
  approvePlan,
  createSession,
  deleteSession,
  firstCheckpoint,
  loadSessions,
  rewind,
  send,
  setMode,
  stop,
  useCodeState,
  type CodeSession,
  type RunContext,
} from "@/lib/agent/sessions";
import { MODES, type Mode } from "@/lib/agent/tools";
import { Markdown } from "@/components/chat/markdown";
import { ModelPicker } from "@/components/chat/model-picker";
import {
  ArrowLeftIcon,
  ArrowUpIcon,
  CheckIcon,
  CodeIcon,
  FolderIcon,
  GlobeIcon,
  MoreIcon,
  PlusIcon,
  SidebarIcon,
  StopIcon,
  TrashIcon,
  UndoIcon,
} from "@/components/ui/icons";

import { ChangesPanel } from "./changes-panel";
import { ToolCard } from "./tool-card";

const MODEL_KEY = "neuralgtr.code.model";
const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

function readModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Where a task's messages go, always shown next to the model (docs/product/providers.md). */
function destination(m: ModelInfo | undefined): string {
  if (!m) return "";
  if (!m.provider) return "Sends your task and the code it reads to NeuralGTR's model servers.";
  if (/^(this mac|local)/i.test(m.provider.label)) return "Runs on this computer: nothing leaves it.";
  return `Sends your task and the code it reads to ${m.provider.label}.`;
}

/**
 * NeuralGTR Code inside the desktop app (docs/product/desktop.md#the-coding-agent): projects (folders the user
 * opened) and their sessions on the left, the session on the right. Sessions keep running in the background
 * while another one is open.
 */
export function CodeWorkspace() {
  const router = useRouter();
  const code = useCodeState();
  useLocalModels();
  const [info, setInfo] = useState<{ sandbox: boolean; platform: string }>({
    sandbox: false,
    platform: "darwin",
  });
  const [projects, setProjects] = useState<CodeProject[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModelState] = useState("");
  const [modelError, setModelError] = useState<string | null>(null);
  // Rendered only on the client (code-entry.tsx), so the width is known: phones start with the sidebar closed.
  const [sidebar, setSidebar] = useState(() => window.matchMedia("(min-width: 768px)").matches);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadSessions();
    desktopCall<{ sandbox: boolean; platform: string }>("code:info").then(setInfo, () => undefined);
    desktopCall<CodeProject[]>("code:projects").then(
      (list) => {
        setProjects(list);
        setProjectId((cur) => cur ?? list[0]?.id ?? null);
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  useEffect(() => {
    const load = () =>
      fetchModels().then(
        (list) => {
          setModels(list);
          setModelError(null);
          setModelState((cur) => chooseModel(list, cur || readModel(), !cur));
        },
        (e: Error) => setModelError(e.message),
      );
    void load();
    return onDeviceConnections(() => void load());
  }, []);

  const setModel = (id: string) => {
    setModelState(id);
    try {
      localStorage.setItem(MODEL_KEY, id);
    } catch {
      // not saved
    }
  };

  const project = projects.find((p) => p.id === projectId) ?? null;
  const sessions = useMemo(() => Object.values(code.sessions).sort((a, b) => b.updatedAt - a.updatedAt), [code.sessions]);
  // The open session: the one picked if it belongs to this project, else the project's latest.
  const picked = sessionId ? code.sessions[sessionId] : undefined;
  const session = (picked?.projectId === projectId ? picked : sessions.find((s) => s.projectId === projectId)) ?? null;

  const openFolder = async () => {
    setError(null);
    try {
      const p = await desktopCall<CodeProject | null>("code:add-project");
      if (!p) return;
      setProjects((list) => [p, ...list.filter((x) => x.id !== p.id)]);
      setProjectId(p.id);
      setSessionId(createSession(p.id).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Coding without a folder: the main process makes an empty one in ~/NeuralGTR Code and opens a session there.
  const startScratch = async () => {
    setError(null);
    try {
      const p = await desktopCall<CodeProject>("code:new-scratch");
      setProjects((list) => [p, ...list]);
      setProjectId(p.id);
      setSessionId(createSession(p.id).id);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeProject = async (p: CodeProject) => {
    const where = p.scratch ? `its files stay in ${p.root}` : "the folder itself isn't touched";
    if (!window.confirm(`Remove ${p.name} from NeuralGTR Code? Its sessions are deleted; ${where}.`)) return;
    for (const s of sessions) if (s.projectId === p.id) deleteSession(s.id);
    await desktopCall("code:remove-project", { project: p.id }).catch(() => undefined);
    setProjects((list) => list.filter((x) => x.id !== p.id));
    if (projectId === p.id) {
      setProjectId(projects.find((x) => x.id !== p.id)?.id ?? null);
      setSessionId(null);
    }
  };

  const setNetwork = async (p: CodeProject, network: boolean) => {
    const updated = await desktopCall<CodeProject>("code:set-network", {
      project: p.id,
      network,
    });
    setProjects((list) => list.map((x) => (x.id === p.id ? updated : x)));
  };

  useDesktopCommands(
    useMemo(
      () => ({
        "new-chat": () => router.push("/"),
        "toggle-sidebar": () => setSidebar((v) => !v),
      }),
      [router],
    ),
  );

  const selected = models.find((m) => m.id === model);
  const ctx: RunContext | null =
    project && model
      ? {
          project,
          model,
          contextTokens: selected?.context_length ?? 32_768,
          sandbox: info.sandbox,
          platform: info.platform,
        }
      : null;

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      {sidebar && (
        <aside className="flex w-72 shrink-0 flex-col border-r border-border bg-sidebar max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:shadow-[var(--shadow)]">
          <div data-titlebar="sidebar" className="flex h-16 shrink-0 items-center justify-end pr-3 pl-5">
            <button type="button" onClick={() => setSidebar(false)} aria-label="Close sidebar" className={iconBtn}>
              <SidebarIcon />
            </button>
          </div>
          <div className="flex flex-col px-3 pb-2">
            <Link href="/" className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
              <ArrowLeftIcon size={17} />
              Chats
            </Link>
            <button
              type="button"
              onClick={() => void openFolder()}
              className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-hover"
            >
              <FolderIcon size={17} />
              Open folder…
            </button>
            <button
              type="button"
              onClick={() => void startScratch()}
              className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-hover"
            >
              <PlusIcon size={17} />
              Start without a folder
            </button>
          </div>
          <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="Projects">
            {projects.map((p) => (
              <ProjectGroup
                key={p.id}
                project={p}
                active={p.id === projectId}
                sessions={sessions.filter((s) => s.projectId === p.id)}
                running={code.running}
                sessionId={sessionId}
                onSelect={(sid) => {
                  setProjectId(p.id);
                  setSessionId(sid);
                  if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
                }}
                onNew={() => {
                  setProjectId(p.id);
                  setSessionId(createSession(p.id).id);
                }}
                onDelete={(sid) => {
                  deleteSession(sid);
                  if (sid === sessionId) setSessionId(null);
                }}
                onReveal={() => void desktopCall("code:reveal", { project: p.id })}
                onNetwork={(on) => void setNetwork(p, on)}
                onRemove={() => void removeProject(p)}
              />
            ))}
          </nav>
        </aside>
      )}
      {sidebar && (
        <button type="button" aria-label="Close sidebar" className="fixed inset-0 z-20 bg-[var(--overlay)] md:hidden" onClick={() => setSidebar(false)} />
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        {project && session ? (
          <SessionView
            key={session.id}
            session={session}
            project={project}
            running={!!code.running[session.id]}
            pendingTool={code.running[session.id]?.pending?.toolId ?? null}
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            ctx={ctx}
            models={models}
            model={model}
            onModel={setModel}
            modelError={modelError}
            sandbox={info.sandbox}
          />
        ) : project ? (
          <NoSession
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            name={project.name}
            onNew={() => setSessionId(createSession(project.id).id)}
          />
        ) : (
          <Empty
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            onOpen={() => void openFolder()}
            onScratch={() => void startScratch()}
            error={error}
            hasProjects={projects.length > 0}
          />
        )}
      </main>
    </div>
  );
}

function ProjectGroup(props: {
  project: CodeProject;
  active: boolean;
  sessions: CodeSession[];
  running: Record<string, unknown>;
  sessionId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onReveal: () => void;
  onNetwork: (on: boolean) => void;
  onRemove: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const p = props.project;
  return (
    <section className="mt-3">
      <div className="group flex items-center gap-1 px-3 py-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted" title={p.root}>
          {p.name}
        </span>
        <button
          type="button"
          onClick={props.onNew}
          aria-label={`New session in ${p.name}`}
          title="New session"
          className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
        >
          <PlusIcon size={15} />
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu(!menu)}
            aria-label={`${p.name} options`}
            aria-expanded={menu}
            className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
          >
            <MoreIcon size={15} />
          </button>
          {menu && (
            <>
              <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-60 rounded-xl border border-border bg-background p-1 text-sm shadow-[var(--shadow-pop)]">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), props.onReveal())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 hover:bg-hover"
                >
                  <FolderIcon size={15} /> Show in Finder
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), props.onNetwork(!p.network))}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                >
                  <GlobeIcon size={15} />
                  <span className="flex-1">Network for commands</span>
                  {p.network && <CheckIcon size={15} />}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), props.onRemove())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-danger hover:bg-hover"
                >
                  <TrashIcon size={15} /> Remove project
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {props.sessions.map((s) => (
        <div key={s.id} className={`group flex items-center rounded-lg ${s.id === props.sessionId ? "bg-hover" : "hover:bg-hover"}`}>
          <button type="button" onClick={() => props.onSelect(s.id)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-3 text-left text-sm">
            {props.running[s.id] ? <span className="size-2 shrink-0 animate-pulse rounded-full bg-accent" aria-label="Running" /> : null}
            <span className="truncate">{s.title}</span>
          </button>
          <button
            type="button"
            onClick={() => window.confirm(`Delete “${s.title}”? Its changes to files stay.`) && props.onDelete(s.id)}
            aria-label={`Delete ${s.title}`}
            className="mr-1 hidden size-7 items-center justify-center rounded-full text-muted group-hover:flex hover:text-foreground"
          >
            <TrashIcon size={14} />
          </button>
        </div>
      ))}
    </section>
  );
}

function NoSession({ sidebarOpen, onOpenSidebar, name, onNew }: { sidebarOpen: boolean; onOpenSidebar: () => void; name: string; onNew: () => void }) {
  return (
    <>
      <header data-titlebar="main" data-sidebar-closed={sidebarOpen ? undefined : ""} className="flex h-16 shrink-0 items-center px-3">
        {!sidebarOpen && (
          <button type="button" onClick={onOpenSidebar} aria-label="Open sidebar" className={iconBtn}>
            <SidebarIcon />
          </button>
        )}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <button type="button" onClick={onNew} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
          New session
        </button>
      </div>
    </>
  );
}

function Empty({
  sidebarOpen,
  onOpenSidebar,
  onOpen,
  onScratch,
  error,
  hasProjects,
}: {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onOpen: () => void;
  onScratch: () => void;
  error: string | null;
  hasProjects: boolean;
}) {
  return (
    <>
      <header data-titlebar="main" data-sidebar-closed={sidebarOpen ? undefined : ""} className="flex h-16 shrink-0 items-center px-3">
        {!sidebarOpen && (
          <button type="button" onClick={onOpenSidebar} aria-label="Open sidebar" className={iconBtn}>
            <SidebarIcon />
          </button>
        )}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface">
          <CodeIcon size={24} />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{hasProjects ? "Pick a project" : "What do you want to build?"}</h1>
        <p className="max-w-md text-sm text-muted">
          Open a folder you already have, or start without one: NeuralGTR makes a new folder for it in NeuralGTR Code in your home folder. The agent reads
          and edits files only inside the project, and runs commands in a sandbox limited to it.
        </p>
        <div className="flex gap-2 max-sm:w-full max-sm:flex-col">
          <button type="button" onClick={onScratch} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
            Start without a folder
          </button>
          <button type="button" onClick={onOpen} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-hover">
            Open folder…
          </button>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </>
  );
}

function SessionView(props: {
  session: CodeSession;
  project: CodeProject;
  running: boolean;
  pendingTool: string | null;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  ctx: RunContext | null;
  models: ModelInfo[];
  model: string;
  onModel: (id: string) => void;
  modelError: string | null;
  sandbox: boolean;
}) {
  const { session, project } = props;
  const [draft, setDraft] = useState("");
  const [changes, setChanges] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [session.items]);
  useEffect(() => input.current?.focus(), []);

  const submit = useCallback(() => {
    const text = draft.trim();
    if (!text || props.running || !props.ctx) return;
    setDraft("");
    stick.current = true;
    void send(session.id, text, props.ctx);
  }, [draft, props.running, props.ctx, session.id]);

  const doRewind = async (checkpointId: string) => {
    if (!window.confirm("Rewind to before this message? Files go back to how they were then, and the conversation from here on is removed.")) return;
    try {
      const text = await rewind(session.id, checkpointId, project);
      setDraft(text);
      input.current?.focus();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  const first = firstCheckpoint(session);
  const items = session.items;
  const selected = props.models.find((m) => m.id === props.model);
  const lastPlan = [...items].reverse().find((it) => it.kind === "plan");

  return (
    <>
      <header
        data-titlebar="main"
        data-sidebar-closed={props.sidebarOpen ? undefined : ""}
        className="flex h-16 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4"
      >
        {!props.sidebarOpen && (
          <button type="button" onClick={props.onOpenSidebar} aria-label="Open sidebar" className={iconBtn}>
            <SidebarIcon />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{session.title}</p>
          <p className="truncate text-xs text-muted" title={project.root}>
            {project.name}
            {props.sandbox ? (project.network ? " · sandbox, network on" : " · sandbox, no network") : " · no sandbox: every command is asked"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setChanges(true)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-sm hover:bg-hover"
        >
          Changes
        </button>
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-6 sm:px-6">
          {!items.length && (
            <div className="py-16 text-center">
              <h1 className="text-2xl font-semibold tracking-tight">{project.scratch ? "What should we build?" : `What should we work on in ${project.name}?`}</h1>
              <p className="mt-2 text-sm text-muted">
                {project.scratch
                  ? `A script, a small app, a quick experiment. Files go in ${project.name}, a new folder in NeuralGTR Code.`
                  : "Fix a bug, add a feature, write tests, explain the code. It reads AGENTS.md first."}
              </p>
            </div>
          )}
          {items.map((it, i) => (
            <Item
              key={it.id}
              item={it}
              prev={items[i - 1]}
              running={props.running}
              pending={props.pendingTool === it.id}
              isLastPlan={it === lastPlan}
              onAnswer={(a) => answer(session.id, a)}
              onRewind={(cp) => void doRewind(cp)}
              onApprovePlan={() => props.ctx && void approvePlan(session.id, props.ctx)}
            />
          ))}
          {props.running && !props.pendingTool && items.at(-1)?.kind !== "assistant" && <p className="animate-pulse text-sm text-muted">Working…</p>}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
        {session.todos.length > 0 && (
          <ul className="mb-2 rounded-xl border border-border px-3 py-2 text-sm" aria-label="Task list">
            {session.todos.map((t, i) => (
              <li
                key={i}
                className={`flex items-center gap-2 py-0.5 ${t.status === "completed" ? "text-muted line-through" : t.status === "in_progress" ? "font-medium" : ""}`}
              >
                <span
                  className={`size-2 shrink-0 rounded-full ${t.status === "completed" ? "bg-muted" : t.status === "in_progress" ? "animate-pulse bg-accent" : "border border-muted"}`}
                />
                {t.content}
              </li>
            ))}
          </ul>
        )}
        <div className="rounded-3xl border border-border bg-background px-4 pt-3 pb-2 shadow-[var(--shadow-soft)]">
          <textarea
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            placeholder={session.mode === "plan" ? "Describe the task; it explores and proposes a plan first" : "Describe the task"}
            className="max-h-60 min-h-12 w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
          <div className="flex flex-wrap items-center gap-1">
            <select
              value={session.mode}
              onChange={(e) => setMode(session.id, e.target.value as Mode)}
              aria-label="Permissions"
              title={MODES.find((m) => m.id === session.mode)?.hint}
              className="h-9 rounded-full bg-transparent px-2 text-sm text-muted hover:bg-hover hover:text-foreground"
            >
              {MODES.filter((m) => props.sandbox || m.id !== "full-auto").map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <div className="ml-auto flex items-center gap-1">
              <ModelPicker models={props.models} value={props.model} online={!props.modelError} onChange={props.onModel} />
              {props.running ? (
                <button
                  type="button"
                  onClick={() => stop(session.id)}
                  aria-label="Stop"
                  className="flex size-9 items-center justify-center rounded-full bg-foreground text-background"
                >
                  <StopIcon size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!draft.trim() || !props.ctx}
                  aria-label="Send"
                  className="flex size-9 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-30"
                >
                  <ArrowUpIcon size={17} />
                </button>
              )}
            </div>
          </div>
        </div>
        <p className="mt-2 px-2 text-center text-xs text-muted">
          {props.modelError ? `Models unavailable: ${props.modelError}` : props.model ? destination(selected) : "Pick a model to start."}
        </p>
      </div>

      {changes && (
        <ChangesPanel
          project={project}
          since={first?.snapshot ?? null}
          onClose={() => setChanges(false)}
          onUndoAll={async () => {
            if (first) await rewind(session.id, first.id, project);
          }}
        />
      )}
    </>
  );
}

function Item(props: {
  item: AgentItem;
  prev?: AgentItem;
  running: boolean;
  pending: boolean;
  isLastPlan: boolean;
  onAnswer: (a: "once" | "always" | "deny") => void;
  onRewind: (checkpointId: string) => void;
  onApprovePlan: () => void;
}) {
  const it = props.item;
  switch (it.kind) {
    case "checkpoint":
      return null;
    case "user":
      return (
        <div className="group flex flex-col items-end gap-1">
          <div className="max-w-[85%] rounded-3xl bg-surface px-4 py-2.5 text-[15px] whitespace-pre-wrap">{it.text}</div>
          {props.prev?.kind === "checkpoint" && !props.running && (
            <button
              type="button"
              onClick={() => props.onRewind(props.prev!.id)}
              className="flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-hover hover:text-foreground max-md:opacity-100"
              title="Put files back to before this message and continue from here"
            >
              <UndoIcon size={13} /> Rewind
            </button>
          )}
        </div>
      );
    case "assistant":
      return (
        <div className="flex flex-col gap-2">
          {it.reasoning && (
            <details className="text-sm text-muted">
              <summary className="cursor-default">Thinking</summary>
              <p className="mt-1 whitespace-pre-wrap">{it.reasoning}</p>
            </details>
          )}
          {it.text && (
            <div className="text-[15px] leading-7">
              <Markdown text={it.text} streaming={it.streaming} />
            </div>
          )}
        </div>
      );
    case "tool":
      return <ToolCard item={it} onAnswer={props.pending ? props.onAnswer : undefined} />;
    case "plan":
      return (
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">Plan</p>
          <div className="text-[15px] leading-7">
            <Markdown text={it.plan} />
          </div>
          {it.status === "proposed" && props.isLastPlan && !props.running && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={props.onApprovePlan} className="min-h-10 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
                Approve and start
              </button>
              <span className="text-sm text-muted">or reply below to change it.</span>
            </div>
          )}
          {it.status === "approved" && <p className="mt-2 text-sm text-muted">Approved.</p>}
        </div>
      );
    case "error":
      return <p className="rounded-xl border border-danger/40 px-3 py-2 text-sm text-danger">{it.text}</p>;
  }
}
