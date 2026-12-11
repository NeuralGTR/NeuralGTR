"use client";

import { takeOpenAfterConnect } from "@/lib/pairing/computers";
import { useFormatter, useTranslations } from "next-intl";
import { mediaKinds } from "@/lib/media/media";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";

import { fetchModels, type ModelInfo } from "@/lib/chat/api-client";
import { codeCall, isRemoteCode, onDesktopEvent, useRemoteCode, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { useLocalModels } from "@/hooks/use-local-models";
import { localModelOf } from "@/lib/models/local-models";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { chooseModel } from "@/lib/models/model-choice";
import { withCustomModels, type ModelOptions } from "@/lib/models/model-options";
import { imageDescriber } from "@/lib/chat/image-describe";
import type { AgentItem } from "@/lib/agent/loop";
import { codeSettings, onCodeSettings } from "@/lib/agent/code-settings";
import { limitState, type UsageLimits } from "@/lib/agent/limits";
import {
  answer,
  approvePlan,
  addSession,
  createSession,
  exportSkill,
  importSkill,
  skillInstructions,
  deleteSession,
  firstCheckpoint,
  loadAgentFiles,
  loadCustom,
  loadSessions,
  rewind,
  queuedMessages,
  runCommandFile,
  send,
  setMode,
  setSessionFlags,
  sendGoal,
  steer,
  stop,
  setSessionModel,
  setSessionAgent,
  useCodeState,
  type CodeSession,
  type CommandRun,
  type RewindRestore,
  type RunContext,
} from "@/lib/agent/sessions";
import { MODEL_VARIANTS, mainAgents, resolveAgents, type AgentFile } from "@/lib/agent/agents";
import { displayPath, filesByTurn } from "@/lib/agent/files";
import { sessionStats } from "@/lib/agent/stats";
import { sessionActivity } from "@/lib/agent/activity";
import { searchSessions, type SessionHit } from "@/lib/agent/session-search";
import { teamOrder } from "@/lib/agent/team";
import { importSession, SessionFileError } from "@/lib/agent/session-export";
import { errorSummary, readAttachments } from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";
import type { HandoffStart } from "@/hooks/use-code-handoff";
import type { WorkspaceContext } from "@/lib/chat/projects";
import type { SessionComputer } from "@/lib/sync/code-sessions";
import { AppLiveView } from "@/components/chat/app-live-view";
import { AttachmentChip } from "@/components/chat/attachment-chip";
import { ContextMeter, type ContextInfo } from "@/components/chat/context-meter";
import { agentReady, type Mode } from "@/lib/agent/tools";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { usePlugins } from "@/lib/desktop/plugins-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import { completeMention, mentionAt, mentionOptions, type MentionOption } from "@/lib/agent/mentions";
import { matchCommands, parseCommand, skillMessage, slashCommands, type CustomList, type SlashCommand } from "@/lib/agent/commands";
import { onSkillsOff, skillsOff } from "@/lib/agent/skill-settings";
import { emptyAssistant, lookupsState, lookupsSummary, sessionAsMessages, transcriptEntries } from "@/lib/agent/transcript";
import { codeCommentBlock } from "@/lib/agent/code-comment";
import { modelTitle } from "@/lib/models/model-strengths";
import { quoteBlock, withQuestion } from "@/lib/chat/side-question";
import { codeSideRequest, useSideQuestion } from "@/hooks/use-side-question";
import { LongText, Quoted } from "@/components/chat/long-text";
import { Markdown } from "@/components/chat/markdown";
import { WaitLine } from "@/components/chat/message-bubble";
import { SelectionToolbar } from "@/components/chat/selection-toolbar";
import { SideQuestionPanel } from "@/components/chat/side-question-panel";
import { ModelPicker } from "@/components/chat/model-picker";
import { useModeText } from "@/hooks/use-mode-text";
import {
  ArchiveIcon,
  ArrowUpIcon,
  BranchIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  CodeIcon,
  TerminalIcon,
  FolderIcon,
  GlobeIcon,
  MoreIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  SidebarIcon,
  StopIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/ui/icons";

import { CODE_NEW_EVENT, CODE_SEARCH_EVENT } from "./code-events";
import { AutomationsDialog } from "./automations-dialog";
import { TurnFiles, reveal } from "./files-panel";
import { Inspector, type InspectorTab } from "./inspector";
import { MentionMenu } from "./mention-menu";
import { SlashMenu } from "./slash-menu";
import { ToolCard } from "./tool-card";
import { GoalBar } from "./goal-bar";
import { RewindMenu } from "./rewind-menu";
import { WorktreeMenu } from "./worktree-menu";

const FoldersDialog = dynamic(() => import("./folders-dialog").then((m) => m.FoldersDialog));

const MODEL_KEY = "neuralgtr.code.model";
const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

function readModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) ?? "";
  } catch {
    return "";
  }
}



/** Where the workspace sits in the app's shell (components/chat/chat-app.tsx): the shared sidebar and its state. */
/** A Code session to show (`sessionId`), or a new session in `projectId`; `key` makes each ask count once. */
export interface CodeOpen {
  key: string;
  projectId: string;
  sessionId?: string;
}

export interface CodeShell {
  /** The sidebar's middle part, where the projects list is rendered (a portal). */
  navSlot: HTMLElement | null;
  sidebarOpen: boolean;
  openSidebar: () => void;
  /** Closes the sidebar on phones after picking something. */
  closeOnPhone: () => void;
  /** Send with Cmd/Ctrl+Enter (Settings → Responses → Send with). */
  modEnter?: boolean;
  /** The model picker's extras, shared with chats: connect a provider (Settings → Models), any model id typed into
   * the picker, and per-model options (Settings → Models). */
  onConnect?: (where?: "local" | "computers" | "providers") => void;
  customModels?: string[];
  onCustomModel?: (id: string) => void;
  modelOptions?: Record<string, ModelOptions>;
  /** The NeuralGTR project a Code project on this computer is linked to, as context for its turns (docs/product/web.md#projects). */
  workspace?: (computer: string | undefined, codeProject: string) => WorkspaceContext | undefined;
}

/**
 * NeuralGTR Code inside the desktop app (docs/product/desktop.md#the-coding-agent), shown in the same shell as
 * chats (same sidebar, width, account, Donate and Settings): projects (folders the user opened) and their
 * sessions in the sidebar, the session in the main column. Sessions keep running in the background while
 * another one is open, and while chats are open.
 */
export function CodeWorkspace({
  shell,
  handoff,
  onHandoffTaken,
  open,
}: {
  shell: CodeShell;
  handoff?: HandoffStart | null;
  onHandoffTaken?: (key: string) => void;
  /** A session to show, or a new one to start in a project, asked for outside Code (a project's page). */
  open?: CodeOpen | null;
}) {
  const t = useTranslations("code.codeWorkspace");
  const code = useCodeState();
  const [info, setInfo] = useState<{ sandbox: boolean; platform: string; computer?: SessionComputer }>({
    sandbox: false,
    platform: "darwin",
  });
  const [projects, setProjects] = useState<CodeProject[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  // The folders dialog: `null` opens a new project, a project adds folders to it (docs/product/desktop.md#projects-with-several-folders).
  const [foldersFor, setFoldersFor] = useState<{ project: CodeProject | null } | null>(null);
  // The editors installed on this computer, for "Open in …" (docs/product/desktop.md#opening-in-your-editor).
  const [editors, setEditors] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!isRemoteCode()) codeCall<{ id: string; name: string }[]>("code:editors").then(setEditors, () => undefined);
  }, []);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [listed, setModels] = useState<ModelInfo[]>([]);
  const [lastModel, setModelState] = useState("");
  const [modelError, setModelError] = useState<string | null>(null);
  // The chosen local model is loaded when the window opens; deleted, Code picks its default
  // (docs/product/desktop.md#local-models).
  useLocalModels(lastModel, () => setModelState(chooseModel(listed, "", false, "code")));
  const sidebar = shell.sidebarOpen;
  const setSidebar = (open: boolean) => (open ? shell.openSidebar() : shell.closeOnPhone());
  const [error, setError] = useState<string | null>(null);
  // Working in a paired computer's Code from a browser: the desktop-only controls are hidden (docs/product/remote.md).
  const remote = useRemoteCode();
  // A paired computer has its own models, so ids typed on this device aren't added there.
  const customModels = remote ? undefined : shell.customModels;
  const models = useMemo(() => withCustomModels(listed, customModels ?? []), [listed, customModels]);

  useEffect(() => {
    void loadSessions();
    codeCall<{ sandbox: boolean; platform: string; computer?: SessionComputer }>("code:info").then(setInfo, () => undefined);
    codeCall<CodeProject[]>("code:projects").then(
      (list) => {
        setProjects(list);
        setProjectId((cur) => cur ?? list.find((p) => !p.worktreeOf)?.id ?? null);
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  useEffect(() => {
    const load = () =>
      // A paired computer's turns run with its own models, so its picker lists those (docs/product/remote.md).
      (isRemoteCode() ? codeCall<ModelInfo[]>("code:models") : fetchModels()).then(
        (list) => {
          setModels(list);
          setModelError(null);
          setModelState((cur) => chooseModel(list, cur || readModel(), !cur, "code", isRemoteCode() ? undefined : (id) => localModelOf(id) !== null));
        },
        (e: Error) => setModelError(e.message),
      );
    void load();
    return onDeviceConnections(() => void load());
  }, []);

  const setModel = (id: string) => {
    setModelState(id);
    if (session) setSessionModel(session.id, id);
    try {
      localStorage.setItem(MODEL_KEY, id);
    } catch {
      // not saved
    }
  };

  const [query, setQuery] = useState<string | null>(null);
  /** The project whose Automations dialog is open. */
  const [automationsFor, setAutomationsFor] = useState<string | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const sessions = useMemo(() => Object.values(code.sessions).sort((a, b) => b.updatedAt - a.updatedAt), [code.sessions]);
  // The open session: the one picked if it belongs to this project, else the project's latest.
  const picked = sessionId ? code.sessions[sessionId] : undefined;
  const session = (picked?.projectId === projectId ? picked : sessions.find((s) => s.projectId === projectId)) ?? null;
  // A worktree session works in its own checkout (docs/product/desktop.md#worktrees); null once that was removed.
  const workProject = session?.workProjectId ? (projects.find((p) => p.id === session.workProjectId) ?? null) : project;
  // A session uses the model it last ran with (or was picked in), when that model is still offered; a new one the last pick.
  const model = session?.model && models.some((m) => m.id === session.model) ? session.model : lastModel;

  // Continued from the synced sessions (components/code/synced-code.tsx): open that session once it's in the view.
  const [wanted, setWanted] = useState<string | null>(() => (remote ? takeOpenAfterConnect() : null));
  const wantedSession = wanted ? code.sessions[wanted] : undefined;
  if (wantedSession) {
    // Set while rendering (React's way to follow a change): the session opens in this same render.
    setWanted(null);
    setProjectId(wantedSession.projectId);
    setSessionId(wantedSession.id);
  }

  // A lead's helper sessions get worktrees the agent host made: read the project list again when one isn't in it yet.
  const unknownWorktrees = sessions
    .flatMap((s) => (s.workProjectId && !projects.some((p) => p.id === s.workProjectId) ? [s.workProjectId] : []))
    .join(",");
  useEffect(() => {
    if (unknownWorktrees) codeCall<CodeProject[]>("code:projects").then(setProjects, () => undefined);
  }, [unknownWorktrees]);

  const opened = (p: CodeProject) => {
    setProjects((list) => [p, ...list.filter((x) => x.id !== p.id)]);
    setProjectId(p.id);
    setSessionId(createSession(p.id).id);
  };
  // In this app, the folders dialog; on a paired computer (docs/product/remote.md) its own native dialog asks there.
  const openFolder = async () => {
    setError(null);
    if (!isRemoteCode()) return setFoldersFor({ project: null });
    try {
      const p = await codeCall<CodeProject | null>("code:add-project");
      if (p) opened(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Coding without a folder: the main process makes an empty one in ~/NeuralGTR Code and opens a session there.
  const startScratch = async () => {
    setError(null);
    try {
      const p = await codeCall<CodeProject>("code:new-scratch");
      setProjects((list) => [p, ...list]);
      setProjectId(p.id);
      setSessionId(createSession(p.id).id);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeProject = async (p: CodeProject) => {
    if (!window.confirm(p.scratch ? t("confirmRemoveScratch", { name: p.name, root: p.root }) : t("confirmRemoveProject", { name: p.name }))) return;
    for (const s of sessions) if (s.projectId === p.id) deleteSession(s.id);
    await codeCall("code:remove-project", { project: p.id }).catch(() => undefined);
    setProjects((list) => list.filter((x) => x.id !== p.id));
    if (projectId === p.id) {
      setProjectId(projects.find((x) => x.id !== p.id)?.id ?? null);
      setSessionId(null);
    }
  };

  // A project's other folders (docs/product/desktop.md#projects-with-several-folders), kept with the project for every
  // session in it: added in the folders dialog, taken out from the project's menu.
  const removeFolder = async (p: CodeProject, folder: string) => {
    try {
      await codeCall<CodeProject>("code:remove-folder", { project: p.id, folder });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setProjects(await codeCall<CodeProject[]>("code:projects"));
  };

  // A session in its own git worktree, on a new branch from what the project has checked out (opt-in, per session).
  const newWorktreeSession = async (p: CodeProject) => {
    try {
      const wt = await codeCall<CodeProject>("code:worktree-create", { project: p.id });
      setProjects((list) => [...list, wt]);
      setProjectId(p.id);
      setSessionId(createSession(p.id, undefined, wt).id);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };
  const forgetWorktree = (id: string) => setProjects((list) => list.filter((x) => x.id !== id));

  // Deleting a worktree session removes its worktree folder too (the branch stays); one with uncommitted changes is asked about.
  const removeSession = async (s: CodeSession) => {
    const wt = s.workProjectId ? projects.find((p) => p.id === s.workProjectId) : undefined;
    if (!window.confirm(wt ? t("confirmDeleteWorktree", { title: s.title, branch: wt.branch ?? "" }) : t("confirmDeleteSession", { title: s.title }))) return;
    if (wt) {
      try {
        await codeCall("code:worktree-remove", { project: wt.id, force: false });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!/uncommitted/.test(msg)) return window.alert(msg);
        if (!window.confirm(t("confirmDiscard", { title: s.title }))) return;
        try {
          await codeCall("code:worktree-remove", { project: wt.id, force: true });
        } catch (e2) {
          return window.alert(e2 instanceof Error ? e2.message : String(e2));
        }
      }
      forgetWorktree(wt.id);
    }
    deleteSession(s.id);
    if (s.id === sessionId) setSessionId(null);
  };

  // Both settings apply to the project and its worktree sessions, so the whole list is read again.
  // On Windows the first time off sets it up, asked in the desktop app's own dialog (docs/product/desktop.md#the-sandbox-on-windows).
  const setNetwork = async (p: CodeProject, network: boolean) => {
    try {
      await codeCall<CodeProject>("code:set-network", { project: p.id, network });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setProjects(await codeCall<CodeProject[]>("code:projects"));
  };
  // Off by default; turning it off again is confirmed in the desktop app's own dialog (docs/product/desktop.md#turning-the-sandbox-on-or-off).
  const setSandbox = async (p: CodeProject, sandbox: boolean) => {
    try {
      await codeCall<CodeProject>("code:set-sandbox", { project: p.id, sandbox });
      setProjects(await codeCall<CodeProject[]>("code:projects"));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };
  /** Whether a project's commands run in the sandbox: where the platform has one, once turned on. */
  const sandboxOn = (p: CodeProject) => info.sandbox && p.sandbox === true;

  // A chat's task handed to Code (docs/product/web.md#continue-in-code): a new session in the chosen project, whose
  // first message goes out as soon as the session has a model (SessionView `start`). The project list is read again,
  // since the dialog may have opened a folder this window hasn't listed yet.
  const [start, setStart] = useState<{ sessionId: string; text: string; attachments: Attachment[] } | null>(null);
  const takenHandoff = useRef<string | null>(null);
  useEffect(() => {
    if (!handoff || takenHandoff.current === handoff.key) return;
    takenHandoff.current = handoff.key;
    codeCall<CodeProject[]>("code:projects").then(
      (list) => {
        onHandoffTaken?.(handoff.key);
        setProjects(list);
        const p = list.find((x) => x.id === handoff.projectId);
        if (!p) return window.alert(t("handoffProjectGone"));
        const s = createSession(p.id);
        setProjectId(p.id);
        setSessionId(s.id);
        setStart({ sessionId: s.id, text: handoff.text, attachments: handoff.attachments });
      },
      (e: Error) => {
        onHandoffTaken?.(handoff.key);
        window.alert(e.message);
      },
    );
  }, [handoff, onHandoffTaken, t]);


  // A project's page opens one of its Code sessions, or starts one in its linked folder (docs/product/web.md#projects).
  const takenOpen = useRef<string | null>(null);
  useEffect(() => {
    if (!open || takenOpen.current === open.key) return;
    takenOpen.current = open.key;
    setProjectId(open.projectId);
    setSessionId(open.sessionId ?? createSession(open.projectId).id);
  }, [open]);

  // ⌘O: a new session in the open project (or a new folderless one); ⌘K: find a session by name.
  const newRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    newRef.current = () => {
      // An open session that has nothing in it yet is already a new one: reuse it rather than pile up empty ones.
      if (session && session.projectId === project?.id && !session.items.length) return;
      if (project) setSessionId(createSession(project.id).id);
      else void startScratch();
    };
  });
  useEffect(() => {
    const onNew = () => newRef.current();
    const onSearch = () => {
      shell.openSidebar();
      setQuery((q) => (q === null ? "" : q));
      requestAnimationFrame(() => searchBox.current?.focus());
    };
    window.addEventListener(CODE_NEW_EVENT, onNew);
    window.addEventListener(CODE_SEARCH_EVENT, onSearch);
    return () => {
      window.removeEventListener(CODE_NEW_EVENT, onNew);
      window.removeEventListener(CODE_SEARCH_EVENT, onSearch);
    };
  }, [shell]);
  const q = query?.trim().toLowerCase() ?? "";
  // Titles, messages, replies and changed files (lib/agent/session-search.ts); archived sessions too while searching.
  const hits = useMemo(() => new Map(searchSessions(sessions, q, 500).map((h) => [h.session.id, h])), [sessions, q]);
  const matches = (s: CodeSession) => (q ? hits.has(s.id) : !s.archived);
  // Worktrees are listed under their project's sessions, not as projects of their own.
  const mainProjects = projects.filter((p) => !p.worktreeOf);
  const shownProjects = q ? mainProjects.filter((p) => p.name.toLowerCase().includes(q) || sessions.some((s) => s.projectId === p.id && matches(s))) : mainProjects;
  // The open session has been seen: its unread dot goes at once, also when a turn ends while it's open.
  const openUnread = sessions.find((s) => s.id === sessionId)?.unread;
  useEffect(() => {
    if (sessionId && openUnread) setSessionFlags(sessionId, { unread: false });
  }, [sessionId, openUnread]);

  const selected = models.find((m) => m.id === model);
  const ctx: RunContext | null =
    workProject && model
      ? {
          project: workProject,
          model,
          modelInfo: selected,
          describer: imageDescriber(models, model),
          contextTokens: selected?.context_length ?? 32_768,
          sandbox: sandboxOn(workProject),
          platform: info.platform,
          media: mediaKinds(models),
          workspace: shell.workspace?.(info.computer?.id, workProject.worktreeOf ?? workProject.id),
        }
      : null;

  const nav = (
    <>
      <div className="flex flex-col px-3 pb-2">
        {!remote && (
          <button
            type="button"
            onClick={() => void openFolder()}
            title={t("openFoldersHint")}
            className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-hover"
          >
            <FolderIcon size={17} />
            {t("openFolder")}
          </button>
        )}
        {!remote && (
          <button
            type="button"
            onClick={() => void startScratch()}
            className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-hover"
          >
            <PlusIcon size={17} />
            {t("startWithoutAFolder")}
          </button>
        )}
      </div>
      {query !== null && (
        <div className="px-3 pb-2">
          <input
            ref={searchBox}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setQuery(null);
              }
            }}
            onBlur={() => !query.trim() && setQuery(null)}
            placeholder={t("searchSessions")}
            aria-label={t("searchSessions")}
            className="w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-muted"
          />
        </div>
      )}
      <nav className="px-3 pb-3" aria-label={t("projects")}>
        {q && !shownProjects.length && <p className="px-3 py-2 text-sm text-muted">{t("noSessionsMatch")}</p>}
        {shownProjects.map((p) => (
          <ProjectGroup
            key={p.id}
            project={p}
            active={p.id === projectId}
            sessions={teamOrder(sessions.filter((s) => s.projectId === p.id && (matches(s) || (!!q && !s.archived && p.name.toLowerCase().includes(q)))))}
            archived={q ? [] : sessions.filter((s) => s.projectId === p.id && s.archived)}
            hits={hits}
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
            onDelete={(s) => void removeSession(s)}
            onImport={(s) => {
              addSession(s);
              setProjectId(p.id);
              setSessionId(s.id);
            }}
            onArchive={(s, archived) => {
              setSessionFlags(s.id, { archived });
              if (archived && s.id === sessionId) setSessionId(null);
            }}
            onNewWorktree={() => void newWorktreeSession(p)}
            onReveal={() => void codeCall("code:reveal", { project: p.id })}
            editors={editors}
            onOpenEditor={(editor) => void codeCall("code:open-editor", { project: p.id, editor }).catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)))}
            onAddFolder={() => setFoldersFor({ project: p })}
            onRemoveFolder={(folder) => void removeFolder(p, folder)}
            onNetwork={(on) => void setNetwork(p, on)}
            canSandbox={info.sandbox}
            onSandbox={(on) => void setSandbox(p, on)}
            onRemove={() => void removeProject(p)}
            onAutomations={() => setAutomationsFor(p.id)}
          />
        ))}
      </nav>
    </>
  );

  const automationsProject = projects.find((p) => p.id === automationsFor);
  const automationsCtx = automationsProject && ctx ? { ...ctx, project: automationsProject } : null;

  return (
    <>
      {shell.navSlot && createPortal(nav, shell.navSlot)}
      {foldersFor && (
        <FoldersDialog
          open
          project={foldersFor.project}
          onClose={() => setFoldersFor(null)}
          onSaved={(p) => {
            const adding = !!foldersFor.project;
            setFoldersFor(null);
            if (adding) void codeCall<CodeProject[]>("code:projects").then(setProjects, () => undefined);
            else opened(p);
          }}
        />
      )}
      <AutomationsDialog
        open={!!automationsFor}
        onClose={() => setAutomationsFor(null)}
        ctx={automationsCtx}
        onOpenSession={(sid) => {
          setAutomationsFor(null);
          if (automationsProject) setProjectId(automationsProject.id);
          setSessionId(sid);
        }}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {project && session ? (
          <SessionView
            modEnter={shell.modEnter}
            key={session.id}
            session={session}
            project={workProject ?? project}
            mainRoot={project.root}
            worktreeGone={!!session.workProjectId && !workProject}
            onWorktreeRemoved={() => session.workProjectId && forgetWorktree(session.workProjectId)}
            running={!!code.running[session.id]}
            pendingTool={code.running[session.id]?.pending?.toolId ?? null}
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            ctx={ctx}
            models={models}
            onConnect={remote ? undefined : shell.onConnect}
            onCustomModel={remote ? undefined : shell.onCustomModel}
            modelOptions={shell.modelOptions}
            model={model}
            onModel={setModel}
            modelError={modelError}
            sandbox={sandboxOn(workProject ?? project)}
            canSandbox={info.sandbox}
            onSandbox={(on) => void setSandbox(project, on)}
            onNetwork={(on) => void setNetwork(project, on)}
            onDeleted={() => setSessionId(null)}
            lead={session.lead ? code.sessions[session.lead] : undefined}
            helpers={sessions.filter((s) => s.lead === session.id).length}
            onOpenSession={setSessionId}
            onNew={() => setSessionId(createSession(project.id, session.mode === "plan" ? (session.workMode ?? "ask") : session.mode).id)}
            start={start?.sessionId === session.id ? start : undefined}
            onStarted={() => setStart(null)}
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
    </>
  );
}

function ProjectGroup(props: {
  project: CodeProject;
  active: boolean;
  sessions: CodeSession[];
  /** This project's archived sessions, listed under **Archived** (empty while searching: they show with the hits). */
  archived: CodeSession[];
  /** Search hits by session id, for the line under each title. */
  hits: Map<string, SessionHit>;
  running: Record<string, { pending: unknown } | undefined>;
  sessionId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (session: CodeSession) => void;
  onArchive: (session: CodeSession, archived: boolean) => void;
  /** A session read from an exported file (docs/product/desktop.md#exporting-and-importing-a-session). */
  onImport: (session: CodeSession) => void;
  onNewWorktree: () => void;
  onReveal: () => void;
  /** The editors installed here; the menu offers the first three. */
  editors: { id: string; name: string }[];
  onOpenEditor: (editor: string) => void;
  onAddFolder: () => void;
  onRemoveFolder: (folder: string) => void;
  onNetwork: (on: boolean) => void;
  /** The platform has a sandbox, so it can be turned on and off. */
  canSandbox: boolean;
  onSandbox: (on: boolean) => void;
  onRemove: () => void;
  onAutomations: () => void;
}) {
  const t = useTranslations("code.codeWorkspace");
  const [menu, setMenu] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const remote = useRemoteCode();
  const p = props.project;
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      props.onImport(importSession(await file.text(), p.id, Date.now()));
    } catch (e) {
      window.alert(e instanceof SessionFileError ? e.message : t("cantRead", { name: file.name }));
    }
  };
  // A lead's helper sessions sit indented under it (lib/agent/team.ts teamOrder).
  const row = (s: CodeSession, _k: number, list: readonly CodeSession[]) => (
    <div key={s.id} className={`group flex items-center rounded-lg ${s.id === props.sessionId ? "bg-hover" : "hover:bg-hover"} ${s.lead && list.some((x) => x.id === s.lead) ? "ml-4" : ""}`}>
      <SessionRow session={s} run={props.running[s.id]} hit={props.hits.get(s.id)} open={s.id === props.sessionId} onSelect={() => props.onSelect(s.id)} />
      <button
        type="button"
        onClick={() => props.onArchive(s, !s.archived)}
        aria-label={`${s.archived ? "Unarchive" : "Archive"} ${s.title}`}
        title={s.archived ? t("backToTheList") : t("archiveOutOfThe")}
        className="hidden size-7 items-center justify-center rounded-full text-muted group-hover:flex hover:text-foreground max-md:flex"
      >
        <ArchiveIcon size={14} />
      </button>
      <button
        type="button"
        onClick={() => props.onDelete(s)}
        aria-label={t("delete", { title: s.title })}
        className="mr-1 hidden size-7 items-center justify-center rounded-full text-muted group-hover:flex hover:text-foreground max-md:flex"
      >
        <TrashIcon size={14} />
      </button>
    </div>
  );
  return (
    <section className="mt-3">
      {/* New session and the project menu show on hover (always on phones, and while the menu is open). */}
      <div className="group flex items-center gap-1 px-3 py-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted" title={[p.root, ...(p.folders ?? [])].join("\n")}>
          {p.folders?.length ? t("projectWithFolders", { name: p.name, count: p.folders.length }) : p.name}
        </span>
        <button
          type="button"
          onClick={props.onNew}
          aria-label={t("newSessionIn", { name: p.name })}
          title={t("newSession")}
          className="flex size-8 items-center justify-center rounded-full text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-hover hover:text-foreground max-md:opacity-100"
        >
          <PlusIcon size={15} />
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu(!menu)}
            aria-label={t("options", { name: p.name })}
            aria-expanded={menu}
            className={`flex size-8 items-center justify-center rounded-full text-muted group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-hover hover:text-foreground max-md:opacity-100 ${menu ? "" : "opacity-0"}`}
          >
            <MoreIcon size={15} />
          </button>
          {menu && (
            <>
              <button type="button" aria-label={t("closeMenu")} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-60 rounded-xl border border-border bg-background p-1 text-sm shadow-[var(--shadow-pop)]">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), props.onNewWorktree())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  title={t("theSessionGetsIts")}
                >
                  <BranchIcon size={15} /> {t("newSessionInA")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => (setMenu(false), importInput.current?.click())}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  title={t("aSessionSomeoneExported")}
                >
                  <UploadIcon size={15} /> {t("importASession")}
                </button>
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onReveal())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 hover:bg-hover"
                  >
                    <FolderIcon size={15} /> {t("showInFinder")}
                  </button>
                )}
                {!remote &&
                  props.editors.slice(0, 3).map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      role="menuitem"
                      onClick={() => (setMenu(false), props.onOpenEditor(e.id))}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    >
                      <CodeIcon size={15} /> {t("openInEditor", { editor: e.name })}
                    </button>
                  ))}
                {!remote && !p.scratch && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onAddFolder())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    title={t("addFoldersHint")}
                  >
                    <PlusIcon size={15} /> {t("addFolders")}
                  </button>
                )}
                {!remote &&
                  p.folders?.map((folder) => (
                    <div key={folder} className="flex min-h-9 items-center gap-2 rounded-lg pr-1 pl-3 text-muted">
                      <FolderIcon size={15} />
                      <span className="min-w-0 flex-1 truncate text-xs" title={folder}>
                        {folder.split(/[\\/]/).pop()}
                      </span>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => (setMenu(false), props.onRemoveFolder(folder))}
                        aria-label={t("removeFolder", { folder })}
                        title={t("removeFolder", { folder })}
                        className="flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-hover hover:text-foreground"
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                  ))}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onNetwork(!p.network))}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  >
                    <GlobeIcon size={15} />
                    <span className="flex-1">{t("networkForCommands")}</span>
                    {p.network && <CheckIcon size={15} />}
                  </button>
                )}
                {props.canSandbox && !remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onSandbox(p.sandbox !== true))}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                    title={t("onCommandsRunIn")}
                  >
                    <ShieldIcon size={15} />
                    <span className="flex-1">{t("sandboxForCommands")}</span>
                    {p.sandbox === true && <CheckIcon size={15} />}
                  </button>
                )}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onAutomations())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left hover:bg-hover"
                  >
                    <ClockIcon size={15} /> {t("automations")}
                  </button>
                )}
                {!remote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => (setMenu(false), props.onRemove())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-danger hover:bg-hover"
                  >
                    <TrashIcon size={15} /> {t("removeProject")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <input
        ref={importInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          void importFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {props.sessions.map(row)}
      {props.archived.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            aria-expanded={showArchived}
            className="flex min-h-8 w-full items-center gap-1 px-3 text-xs text-muted hover:text-foreground"
          >
            <ChevronDownIcon size={12} className={showArchived ? "rotate-180" : ""} /> {t("archived", { length: props.archived.length })}
          </button>
          {showArchived && props.archived.map(row)}
        </>
      )}
    </section>
  );
}

/**
 * A session in the sidebar: its title and, while it runs or waits for you, what it is doing now
 * (lib/agent/activity.ts), so several sessions on one project can be followed at a glance.
 */
function SessionRow({
  session,
  run,
  hit,
  open,
  onSelect,
}: {
  session: CodeSession;
  run: { pending: unknown } | undefined;
  hit?: SessionHit;
  open: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("code.codeWorkspace");
  const waiting = !!run?.pending;
  const act = sessionActivity(session.items, session.todos, { running: !!run, waiting });
  const live = !!run || act.tone === "waiting";
  // Unread: a turn ended that you haven't opened yet.
  const dot = act.tone === "waiting" ? "bg-[#d97706]" : run ? "animate-pulse bg-accent" : session.unread && !open ? "bg-accent" : "";
  return (
    <button type="button" onClick={onSelect} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-3 py-1 text-left text-sm">
      {dot ? <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden /> : null}
      <span className="flex min-w-0 flex-col">
        <span className={`truncate ${session.unread && !open && !live ? "font-medium" : ""}`}>
          {session.title}
          {session.unread && !open && !live && <span className="sr-only"> {t("new")}</span>}
        </span>
        {hit?.snippet && !live && (
          <span className="truncate text-xs text-muted">
            {hit.field === "file" ? t("changedPrefix") : ""}
            {hit.snippet}
          </span>
        )}
        {live && (
          <span className={`truncate text-xs ${act.tone === "waiting" ? "text-[#d97706]" : "text-muted"}`} aria-live="polite">
            {act.text}
          </span>
        )}
      </span>
    </button>
  );
}

function NoSession({ sidebarOpen, onOpenSidebar, name, onNew }: { sidebarOpen: boolean; onOpenSidebar: () => void; name: string; onNew: () => void }) {
  const t = useTranslations("code.codeWorkspace");
  return (
    <>
      <header data-titlebar="main" data-sidebar-closed={sidebarOpen ? undefined : ""} className="flex h-16 shrink-0 items-center px-3">
        {!sidebarOpen && (
          <button type="button" onClick={onOpenSidebar} aria-label={t("openSidebar")} className={iconBtn}>
            <SidebarIcon />
          </button>
        )}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <button type="button" onClick={onNew} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
          {t("newSession")}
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
  const t = useTranslations("code.codeWorkspace");
  return (
    <>
      <header data-titlebar="main" data-sidebar-closed={sidebarOpen ? undefined : ""} className="flex h-16 shrink-0 items-center px-3">
        {!sidebarOpen && (
          <button type="button" onClick={onOpenSidebar} aria-label={t("openSidebar")} className={iconBtn}>
            <SidebarIcon />
          </button>
        )}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface">
          <CodeIcon size={24} />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{hasProjects ? t("pickAProject") : t("whatDoYouWant")}</h1>
        <p className="max-w-md text-sm text-muted">
          {t("openAFolderYou")}
        </p>
        <div className="flex gap-2 max-sm:w-full max-sm:flex-col">
          <button type="button" onClick={onScratch} title={t("startWithoutAFolderHint")} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
            {t("startWithoutAFolder")}
          </button>
          <button type="button" onClick={onOpen} title={t("openFoldersHint")} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-hover">
            {t("openFolder")}
          </button>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </>
  );
}

const wide = () => window.matchMedia("(min-width: 1024px)").matches;

function SessionView(props: {
  modEnter?: boolean;
  session: CodeSession;
  /** Where the session works: the project, or its own worktree of it. */
  project: CodeProject;
  /** The session's own project's folder (differs from `project.root` in a worktree session). */
  mainRoot: string;
  /** A worktree session whose worktree was removed: it can be read, not run. */
  worktreeGone: boolean;
  onWorktreeRemoved: () => void;
  running: boolean;
  pendingTool: string | null;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  ctx: RunContext | null;
  models: ModelInfo[];
  model: string;
  onModel: (id: string) => void;
  onConnect?: (where?: "local" | "computers" | "providers") => void;
  onCustomModel?: (id: string) => void;
  modelOptions?: Record<string, ModelOptions>;
  modelError: string | null;
  /** Commands run in the sandbox (the platform has one and it isn't turned off). */
  sandbox: boolean;
  canSandbox: boolean;
  onSandbox: (on: boolean) => void;
  onNetwork: (on: boolean) => void;
  onDeleted: () => void;
  /** A helper session's lead, and how many helpers this session leads (docs/product/desktop.md#helper-sessions). */
  lead?: CodeSession;
  helpers: number;
  onOpenSession: (id: string) => void;
  onNew: () => void;
  /** A chat's task handed to this new session: sent as its first message once the session has a model. */
  start?: { text: string; attachments: Attachment[] };
  onStarted?: () => void;
}) {
  const tr = useTranslations("code.codeWorkspace");
  const modeText = useModeText();
  const { policy } = useManagedPolicy();
  const { session, project } = props;
  // Composer buttons from turned-on plugins (docs/product/desktop.md#plugins): each fills in its prompt.
  const { plugins } = usePlugins(project.id);
  const pluginPrompts = (plugins ?? []).flatMap((p) => (p.slots ?? []).flatMap((sl) => (sl.slot === "composer" ? [{ key: `${p.id}/${sl.label}`, label: sl.label, prompt: sl.prompt, plugin: p.name }] : [])));
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // The Inspector: each session opens on Overview, docked on wide windows; a drawer on narrow ones, opened from the header.
  const [inspector, setInspector] = useState<InspectorTab | null>(() => (wide() ? "overview" : null));
  // When the agent opens a page, its browser shows in the Inspector, so you see what it checks
  // (docs/product/desktop.md#the-agent-browser). Wide windows only: on narrow ones it would cover the chat.
  useEffect(
    () =>
      onDesktopEvent("code:browser-state", (d) => {
        const s = d as { project?: string; opened?: boolean };
        if (s.opened && s.project === project.id && wide()) setInspector("browser");
      }),
    [project.id],
  );
  // ⌃` opens and closes the terminal (docs/product/desktop.md#terminal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "`") {
        e.preventDefault();
        setInspector((t) => (t === "terminal" ? null : "terminal"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [session.items]);
  useEffect(() => input.current?.focus(), []);
  // A handed-off task (props.start) goes out as soon as there is a model to run it.
  const { start: startMsg, onStarted } = props;
  const startCtx = startMsg && !session.items.length ? props.ctx : null;
  const started = useRef(false);
  useEffect(() => {
    if (!startCtx || !startMsg || started.current) return;
    started.current = true;
    void send(session.id, startMsg.text, startCtx, startMsg.attachments);
    onStarted?.();
  }, [startCtx, startMsg, onStarted, session.id]);

  const selected = props.models.find((m) => m.id === props.model);
  // Images also work with a model that can't see when one of our vision models can describe them.
  const vision = !!selected?.vision || !!imageDescriber(props.models, props.model);

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setAttachError(null);
    const errors = await readAttachments(files, {
      images: vision,
      onStart: (n) => setReading((r) => r + n),
      onDone: () => setReading((r) => r - 1),
      onRead: (a) => setAttachments((list) => [...list, a]),
    });
    if (errors.length) setAttachError(errorSummary(errors));
  };

  // Slash commands (lib/agent/commands.ts): the project's and user's own ones and skills, read again each time the menu opens.
  const [custom, setCustom] = useState<CustomList | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const offText = useSyncExternalStore(onSkillsOff, () => [...skillsOff()].sort().join("\n"), () => "");
  const commands = useMemo(() => slashCommands(custom, { off: new Set(offText ? offText.split("\n") : []) }), [custom, offText]);
  const matches = menuClosed ? [] : matchCommands(draft, commands);
  const slashOpen = draft.startsWith("/") && !draft.includes(" ");
  useEffect(() => {
    if (slashOpen) void loadCustom(project.id).then(setCustom);
  }, [slashOpen, project.id]);
  useEffect(() => void loadCustom(project.id).then(setCustom), [project.id]);
  // Custom agents a session can run as (docs/product/desktop.md#custom-agents), read with the project.
  const [agentFiles, setAgentFiles] = useState<AgentFile[]>([]);
  useEffect(() => void loadAgentFiles(project.id).then(setAgentFiles), [project.id]);
  const sessionAgents = useMemo(() => mainAgents(resolveAgents(agentFiles).agents), [agentFiles]);
  const pickCommand = (c: SlashCommand) => {
    setDraft(`/${c.name} `);
    setMenuIndex(0);
    input.current?.focus();
  };

  // `@` mentions (docs/product/desktop.md#mentions): the project's files and references, read again each time the menu opens.
  const [caret, setCaret] = useState(0);
  const [mentionable, setMentionable] = useState<{ project: string; files: string[]; references: { name: string; source: string }[] } | null>(null);
  const at = matches.length || menuClosed ? null : mentionAt(draft, caret);
  const mentionOpen = at !== null;
  useEffect(() => {
    if (!mentionOpen) return;
    let live = true;
    void Promise.all([
      codeCall<string[]>("code:files", { project: project.id }).catch(() => [] as string[]),
      // A paired device lists files only: a project's references may need the computer's approval first.
      isRemoteCode() ? null : codeCall<{ references?: { name: string; source: string }[] }>("code:references", { project: project.id }).catch(() => null),
    ]).then(([files, refs]) => {
      if (live) setMentionable({ project: project.id, files: Array.isArray(files) ? files : [], references: Array.isArray(refs?.references) ? refs.references : [] });
    });
    return () => {
      live = false;
    };
  }, [mentionOpen, project.id]);
  const listed = at && mentionable?.project === project.id ? mentionable : null;
  const mentions = at && listed ? mentionOptions(at.query, listed.files, listed.references) : [];
  // Once the list is in, an `@` with nothing to offer says why instead of doing nothing (an empty new project, say).
  const mentionEmpty = at && listed && !mentions.length ? { query: at.query, noFiles: !listed.files.length && !listed.references.length } : null;
  const pickMention = (o: MentionOption) => {
    if (!at) return;
    const done = completeMention(draft, caret, at.start, o.kind === "reference" ? o.name : o.path);
    setDraft(done.text);
    setCaret(done.cursor);
    setMenuIndex(0);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = done.cursor;
    });
  };

  // Commenting on code, asking about part of a reply, and side questions (docs/product/desktop.md#commenting-on-code).
  const toComposer = (text: string) => {
    setDraft((d) => (d.trim() ? `${d.trimEnd()}\n\n${text}` : text));
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = el.value.length;
    });
  };
  const sideHistory = useMemo(() => sessionAsMessages(session.items), [session.items]);
  const side = useSideQuestion(codeSideRequest(props.models.find((m) => m.id === props.model) ?? props.model, sideHistory), session.id);

  const submit = useCallback(async (typed?: string, queue = false) => {
    const text = withQuestion((typed ?? draft).trim());
    const action = parseCommand(text, custom, skillsOff());
    // A side question (/btw) can be asked while the agent works: it never touches the turn.
    if (action?.kind === "side") {
      setDraft("");
      return side.askNew(action.question);
    }
    // While the agent works, a plain message is added to its turn before the next step, or (`queue`) sent when the turn
    // ends (docs/product/desktop.md#steering).
    if (props.running) {
      if (!text) return;
      if (attachments.length || text.startsWith("/")) return setAttachError(tr("steerLater"));
      if (await steer(session.id, text, queue)) {
        setDraft("");
        setAttachError(null);
        stick.current = true;
      }
      return;
    }
    if ((!text && !attachments.length) || !props.ctx || reading) return;
    const ctx = props.ctx;
    const go = (message: string, command?: string, run?: CommandRun) => {
      setDraft("");
      setAttachments([]);
      setAttachError(null);
      stick.current = true;
      void send(session.id, message, ctx, attachments, command, run);
    };
    if (!action) return go(text);
    if (action.kind === "new") {
      setDraft("");
      return props.onNew();
    }
    if (action.kind === "mode") {
      setDraft("");
      return setMode(session.id, action.mode);
    }
    if (action.kind === "send") {
      if (action.mode) setMode(session.id, action.mode);
      return go(action.text, text);
    }
    if (action.kind === "goal") {
      if (!action.objective) return setAttachError(tr("goalMissing"));
      setDraft("");
      setAttachments([]);
      setAttachError(null);
      stick.current = true;
      return void sendGoal(session.id, action.objective, ctx, attachments);
    }
    if (action.kind === "skills" || action.kind === "import-skill") {
      setDraft("");
      setInspector("skills");
      if (action.kind === "import-skill") void importSkill(project.id, "project", "zip").then(() => loadCustom(project.id).then(setCustom), (e: Error) => setAttachError(e.message));
      return;
    }
    try {
      if (action.kind === "export-skill") {
        setDraft("");
        await exportSkill(project.id, action.name);
        return;
      }
      if (action.kind === "skill") return go(skillMessage(action.name, await skillInstructions(project.id, action.name, custom), action.args), text);
      const { prompt, ...run } = await runCommandFile(project.id, action.name, action.args);
      go(prompt, text, run);
    } catch (e) {
      setAttachError(e instanceof Error ? e.message : String(e));
    }
  }, [draft, attachments, reading, props, session.id, custom, project.id, side, setInspector, tr]);

  // What goes back is picked in the Rewind menu (docs/product/desktop.md#rewind), which is the confirmation.
  const doRewind = async (itemId: string, restore: RewindRestore) => {
    try {
      const text = await rewind(session.id, itemId, project, restore);
      if (text) setDraft(text);
      input.current?.focus();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };
  // The Inspector's checkpoints jump to their message in the transcript.
  const jumpTo = (checkpointId: string) => {
    const at = session.items.findIndex((it) => it.id === checkpointId);
    const msg = session.items[at + 1];
    if (msg) document.getElementById(`item-${msg.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const first = firstCheckpoint(session);
  const items = session.items;
  const lastPlan = [...items].reverse().find((it) => it.kind === "plan");
  // The open ask_user question: its choices stay clickable until something comes after it.
  const tail = items.at(-1);
  const openAsk = tail?.kind === "tool" && tail.name === "ask_user" ? tail : undefined;
  const changedByTurn = useMemo(() => filesByTurn(items), [items]);
  const lastTurnEnd = [...changedByTurn.keys()].at(-1);
  const entries = useMemo(() => transcriptEntries(items), [items]);
  // A turn's changed files, after the item that ends it (a folded run of lookups can be that item).
  const turnEnd = (id: string, last: boolean) =>
    changedByTurn.has(id) && !(props.running && last) && <TurnFiles key={`files-${id}`} project={project} files={changedByTurn.get(id) ?? []} folded={id !== lastTurnEnd} />;
  const stats = useMemo(() => sessionStats(items), [items]);
  const waiting = !!props.pendingTool;
  // Where a task's messages go, always shown next to the model (docs/product/providers.md).
  const where = !selected
    ? ""
    : !selected.provider
      ? tr("destination.ours")
      : /^(this mac|local)/i.test(selected.provider.label)
        ? tr("destination.local")
        : tr("destination.provider", { provider: selected.provider.label });
  const status = waiting ? tr("status.waiting") : props.running ? tr("status.working") : null;

  const meter: ContextInfo = {
    used: stats.tokens,
    exact: false,
    contextLength: props.ctx?.contextTokens ?? selected?.context_length,
    model: selected?.id ?? tr("noModel"),
    where: selected?.provider?.label ?? tr("ourServers"),
    messages: stats.turns,
    summarized: false,
    maxReply: 8192,
  };

  return (
    <div className="flex min-h-0 flex-1">
      <div
        className="relative flex min-w-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void addFiles([...e.dataTransfer.files]);
        }}
      >
        <header
          data-titlebar="main"
          data-sidebar-closed={props.sidebarOpen ? undefined : ""}
          className="flex h-16 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4"
        >
          {!props.sidebarOpen && (
            <button type="button" onClick={props.onOpenSidebar} aria-label={tr("openSidebar")} className={iconBtn}>
              <SidebarIcon />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <p className="truncate text-sm font-medium">{session.title}</p>
              {props.lead && (
                <button
                  type="button"
                  onClick={() => props.onOpenSession(props.lead!.id)}
                  className="max-w-40 shrink-0 truncate rounded-full bg-hover px-2 py-0.5 text-xs text-muted hover:text-foreground"
                  title={tr("aHelperSessionIts")}
                >
                  {tr("helperOf", { title: props.lead.title })}
                </button>
              )}
              {props.helpers > 0 && (
                <span className="shrink-0 rounded-full bg-hover px-2 py-0.5 text-xs text-muted" title={tr("thisSessionLeadsHelper")}>
                  {tr("lead", { helpers: props.helpers })}
                </span>
              )}
              {project.worktreeOf && <WorktreeMenu worktree={project} running={props.running} onRemoved={props.onWorktreeRemoved} />}
              {props.worktreeGone && (
                <span className="shrink-0 rounded-full bg-hover px-2 py-0.5 text-xs text-muted" title={tr("itsBranchIsKept", { value: session.branch ?? "" })}>
                  {tr("worktreeRemoved")}
                </span>
              )}
              {status && (
                <span
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${waiting ? "bg-[#d97706]/15 text-[#b45309] dark:text-[#fbbf24]" : "bg-accent-soft text-accent-ink"}`}
                >
                  <span className={`size-1.5 rounded-full ${waiting ? "bg-[#d97706]" : "animate-pulse bg-accent"}`} />
                  {status}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void reveal(project)}
              title={tr("showInFinder")}
              className="flex max-w-full items-center gap-1 truncate text-xs text-muted hover:text-foreground"
            >
              <FolderIcon size={12} className="shrink-0" />
              <span className="truncate font-mono">{displayPath(project.root)}</span>
              <span className="shrink-0 max-sm:hidden">
                {props.sandbox ? (project.network ? tr("sandboxNetworkOn") : tr("sandboxNoNetwork")) : tr("noSandbox")}
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setInspector(inspector ? null : "overview")}
            aria-label={inspector ? tr("closeInspector") : tr("openInspector")}
            aria-pressed={!!inspector}
            title={tr("inspector")}
            className={`${iconBtn} ${inspector ? "bg-hover text-foreground" : ""}`}
          >
            <SidebarIcon className="-scale-x-100" />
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
              <div className="py-12 text-center">
                <h1 className="text-2xl font-semibold tracking-tight">{project.scratch ? tr("whatShouldWeBuild") : tr("whatShouldWeWork", { name: project.name })}</h1>
                <p className="mt-2 text-sm text-muted">
                  {project.scratch
                    ? tr("aScriptASmall")
                    : tr("fixABugAdd")}
                </p>
                <button
                  type="button"
                  onClick={() => void reveal(project)}
                  title={tr("showInFinder")}
                  className="mt-3 inline-flex min-h-9 max-w-full items-center gap-2 rounded-full border border-border px-3 font-mono text-[13px] hover:bg-hover"
                >
                  <FolderIcon size={15} className="shrink-0 text-muted" />
                  <span className="truncate">{displayPath(project.root)}</span>
                </button>
                <div className="mx-auto mt-8 grid max-w-xl gap-2 text-left sm:grid-cols-3">
                  {[
                    [tr("summary.model"), selected?.id ?? tr("summary.pickModel")],
                    [tr("summary.permissions"), modeText[session.mode]?.label ?? ""],
                    [tr("summary.commands"), props.sandbox ? (project.network ? tr("summary.sandboxNetwork") : tr("summary.sandboxNoNetwork")) : tr("summary.noSandbox")],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-xl border border-border px-3 py-2">
                      <p className="text-xs text-muted">{k}</p>
                      <p className="truncate text-sm" title={v}>
                        {v}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="mt-4 text-xs text-muted">{tr("attachFilesOrImages")}</p>
              </div>
            )}
            {entries.map((e) => {
              if (e.kind === "lookups") {
                const end = e.tools.at(-1)?.id ?? e.id;
                return (
                  <Fragment key={e.id}>
                    <Lookups tools={e.tools} />
                    {turnEnd(end, end === items.at(-1)?.id)}
                  </Fragment>
                );
              }
              const { item: it, index: i } = e;
              return (
                <Fragment key={it.id}>
                <Item
                  item={it}
                  prev={items[i - 1]}
                  running={props.running}
                  pending={props.pendingTool === it.id}
                  provider={selected?.provider?.label}
                  isLastPlan={it === lastPlan}
                  onChoose={it === openAsk && !props.running && props.ctx ? (text) => props.ctx && void send(session.id, text, props.ctx, []) : undefined}
                  onAnswer={(a) => answer(session.id, a)}
                  onRewind={(id, restore) => void doRewind(id, restore)}
                  onApprovePlan={() => props.ctx && void approvePlan(session.id, props.ctx)}
                />
                {turnEnd(it.id, i === items.length - 1)}
                </Fragment>
              );
            })}
            {queuedMessages(session.id).map(
              (q) =>
                q.kind === "user" && (
                  <div key={q.id} className="flex flex-col items-end gap-1">
                    <div className="max-w-[85%] rounded-3xl border border-dashed border-border px-4 py-2.5 text-[15px] whitespace-pre-wrap text-muted">{q.text}</div>
                    <span className="text-xs text-muted">{q.queued ? tr("sentWhenThisTurn") : tr("addedBeforeTheNext")}</span>
                  </div>
                ),
            )}
            {/* The app the agent is using in the background, live while the turn runs (docs/product/desktop.md#the-live-view). */}
            <AppLiveView active={!!props.running} />
            {props.running && !props.pendingTool && items.at(-1)?.kind !== "assistant" && <p className="animate-pulse text-sm text-muted">{tr("working")}</p>}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
          {session.goal && <GoalBar goal={session.goal} />}
          <LimitLine items={items} />
          {session.todos.length > 0 && (
            <ul className="mb-2 rounded-xl border border-border px-3 py-2 text-sm" aria-label={tr("taskList")}>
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
          {/* A positioned form: the model menu opens against it, as in the chat composer (model-picker.tsx). */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className={`relative rounded-3xl border bg-background px-4 pt-3 pb-2 shadow-[var(--shadow-soft)] ${dragging ? "border-accent" : "border-border"}`}
          >
            <SlashMenu items={matches} active={Math.min(menuIndex, matches.length - 1)} onPick={pickCommand} onHover={setMenuIndex} />
            <MentionMenu items={mentions} active={Math.min(menuIndex, mentions.length - 1)} empty={mentionEmpty} onPick={pickMention} onHover={setMenuIndex} />
            {pluginPrompts.length > 0 && !draft && (
              // One row that scrolls sideways on a phone, so the buttons never wrap over the input.
              <div className="-mx-1 mb-1.5 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
                {pluginPrompts.map((b) => (
                  <button
                    key={b.key}
                    type="button"
                    title={tr("fromThePlugin", { plugin: b.plugin })}
                    onClick={() => {
                      setDraft(b.prompt);
                      input.current?.focus();
                    }}
                    className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-foreground max-md:py-2"
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
            {(attachments.length > 0 || reading > 0) && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((a) => (
                  <AttachmentChip key={a.id} attachment={a} onRemove={() => setAttachments((list) => list.filter((x) => x.id !== a.id))} />
                ))}
                {reading > 0 && <span className="self-center text-xs text-muted">{tr("reading", { reading })}</span>}
              </div>
            )}
            <textarea
              ref={input}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setCaret(e.target.selectionStart);
                setMenuIndex(0);
                setMenuClosed(false);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (files.length) {
                  e.preventDefault();
                  void addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (mentionEmpty && e.key === "Escape") {
                  e.preventDefault();
                  setMenuClosed(true);
                  return;
                }
                if (mentions.length) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setMenuIndex((i) => (i + (e.key === "ArrowDown" ? 1 : mentions.length - 1)) % mentions.length);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setMenuClosed(true);
                    return;
                  }
                  if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing)) {
                    e.preventDefault();
                    pickMention(mentions[Math.min(menuIndex, mentions.length - 1)]);
                    return;
                  }
                }
                if (matches.length) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setMenuIndex((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setMenuClosed(true);
                    return;
                  }
                  const picked = matches[Math.min(menuIndex, matches.length - 1)];
                  // Tab completes; Enter completes a command that takes text, and runs one that doesn't.
                  if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (picked.hint || draft !== `/${picked.name}`))) {
                    e.preventDefault();
                    if (e.key === "Enter" && !picked.hint) void submit(`/${picked.name}`);
                    else pickCommand(picked);
                    return;
                  }
                }
                // While a turn runs, Alt+Enter keeps the message for when it ends instead of adding it now.
                if (props.running && e.key === "Enter" && e.altKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit(undefined, true);
                } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (!props.modEnter || e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
              role="combobox"
              aria-expanded={matches.length > 0 || mentions.length > 0}
              aria-controls={mentions.length ? "mention-menu" : "slash-menu"}
              aria-autocomplete="list"
              aria-activedescendant={
                mentions.length ? `mention-${Math.min(menuIndex, mentions.length - 1)}` : matches.length ? `slash-${matches[Math.min(menuIndex, matches.length - 1)]?.name}` : undefined
              }
              rows={2}
              placeholder={
                props.running
                  ? tr("addToTheTask")
                  : session.mode === "plan"
                    ? tr("describeTheTaskIt")
                    : tr("describeTheTaskOr")
              }
              className="max-h-60 min-h-12 w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-muted"
            />
            <div className="flex flex-wrap items-center gap-1">
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void addFiles([...(e.target.files ?? [])]);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => picker.current?.click()}
                aria-label={tr("attachFiles")}
                title={vision ? tr("attachImagesTextCode") : tr("attachTextCodePdf")}
                className={iconBtn}
              >
                <PlusIcon size={18} />
              </button>
              <select
                value={allowedMode(policy, session.mode)}
                onChange={(e) => setMode(session.id, e.target.value as Mode)}
                aria-label={tr("permissions")}
                title={modeText[session.mode]?.hint}
                className="h-9 rounded-full bg-transparent px-2 text-sm text-muted hover:bg-hover hover:text-foreground"
              >
                {modesFor(policy).map((m) => (
                  <option key={m.id} value={m.id}>
                    {modeText[m.id].label}
                  </option>
                ))}
              </select>
              {(sessionAgents.length > 0 || session.agent) && (
                <select
                  value={session.agent ?? ""}
                  onChange={(e) => setSessionAgent(session.id, { agent: e.target.value })}
                  aria-label={tr("agent")}
                  title={sessionAgents.find((a) => a.name === session.agent)?.description ?? tr("theAgentThisSession")}
                  className="h-9 max-w-28 truncate rounded-full bg-transparent px-2 text-sm text-muted hover:bg-hover hover:text-foreground"
                >
                  <option value="">{tr("defaultAgent")}</option>
                  {session.agent && !sessionAgents.some((a) => a.name === session.agent) && <option value={session.agent}>{tr("missing", { agent: session.agent })}</option>}
                  {sessionAgents.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
              {/* Capped at the row's width so on a phone the model's name truncates instead of the row overflowing. */}
              <div className="ml-auto flex max-w-full min-w-0 items-center gap-1">
                <ContextMeter info={meter} draft={Math.round(draft.length / 4)} />
                <select
                  value={session.variant ?? ""}
                  onChange={(e) => setSessionAgent(session.id, { variant: e.target.value })}
                  aria-label={tr("modelVariant")}
                  title={session.variant ? tr("variant.hint", { id: session.variant }) : tr("theModelSOwn")}
                  className="h-9 rounded-full bg-transparent px-1.5 text-sm text-muted hover:bg-hover hover:text-foreground"
                >
                  <option value="">{tr("normal")}</option>
                  {Object.keys(MODEL_VARIANTS).map((id) => (
                    <option key={id} value={id}>
                      {tr("variant.label", { id })}
                    </option>
                  ))}
                </select>
                <ModelPicker
                  models={props.models}
                  value={props.model}
                  online={!props.modelError}
                  onChange={props.onModel}
                  options={props.modelOptions}
                  onConnect={props.onConnect}
                  onCustom={
                    props.onCustomModel &&
                    ((id) => {
                      props.onCustomModel!(id);
                      props.onModel(id);
                    })
                  }
                />
                {props.running ? (
                  <>
                    {draft.trim() && (
                      <>
                        <button
                          type="button"
                          onClick={() => void submit(undefined, true)}
                          aria-label={tr("sendWhenThisTurn")}
                          title={tr("sendWhenThisTurn2")}
                          className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground hover:bg-hover"
                        >
                          <ClockIcon size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void submit()}
                          aria-label={tr("addToTheTask2")}
                          title={tr("addToTheTask3")}
                          className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground hover:bg-hover"
                        >
                          <ArrowUpIcon size={17} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => stop(session.id)}
                      aria-label={tr("stop")}
                      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background"
                    >
                      <StopIcon size={14} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void submit()}
                    disabled={(!draft.trim() && !attachments.length) || !props.ctx || reading > 0}
                    aria-label={tr("send")}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-30"
                  >
                    <ArrowUpIcon size={17} />
                  </button>
                )}
              </div>
            </div>
          </form>
          <p className="mt-2 px-2 text-center text-xs text-muted">
            {attachError ? (
              <span className="text-danger">{attachError}</span>
            ) : props.modelError ? (
              tr("modelsUnavailable", { modelError: props.modelError })
            ) : selected && !agentReady(selected) ? (
              tr("thisModelIsnT")
            ) : props.model ? (
              where
            ) : (
              tr("pickAModelTo")
            )}
          </p>
        </div>
      </div>

      <SelectionToolbar onQuote={(text) => toComposer(quoteBlock(text))} onSide={side.open} onComment={(spot, code) => toComposer(codeCommentBlock(spot, code))} />
      <SideQuestionPanel
        state={side.state}
        subject="session"
        model={props.model ? modelTitle({ id: props.model }, props.modelOptions?.[props.model]?.alias) : "the session's model"}
        onAsk={side.ask}
        onStop={side.stop}
        onAgain={side.again}
        onClose={side.close}
        onAskInChat={(question) => {
          const quote = side.state.status === "closed" ? "" : side.state.quote;
          side.close();
          toComposer(`${quote ? quoteBlock(quote) : ""}${question}`);
        }}
      />
      {inspector && (
        <>
          <button type="button" aria-label={tr("closeInspector")} className="fixed inset-0 z-30 bg-[var(--overlay)] lg:hidden" onClick={() => setInspector(null)} />
          <div className="max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-full max-lg:max-w-md lg:flex">
            <Inspector
              tab={inspector}
              onTab={setInspector}
              onClose={() => setInspector(null)}
              session={session}
              project={project}
              mainRoot={props.mainRoot}
              running={props.running}
              waiting={waiting}
              sandbox={props.sandbox}
              canSandbox={props.canSandbox}
              onSandbox={props.onSandbox}
              model={selected}
              destination={where}
              contextTokens={meter.contextLength ?? 0}
              onNetwork={props.onNetwork}
              onRewind={(cp, restore) => void doRewind(cp, restore)}
              onJump={jumpTo}
              onUndoAll={async () => {
                if (first) await rewind(session.id, first.id, project).catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)));
              }}
              onDeleted={props.onDeleted}
            />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Where a long session's earlier work was folded into a checkpoint (lib/agent/compaction.ts): a line in the
 * transcript, with the checkpoint itself one click away.
 */
function CompactionNote({ item }: { item: Extract<AgentItem, { kind: "compaction" }> }) {
  const t = useTranslations("code.codeWorkspace");
  if (item.status === "running")
    return (
      <p className="flex items-center justify-center gap-2 text-xs text-muted" aria-live="polite">
        <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />
        {t("summarizingEarlierWorkTo")}
      </p>
    );
  if (item.status === "failed")
    return <p className="text-center text-xs text-muted">{t("couldnTSummarizeEarlier", { error: item.error ?? "" })}</p>;
  return (
    <details className="rounded-xl border border-border px-3 py-2 text-xs text-muted">
      <summary className="cursor-default">
        {t("earlierWorkSummarizedTo", { steps: item.steps })}
      </summary>
      <div className="mt-2 text-sm text-foreground">
        <Markdown text={item.text} />
      </div>
    </details>
  );
}

/**
 * Lookups and commands (reads, searches, listings, commands; lib/agent/transcript.ts), one or a run of them, as one quiet
 * line: "Ran 4 commands, read 3 files", a lone call's own line, or what the running one does; it opens to their cards.
 */
function Lookups({ tools }: { tools: Extract<AgentItem, { kind: "tool" }>[] }) {
  const tr = useTranslations("code.codeWorkspace");
  const [open, setOpen] = useState(false);
  const { failed, running } = lookupsState(tools);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-h-9 max-w-full items-center gap-2 rounded-lg px-1 text-left text-sm text-muted hover:text-foreground"
      >
        {tools.some((t) => t.name === "run_command") ? <TerminalIcon size={14} className="shrink-0" /> : <SearchIcon size={14} className="shrink-0" />}
        <span className={`min-w-0 truncate ${running ? "shimmer-text" : ""}`}>{running ?? lookupsSummary(tools)}</span>
        {failed > 0 && <span className="shrink-0 text-danger">{tr("failed", { failed })}</span>}
        <ChevronDownIcon size={12} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-2 border-l border-border pl-3">
          {tools.map((t) => (
            <ToolCard key={t.id} item={t} />
          ))}
        </div>
      )}
    </div>
  );
}

function Item(props: {
  item: AgentItem;
  prev?: AgentItem;
  running: boolean;
  pending: boolean;
  /** The external provider of the session's model, for the wait line; unset for our own servers. */
  provider?: string;
  isLastPlan: boolean;
  onChoose?: (answer: string) => void;
  onAnswer: (a: "once" | "always" | "deny") => void;
  onRewind: (itemId: string, restore: RewindRestore) => void;
  onApprovePlan: () => void;
}) {
  const t = useTranslations("code.codeWorkspace");
  const format = useFormatter();
  const draftingLabel = (d: { name: string; path?: string }) => {
    const path = d.path || "none";
    if (d.name === "write_file") return t("drafting.write", { path });
    if (d.name === "edit_file") return t("drafting.edit", { path });
    if (d.name === "run_command") return t("drafting.command");
    if (d.name === "task") return t("drafting.task");
    return t("drafting.other", { name: d.name });
  };
  const it = props.item;
  switch (it.kind) {
    case "checkpoint":
      return null;
    case "compaction":
      return <CompactionNote item={it} />;
    case "user":
      // A note from another session (lib/agent/team.ts): folded, since a helper's report can be long.
      if (it.auto === "team")
        return (
          <details className="mx-auto w-full max-w-[85%] text-xs text-muted">
            <summary className="cursor-pointer text-center">{it.from ? t("noteFrom", { title: it.from.title }) : t("noteFromAnotherSession")}</summary>
            <p className="mt-1 rounded-2xl bg-surface px-3 py-2 whitespace-pre-wrap">{it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "")}</p>
          </details>
        );
      // Instructions that changed mid-session (lib/agent/instruction-updates.ts): folded, with what the agent was told.
      if (it.auto === "instructions")
        return (
          <details className="mx-auto w-full max-w-[85%] text-xs text-muted">
            <summary className="cursor-pointer text-center">{t("theInstructionsChangedSo")}</summary>
            <p className="mt-1 rounded-2xl bg-surface px-3 py-2 font-mono whitespace-pre-wrap">{it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "")}</p>
          </details>
        );
      if (it.auto)
        return (
          <p className="text-center text-xs text-muted">
            {it.auto === "step-limit"
              ? t("theStepLimitWas")
              : it.auto === "hook"
                ? t("aHookReportedA")
                : it.auto === "background"
                  ? it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "").replace(/\s*Read the output with read_background.*$/, "")
                  : it.auto === "files-restored"
                    ? t("filesWerePutBack")
                    : it.auto === "goal"
                      ? it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "").replace(/\nKeep going toward the goal:[\s\S]*$/, "")
                      : it.auto === "recovery"
                        ? t("theAppStoppedIn")
                        : it.auto === "continue"
                          ? t("theReplyWasCut")
                  : t("theModelShowedCode")}
          </p>
        );
      return (
        <div id={`item-${it.id}`} className="group flex scroll-mt-20 flex-col items-end gap-1">
          <div className="flex max-w-[85%] flex-col items-end gap-1">
            <LongText text={it.command ?? it.text} title={it.command ? it.text : undefined} className="rounded-3xl bg-surface px-4 py-2.5 text-[15px] break-words whitespace-pre-wrap">
              {it.command ? <span className="font-mono text-[14px]">{it.command}</span> : <Quoted text={it.text} />}
            </LongText>
          </div>
          {it.steer && <span className="text-xs text-muted">{t("sentWhileItWorked")}</span>}
          {it.from && <span className="text-xs text-muted">{t("fromTheLeadSession", { title: it.from.title })}</span>}
          {!props.running && (
            <RewindMenu quiet hasCheckpoint={props.prev?.kind === "checkpoint"} onRewind={(restore) => props.onRewind(it.id, restore)} />
          )}
        </div>
      );
    case "assistant": {
      // Every retry the step needed, kept in the transcript (docs/product/desktop.md#retries).
      const retried = !it.streaming && it.retries?.length ? (
        <details className="text-xs text-muted">
          <summary className="cursor-default">{it.retries.length === 1 ? t("retriedOnce") : t("retriedTimes", { length: it.retries.length })}</summary>
          <ul className="mt-1 list-disc pl-5">
            {it.retries.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </details>
      ) : null;
      // Only tool calls: the cards below say it all.
      if (emptyAssistant(it)) return retried;
      return (
        <div className="flex flex-col gap-2">
          {retried}
          {it.reasoning && (
            <details className="text-sm text-muted">
              <summary className="cursor-default">{t("thinking")}</summary>
              <p className="mt-1 whitespace-pre-wrap">{it.reasoning}</p>
            </details>
          )}
          {/* A reply that hasn't started says why after a few seconds (a GPU starting, a busy provider),
              so a long wait doesn't look like a frozen app. */}
          {it.streaming && !it.text && !it.reasoning && !it.drafting && <WaitLine provider={props.provider} quiet={false} retry={it.retry} />}
          {it.text && (
            // data-reply-text: where the selection toolbar offers "Ask about this" (selection-toolbar.tsx).
            <div className="text-[15px] leading-7" data-reply-text={it.streaming ? undefined : ""}>
              <Markdown text={it.text} streaming={it.streaming} />
            </div>
          )}
          {/* A tool call being written: a whole file in write_file can take a while, so say what is coming. */}
          {it.streaming && it.drafting && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <span className="size-2 shrink-0 animate-pulse rounded-full bg-accent" />
              {draftingLabel(it.drafting)}
              <span className="tabular-nums">{t("characters", { value: format.number(it.drafting.chars) })}</span>
            </p>
          )}
        </div>
      );
    }
    case "tool":
      return <ToolCard item={it} onAnswer={props.pending ? props.onAnswer : undefined} onChoose={props.onChoose} />;
    case "plan":
      return (
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">{t("plan")}</p>
          <div className="text-[15px] leading-7">
            <Markdown text={it.plan} />
          </div>
          {it.status === "proposed" && props.isLastPlan && !props.running && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={props.onApprovePlan} className="min-h-10 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
                {t("approveAndStart")}
              </button>
              <span className="text-sm text-muted">{t("orReplyBelowTo")}</span>
            </div>
          )}
          {it.status === "approved" && <p className="mt-2 text-sm text-muted">{t("approved")}</p>}
        </div>
      );
    case "error":
      return <p className="rounded-xl border border-danger/40 px-3 py-2 text-sm text-danger">{it.text}</p>;
  }
}

/** Says when a usage cap is close (docs/product/desktop.md#usage-limits), before the turn is stopped by it. */
function LimitLine({ items }: { items: readonly AgentItem[] }) {
  const t = useTranslations("code.codeWorkspace");
  const limits = useSyncExternalStore(onCodeSettings, () => JSON.stringify(codeSettings().limits), () => "{}");
  const parsed = JSON.parse(limits) as Partial<UsageLimits>;
  if (!parsed.turnTokens && !parsed.sessionTokens && !parsed.sessionCost) return null;
  const { near } = limitState(items, parsed as UsageLimits);
  if (!near) return null;
  return (
    <p role="status" className="mb-2 rounded-xl border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
      {t("atTheCapThe", { near })}
    </p>
  );
}
