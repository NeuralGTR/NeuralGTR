"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type ModelInfo } from "@/lib/chat/api-client";
import { codeCall, isRemoteCode, onDesktopEvent, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { type ModelOptions } from "@/lib/models/model-options";
import { imageDescriber } from "@/lib/chat/image-describe";
import type { AgentItem } from "@/lib/agent/loop";
import { codeSettings, onCodeSettings } from "@/lib/agent/code-settings";
import { limitState, type UsageLimits } from "@/lib/agent/limits";
import {
  answer,
  approvePlan,
  exportSkill,
  importSkill,
  skillInstructions,
  firstCheckpoint,
  loadAgentFiles,
  loadCustom,
  rewind,
  redo,
  queuedMessages,
  runCommandFile,
  send,
  setMode,
  compact,
  offerSecret,
  sendGoal,
  steer,
  stop,
  setSessionAgent,
  type CodeSession,
  type CommandRun,
  type RewindRestore,
  type RunContext,
} from "@/lib/agent/sessions";
import { MODEL_VARIANTS, mainAgents, resolveAgents, type AgentFile } from "@/lib/agent/agents";
import { displayPath, filesByTurn } from "@/lib/agent/files";
import { sessionStats } from "@/lib/agent/stats";
import { errorSummary, readAttachments } from "@/lib/chat/attachments";
import type { Attachment } from "@/types/chat";
import { AppLiveView } from "@/components/chat/app-live-view";
import { AttachmentChip } from "@/components/chat/attachment-chip";
import { ContextMeter, type ContextInfo } from "@/components/chat/context-meter";
import { agentReady, type Mode } from "@/lib/agent/tools";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { usePlugins } from "@/lib/desktop/plugins-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import { completeMention, mentionAt, mentionOptions, type MentionOption } from "@/lib/agent/mentions";
import {
  matchCommands,
  parseCommand,
  skillMessage,
  slashCommands,
  type CustomList,
  type SlashCommand,
} from "@/lib/agent/commands";
import { onSkillsOff, skillsOff } from "@/lib/agent/skill-settings";
import { emptyAssistant, sessionAsMessages, transcriptEntries } from "@/lib/agent/transcript";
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
import { ArrowUpIcon, ClockIcon, FolderIcon, PlusIcon, SidebarIcon, StopIcon } from "@/components/ui/icons";
import { TurnFiles, reveal } from "./files-panel";
import { Inspector, type InspectorTab } from "./inspector";
import { MentionMenu } from "./mention-menu";
import { SlashMenu } from "./slash-menu";
import { Lookups, ToolCard } from "./tool-card";
import { GoalBar } from "./goal-bar";
import { RedoLine, RewindMenu } from "./rewind-menu";
import { WorktreeMenu } from "./worktree-menu";
import { CloudBanner, CloudChoice } from "./cloud-session";
import { useCloudSessions } from "@/hooks/use-cloud-sessions";

const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

const wide = () => window.matchMedia("(min-width: 1024px)").matches;

export function SessionView(props: {
  modEnter?: boolean;
  session: CodeSession;
  /** Where the session works: the project, or its own worktree of it. */
  project: CodeProject;
  /** The session's own project's folder (differs from `project.root` in a worktree session). */
  mainRoot: string;
  /** A worktree session whose worktree was removed: it can be read, not run. */
  worktreeGone: boolean;
  /** The project's folders that aren't there any more, each shown with a way to find it again (not on a paired computer). */
  missing?: string[];
  onFindFolder?: (folder: string) => void;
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
  /** A helper session's lead, and how many helpers this session leads (docs/product/code.md#helper-sessions). */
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
  // Composer buttons from turned-on plugins (docs/product/code.md#plugins): each fills in its prompt.
  const { plugins } = usePlugins(project.id);
  // Cloud sessions (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): this computer's own, never a paired one's.
  const cloud = useCloudSessions();
  const remoteCode = isRemoteCode();
  const pluginPrompts = (plugins ?? []).flatMap((p) => (p.slots ?? []).flatMap((sl) => (sl.slot === "composer" ? [{ key: `${p.id}/${sl.label}`, label: sl.label, prompt: sl.prompt, plugin: p.name }] : [])));
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // The Inspector: each session opens on Overview, docked on wide windows; a drawer on narrow ones, opened from the header.
  const [inspector, setInspector] = useState<InspectorTab | null>(() => (wide() ? "overview" : null));
  // When the agent opens a page, its browser shows in the Inspector, so you see what it checks
  // (docs/product/code.md#the-agent-browser). Wide windows only: on narrow ones it would cover the chat.
  useEffect(
    () =>
      onDesktopEvent("code:browser-state", (d) => {
        const s = d as { project?: string; opened?: boolean };
        if (s.opened && s.project === project.id && wide()) setInspector("browser");
      }),
    [project.id],
  );
  // ⌃` opens and closes the terminal (docs/product/code.md#terminal).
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
  /** The message the last rewind put in the box: Redo takes it out again when it is still there unchanged. */
  const lastRewoundText = useRef("");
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
  // Custom agents a session can run as (docs/product/code.md#custom-agents), read with the project.
  const [agentFiles, setAgentFiles] = useState<AgentFile[]>([]);
  useEffect(() => void loadAgentFiles(project.id).then(setAgentFiles), [project.id]);
  const sessionAgents = useMemo(() => mainAgents(resolveAgents(agentFiles).agents), [agentFiles]);
  const pickCommand = (c: SlashCommand) => {
    setDraft(`/${c.name} `);
    setMenuIndex(0);
    input.current?.focus();
  };

  // `@` mentions (docs/product/code.md#mentions): the project's files and references, read again each time the menu opens.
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

  // Commenting on code, asking about part of a reply, and side questions (docs/product/code.md#commenting-on-code).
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
    // ends (docs/product/code.md#steering).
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
    if (action.kind === "compact") {
      setDraft("");
      setAttachError(null);
      stick.current = true;
      return void compact(session.id, ctx).then((folded) => folded || setAttachError(tr("compactNothing")), (e: Error) => setAttachError(e.message));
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

  // What goes back is picked in the Rewind menu (docs/product/code.md#rewind), which is the confirmation.
  const doRewind = async (itemId: string, restore: RewindRestore) => {
    try {
      const text = await rewind(session.id, itemId, project, restore);
      lastRewoundText.current = text;
      if (text) setDraft(text);
      input.current?.focus();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  };
  // Redo puts back what the last rewind took (the host keeps it until something new happens in the session).
  const doRedo = async () => {
    try {
      const files = await redo(session.id, project);
      // The message a rewind put in the box is back in the transcript, so it leaves the box.
      setDraft((d) => (d === lastRewoundText.current ? "" : d));
      if (!files) window.alert(tr("redoFilesNotBack"));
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

        {props.missing?.map((folder) => (
          <div key={folder} className="px-4 pt-2 sm:px-6">
            <div role="alert" className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#d97706]/40 bg-[#d97706]/10 px-4 py-2 text-sm">
              <span className="min-w-0 flex-1 break-words">{tr("folderMissing", { path: displayPath(folder) })}</span>
              {props.onFindFolder && (
                <button
                  type="button"
                  onClick={() => props.onFindFolder?.(folder)}
                  className="min-h-9 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
                >
                  {tr("findFolder")}
                </button>
              )}
            </div>
          </div>
        ))}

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
                  onSecret={(tool, value) => offerSecret(project.id, session.id, tool, value)}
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
            {/* The app the agent is using in the background, live while the turn runs (docs/product/code.md#the-live-view). */}
            <AppLiveView active={!!props.running} />
            {props.running && !props.pendingTool && items.at(-1)?.kind !== "assistant" && <p className="animate-pulse text-sm text-muted">{tr("working")}</p>}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
          {session.goal && <GoalBar goal={session.goal} />}
          {!!session.redo && <RedoLine count={session.redo} disabled={props.running} onRedo={() => void doRedo()} />}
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
          {!remoteCode && <CloudBanner session={session} projectId={project.id} status={cloud.status} />}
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
              {!remoteCode && cloud.status.offered && <CloudChoice session={session} projectId={project.id} status={cloud.status} />}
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

      <SelectionToolbar onSide={side.open} onComment={(spot, code) => toComposer(codeCommentBlock(spot, code))} />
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
  onSecret: (item: Extract<AgentItem, { kind: "tool" }>, value: string) => Promise<void>;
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
      // Every retry the step needed, kept in the transcript (docs/product/code.md#retries).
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
            <div className="text-[15px] leading-7">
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
      return <ToolCard item={it} onAnswer={props.pending ? props.onAnswer : undefined} onSecret={props.onSecret} onChoose={props.onChoose} />;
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

/** Says when a usage cap is close (docs/product/code.md#usage-limits), before the turn is stopped by it. */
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
