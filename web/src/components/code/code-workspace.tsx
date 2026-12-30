"use client";

import { takeOpenAfterConnect } from "@/lib/pairing/computers";
import { useTranslations } from "next-intl";
import { sessionActivity } from "@/lib/agent/activity";
import { mediaKinds } from "@/lib/media/media";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { fetchModels, type ModelInfo } from "@/lib/chat/api-client";
import { codeCall, isRemoteCode, useRemoteCode, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { useDesktopCommands } from "@/lib/desktop/desktop-app";
import { closeWindow, useMyWindow, windowWith } from "@/lib/desktop/app-windows";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { useLocalModels } from "@/hooks/use-local-models";
import { useSessionTabs } from "@/hooks/use-session-tabs";
import { useShortcutKeys, useShortcuts } from "@/hooks/use-shortcuts";
import { useElsewhere } from "@/lib/elsewhere/link";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { afterDeleted, chooseModel } from "@/lib/models/model-choice";
import { withCustomModels, type ModelOptions } from "@/lib/models/model-options";
import { modelTitle } from "@/lib/models/model-strengths";
import { imageDescriber } from "@/lib/chat/image-describe";
import {
  addSession,
  createSession,
  deleteSession,
  loadSessions,
  setSessionFlags,
  setSessionModel,
  useCodeState,
  type CodeSession,
  type RunContext,
} from "@/lib/agent/sessions";
import { searchSessions } from "@/lib/agent/session-search";
import { teamOrder } from "@/lib/agent/team";
import type { Attachment } from "@/types/chat";
import type { HandoffStart } from "@/hooks/use-code-handoff";
import type { WorkspaceContext } from "@/lib/chat/projects";
import type { SessionComputer } from "@/lib/sync/code-sessions";
import { CodeIcon, FolderIcon, PlusIcon, SidebarIcon } from "@/components/ui/icons";
import { CloudEntry } from "./cloud-entry";
import { CODE_NEW_EVENT, CODE_SEARCH_EVENT } from "./code-events";
import { AutomationsDialog } from "./automations-dialog";

import { ElsewhereButton, ElsewhereNav } from "./elsewhere";
import { ProjectGroup } from "./project-group";
import { SessionTabStrip } from "./session-tabs";
import { SessionView } from "./session-view";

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
  /** Left out: the session's own. */
  projectId?: string;
  sessionId?: string;
}

export interface CodeShell {
  /** The sidebar's middle part, where the projects list is rendered (a portal). */
  navSlot: HTMLElement | null;
  /** Offer **New cloud computer** beside Open folder (a browser signed in where the server has it on). */
  cloud?: boolean;
  sidebarOpen: boolean;
  openSidebar: () => void;
  /** Closes the sidebar on phones after picking something. */
  closeOnPhone: () => void;
  /** Send with Cmd/Ctrl+Enter (Settings → Responses → Send with). */
  modEnter?: boolean;
  /** The model picker's extras, shared with chats: connect a provider (Settings → Models), any model id typed into
   * the picker, and per-model options (Settings → Models). */
  onConnect?: (where?: "local" | "computers" | "providers") => void;
  /** Opens Settings → Browser. */
  onBrowserSettings?: () => void;
  customModels?: string[];
  onCustomModel?: (id: string) => void;
  modelOptions?: Record<string, ModelOptions>;
  /** The NeuralGTR project a Code project on this computer is linked to, as context for its turns (docs/product/web.md#projects). */
  workspace?: (computer: string | undefined, codeProject: string) => WorkspaceContext | undefined;
}

/**
 * NeuralGTR Code inside the desktop app (docs/product/code.md), shown in the same shell as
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
  // The project in use while no session is shown; with one, it is the session's.
  const [pickedProject, setProjectId] = useState<string | null>(null);
  // The folders dialog: `null` opens a new project, a project adds folders to it (docs/product/code.md#projects-with-several-folders).
  const [foldersFor, setFoldersFor] = useState<{ project: CodeProject | null } | null>(null);
  // The editors installed on this computer, for "Open in …" (docs/product/code.md#opening-in-your-editor).
  const [editors, setEditors] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!isRemoteCode()) codeCall<{ id: string; name: string }[]>("code:editors").then(setEditors, () => undefined);
  }, []);
  const [listed, setModels] = useState<ModelInfo[]>([]);
  const [lastModel, setModelState] = useState("");
  const [modelError, setModelError] = useState<string | null>(null);
  // The chosen local model is loaded when the window opens; deleted, Code picks another here
  // (docs/product/local-models.md).
  useLocalModels("code", lastModel, () => setModelState((cur) => afterDeleted(listed, cur)));
  const sidebar = shell.sidebarOpen;
  const setSidebar = (open: boolean) => (open ? shell.openSidebar() : shell.closeOnPhone());
  const [error, setError] = useState<string | null>(null);
  // Working in a paired computer's Code from a browser: the desktop-only controls are hidden (docs/product/remote.md).
  const remote = useRemoteCode();
  // The sessions open in this window, as tabs (docs/product/code.md#session-tabs); a paired computer's Code shows one at a time.
  const { state: tabs, send: sendTabs, first } = useSessionTabs(!remote, code.loaded ? code.sessions : null);
  const mine = useMyWindow();
  const keys = useShortcuts();
  const sessionId = tabs.active;
  /** Shows a session: in its tab, a new one, or the window that has it already. */
  const openSession = (id: string) => {
    if (!remote && windowWith(id)) void desktopCall("windows:show", { session: id }).catch(() => undefined);
    else sendTabs({ type: "open", id });
  };
  const moveSession = async (id: string, to?: string) => {
    try {
      await desktopCall("windows:move", { session: id, to });
      sendTabs({ type: "close", id });
    } catch (e) {
      window.alert(e instanceof Error && e.message === "TOO_MANY" ? t("tooManyWindows") : e instanceof Error ? e.message : String(e));
    }
  };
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
          // Another computer doesn't know the model this browser used last.
          const last = () => (isRemoteCode() && !list.some((m) => m.id === readModel()) ? "" : readModel());
          setModelState((cur) => chooseModel(list, cur || last(), !cur, "code"));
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
  const sessions = useMemo(() => Object.values(code.sessions).sort((a, b) => b.updatedAt - a.updatedAt), [code.sessions]);
  const latest = sessions.find((s) => s.projectId === pickedProject && !s.archived);
  const session = (sessionId ? code.sessions[sessionId] : undefined) ?? (remote ? latest : undefined) ?? null;
  const projectId = session?.projectId ?? pickedProject;
  const project = projects.find((p) => p.id === projectId) ?? null;
  // Once its last tab is closed, the project it was in stays.
  if (session && project && session.projectId !== pickedProject) setProjectId(session.projectId);
  // A window that never had tabs starts with the project's latest session.
  const [startedWith, setStartedWith] = useState(false);
  if (first && !remote && !startedWith && code.loaded && pickedProject) {
    setStartedWith(true);
    if (latest && !tabs.tabs.length) sendTabs({ type: "open", id: latest.id });
  }
  // A worktree session works in its own checkout (docs/product/code.md#worktrees); null once that was removed.
  const workProject = session?.workProjectId ? (projects.find((p) => p.id === session.workProjectId) ?? null) : project;
  // A session uses the model it last ran with (or was picked in), when that model is still offered; a new one the last pick.
  const model = session?.model && models.some((m) => m.id === session.model) ? session.model : lastModel;

  // Continued from the synced sessions (components/code/synced-code.tsx): open that session once it's in the view.
  const [wanted, setWanted] = useState<string | null>(() => (remote ? takeOpenAfterConnect() : null));
  // Asked for from outside Code, by another window or by a notification.
  const [asked, setAsked] = useState<string | null>(null);
  if (open?.sessionId && open.key !== asked) {
    setAsked(open.key);
    setWanted(open.sessionId);
  }
  const wantedSession = wanted ? code.sessions[wanted] : undefined;
  if (wantedSession) {
    // Set while rendering (React's way to follow a change): the session opens in this same render.
    setWanted(null);
    sendTabs({ type: "open", id: wantedSession.id });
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
    sendTabs({ type: "open", id: createSession(p.id).id });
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
      sendTabs({ type: "open", id: createSession(p.id).id });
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
    }
  };

  // A project's other folders (docs/product/code.md#projects-with-several-folders), kept with the project for every
  // session in it: added in the folders dialog, taken out from the project's menu.
  const removeFolder = async (p: CodeProject, folder: string) => {
    try {
      await codeCall<CodeProject>("code:remove-folder", { project: p.id, folder });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setProjects(await codeCall<CodeProject[]>("code:projects"));
  };

  // A folder that was moved, renamed or deleted, found again in the desktop app's own dialog
  // (docs/product/code.md#when-a-folder-moves). The project keeps its id, so its sessions stay with it.
  const findFolder = async (p: CodeProject, folder: string) => {
    try {
      const moved = await codeCall<CodeProject>("code:relocate-folder", folder === p.root ? { project: p.id } : { project: p.id, folder });
      setProjects((list) => list.map((x) => (x.id === moved.id ? moved : x)));
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };

  // A session in its own git worktree, on a new branch from what the project has checked out (opt-in, per session).
  const newWorktreeSession = async (p: CodeProject) => {
    try {
      const wt = await codeCall<CodeProject>("code:worktree-create", { project: p.id });
      setProjects((list) => [...list, wt]);
      setProjectId(p.id);
      sendTabs({ type: "open", id: createSession(p.id, undefined, wt).id });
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
  };

  // Both settings apply to the project and its worktree sessions, so the whole list is read again.
  // On Windows the first time off sets it up, asked in the desktop app's own dialog (docs/product/code.md#the-sandbox-on-windows).
  const setNetwork = async (p: CodeProject, network: boolean) => {
    try {
      await codeCall<CodeProject>("code:set-network", { project: p.id, network });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
    setProjects(await codeCall<CodeProject[]>("code:projects"));
  };
  // Off by default; turning it off again is confirmed in the desktop app's own dialog (docs/product/code.md#turning-the-sandbox-on-or-off).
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
        sendTabs({ type: "open", id: s.id });
        setStart({ sessionId: s.id, text: handoff.text, attachments: handoff.attachments });
      },
      (e: Error) => {
        onHandoffTaken?.(handoff.key);
        window.alert(e.message);
      },
    );
  }, [handoff, onHandoffTaken, sendTabs, t]);


  // A project's page opens one of its Code sessions, or starts one in its linked folder (docs/product/web.md#projects).
  const takenOpen = useRef<string | null>(null);
  useEffect(() => {
    if (!open || takenOpen.current === open.key) return;
    takenOpen.current = open.key;
    if (!open.sessionId && open.projectId) sendTabs({ type: "open", id: createSession(open.projectId).id });
  }, [open, sendTabs]);

  // ⌘O: a new session in the open project (or a new folderless one); ⌘K: find a session by name.
  const newRef = useRef<(tab?: boolean) => void>(() => undefined);
  useEffect(() => {
    newRef.current = (tab = false) => {
      // An open session that has nothing in it yet is already a new one: reuse it rather than pile up empty ones. A new
      // tab (⌘T, **+**) is always one more, as in a browser.
      if (!tab && session && session.projectId === project?.id && !session.items.length) return;
      if (project) sendTabs({ type: "open", id: createSession(project.id).id });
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
  // The tabs' keys, and the same from the desktop app's menu. With no tab to close, the window closes, as anywhere else.
  const tabKeys = {
    // Not from behind a dialog, where nobody would see it.
    newTab: () => (document.querySelector('dialog[open], [aria-modal="true"]') ? false : newRef.current(true)),
    closeTab: () => (sessionId ? sendTabs({ type: "close", id: sessionId }) : closeWindow()),
    reopenTab: () => sendTabs({ type: "reopen" }),
    nextTab: () => sendTabs({ type: "next" }),
    previousTab: () => sendTabs({ type: "previous" }),
  };
  useShortcutKeys(remote ? {} : tabKeys);
  useDesktopCommands(remote ? {} : { "new-tab": () => void tabKeys.newTab(), "close-tab": tabKeys.closeTab, "reopen-tab": tabKeys.reopenTab, "next-tab": tabKeys.nextTab, "previous-tab": tabKeys.previousTab });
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
        <ElsewhereNav />
        {shell.cloud && <CloudEntry row />}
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
              openSession(sid);
              if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
            }}
            onNew={() => {
              setProjectId(p.id);
              sendTabs({ type: "open", id: createSession(p.id).id });
            }}
            onDelete={(s) => void removeSession(s)}
            onImport={(s) => {
              addSession(s);
              setProjectId(p.id);
              sendTabs({ type: "open", id: s.id });
            }}
            onArchive={(s, archived) => {
              setSessionFlags(s.id, { archived });
              if (archived) sendTabs({ type: "close", id: s.id });
            }}
            onNewWorktree={() => void newWorktreeSession(p)}
            onReveal={() => void codeCall("code:reveal", { project: p.id })}
            editors={editors}
            onOpenEditor={(editor) => void codeCall("code:open-editor", { project: p.id, editor }).catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e)))}
            onAddFolder={() => setFoldersFor({ project: p })}
            onRemoveFolder={(folder) => void removeFolder(p, folder)}
            onFindFolder={(folder) => void findFolder(p, folder)}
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

  // The strip is there as soon as there is a tab; with none, the page below offers what to do.
  const tabbed = !remote && !!session && !!project;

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
        modelName={(id) => modelTitle({ id }, shell.modelOptions?.[id]?.alias)}
        onOpenSession={(sid) => {
          setAutomationsFor(null);
          if (automationsProject) setProjectId(automationsProject.id);
          openSession(sid);
        }}
      />
      <main className="flex min-w-0 flex-1 flex-col" data-under-tabs={tabbed ? "" : undefined}>
        {tabbed && (
          <SessionTabStrip
            state={tabs}
            send={sendTabs}
            sessions={code.sessions}
            running={code.running}
            mine={mine}
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            onNew={() => newRef.current(true)}
            onMove={(id, to) => void moveSession(id, to)}
          />
        )}
        {project && session ? (
          <SessionView
            modEnter={shell.modEnter}
            key={session.id}
            session={session}
            project={workProject ?? project}
            mainRoot={project.root}
            worktreeGone={!!session.workProjectId && !workProject}
            missing={project.missing}
            onFindFolder={remote ? undefined : (folder) => void findFolder(project, folder)}
            onWorktreeRemoved={() => session.workProjectId && forgetWorktree(session.workProjectId)}
            running={!!code.running[session.id]}
            pending={code.running[session.id]?.pending ?? null}
            sidebarOpen={sidebar || tabbed}
            onOpenSidebar={() => setSidebar(true)}
            ctx={ctx}
            models={models}
            onConnect={remote ? undefined : shell.onConnect}
            onBrowserSettings={shell.onBrowserSettings}
            onCustomModel={remote ? undefined : shell.onCustomModel}
            modelOptions={shell.modelOptions}
            model={model}
            onModel={setModel}
            modelError={modelError}
            sandbox={sandboxOn(workProject ?? project)}
            canSandbox={info.sandbox}
            onSandbox={(on) => void setSandbox(project, on)}
            onNetwork={(on) => void setNetwork(project, on)}
            onDeleted={() => sendTabs({ type: "close", id: session.id })}
            lead={session.lead ? code.sessions[session.lead] : undefined}
            helpers={sessions.filter((s) => s.lead === session.id).length}
            working={sessions.filter((s) => s.lead === session.id && code.running[s.id]).map((s) => ({ id: s.id, title: s.title, doing: sessionActivity(s.items, s.todos, { running: true, waiting: !!code.running[s.id]?.pending }).text }))}
            onOpenSession={openSession}
            onNew={() => sendTabs({ type: "open", id: createSession(project.id, session.mode === "plan" ? (session.workMode ?? "ask") : session.mode).id })}
            start={start?.sessionId === session.id ? start : undefined}
            onStarted={() => setStart(null)}
          />
        ) : project ? (
          <NoSession
            sidebarOpen={sidebar}
            onOpenSidebar={() => setSidebar(true)}
            name={project.name}
            reopen={!remote && tabs.closed.length ? { keys: keys.text("reopenTab"), run: tabKeys.reopenTab } : undefined}
            onNew={() => sendTabs({ type: "open", id: createSession(project.id).id })}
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

function NoSession({
  sidebarOpen,
  onOpenSidebar,
  name,
  onNew,
  reopen,
}: {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  name: string;
  onNew: () => void;
  /** Brings the last closed tab back, and its shortcut. */
  reopen?: { keys: string; run: () => void };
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
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        <button type="button" onClick={onNew} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
          {t("newSession")}
        </button>
        {reopen && (
          <button type="button" onClick={reopen.run} className="min-h-11 rounded-full px-5 text-sm text-muted hover:bg-hover hover:text-foreground">
            {t("reopenTab", { keys: reopen.keys })}
          </button>
        )}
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
  const elsewhere = useElsewhere().on;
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
        <div className="flex flex-wrap justify-center gap-2 max-sm:w-full max-sm:flex-col">
          {/* Working on another computer: only its own way to open a folder there. */}
          {!elsewhere && (
            <>
              <button type="button" onClick={onScratch} title={t("startWithoutAFolderHint")} className="min-h-11 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground">
                {t("startWithoutAFolder")}
              </button>
              <button type="button" onClick={onOpen} title={t("openFoldersHint")} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-hover">
                {t("openFolder")}
              </button>
            </>
          )}
          <ElsewhereButton />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </>
  );
}
