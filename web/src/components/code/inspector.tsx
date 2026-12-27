"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import type { ModelInfo } from "@/lib/chat/api-client";
import { codeCall, useRemoteCode, type CodeProject, type ToolRunResult } from "@/lib/desktop/desktop-bridge";
import { displayPath } from "@/lib/agent/files";
import type { AgentItem } from "@/lib/agent/loop";
import type { RewindRestore } from "@/lib/agent/protocol";
import {
  deleteSession,
  loadHooks,
  loadMcpServers,
  restartMcp,
  renameSession,
  setComputerAccess,
  setSessionLocal,
  setMode,
  stop,
  untrustHooks,
  untrustMcp,
  type CodeSession,
  type HookList,
  type McpServerList,
} from "@/lib/agent/sessions";
import { rulesOwner } from "@/lib/agent/policy";
import { onRules, readRules, writeRules } from "@/lib/agent/project-rules";
import { ago, contextParts, sessionStats } from "@/lib/agent/stats";
import type { Mode } from "@/lib/agent/tools";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { usePlugins } from "@/lib/desktop/plugins-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import dynamic from "next/dynamic";

import { BranchIcon, CloseIcon, DownloadIcon, type FileIcon, FolderIcon, GlobeIcon, InfoIcon, SparkleIcon, TerminalIcon, ShareIcon, TrashIcon } from "@/components/ui/icons";
import { downloadFile, fileSlug } from "@/lib/chat/chat-export";
import { exportSession } from "@/lib/agent/session-export";

import { Markdown } from "@/components/chat/markdown";
import { McpSignIn } from "@/components/chat/mcp-settings";
import { useModeText } from "@/hooks/use-mode-text";

import { BrowserPanel } from "./browser-panel";
import { ChangesView } from "./changes-view";
import { RewindMenu } from "./rewind-menu";
import { RulesEditor } from "./rules-editor";
import { RunningNow } from "./running-now";
import { Section } from "./section";
import { FilesList, reveal } from "./files-panel";
import { SkillsPanel } from "./skills-panel";
import { TerminalPanel } from "./terminal-panel";

// Loaded when it opens (docs/product/web.md#loading-speed).
const CodeShareDialog = dynamic(() => import("@/components/share/code-share-dialog").then((m) => m.CodeShareDialog));
const PluginPanel = dynamic(() => import("@/components/chat/plugin-panel").then((m) => m.PluginPanel), { ssr: false });

export type InspectorTab = "overview" | "files" | "changes" | "terminal" | "browser" | "skills";

const TABS: { id: InspectorTab; Icon: typeof FileIcon }[] = [
  { id: "overview", Icon: InfoIcon },
  { id: "files", Icon: FolderIcon },
  { id: "changes", Icon: BranchIcon },
  { id: "terminal", Icon: TerminalIcon },
  { id: "browser", Icon: GlobeIcon },
  { id: "skills", Icon: SparkleIcon },
];

type Checkpoint = Extract<AgentItem, { kind: "checkpoint" }>;

/**
 * The right-hand Inspector of a Code session (docs/product/code.md#inspector): an overview of the session
 * (status, model and where it sends the code, mode, project folder, sandbox and network, numbers, task list,
 * checkpoints, allowed commands), the project's files, the session's changes, the terminal and the agent's browser.
 * Docked on wide windows (wider on the Browser tab and for a file's preview, so pages get room), a drawer on narrow ones.
 */
export function Inspector(props: {
  tab: InspectorTab;
  onTab: (t: InspectorTab) => void;
  onClose: () => void;
  /** The file the Files tab previews, by its path; null for the list. */
  preview: string | null;
  onPreview: (path: string | null) => void;
  /** Opens Settings → Browser. */
  onBrowserSettings?: () => void;
  session: CodeSession;
  /** Where the session works: the project, or its own worktree of it. */
  project: CodeProject;
  /** A worktree session's own project folder: **Export to share** replaces it as well as the worktree's. */
  mainRoot?: string;
  running: boolean;
  waiting: boolean;
  sandbox: boolean;
  canSandbox: boolean;
  onSandbox: (on: boolean) => void;
  model: ModelInfo | undefined;
  /** What the user calls it, or its own name. */
  modelName: string | undefined;
  destination: string;
  contextTokens: number;
  /** The helper sessions this one leads that are working now. */
  helpers: { id: string; title: string; doing: string }[];
  onOpenSession: (id: string) => void;
  onNetwork: (on: boolean) => void;
  onRewind: (checkpointId: string, restore: RewindRestore) => void;
  /** Scrolls the transcript to a checkpoint's message. */
  onJump: (checkpointId: string) => void;
  onUndoAll: () => Promise<void>;
  onDeleted: () => void;
  /** Sends a message in the session as the user, for a plugin's panel; unset while a turn runs or nothing can be sent. */
  say?: (text: string) => void;
}) {
  const tr = useTranslations("code.inspector");
  const { session, project } = props;
  const version = session.updatedAt;
  // The terminal and the agent's browser are this computer's own: not offered to a paired browser (docs/product/remote.md).
  const remote = useRemoteCode();
  const tabs = remote ? TABS.filter((t) => t.id !== "terminal" && t.id !== "browser") : TABS;
  return (
    // A page or a preview gets the wider panel, but never the 420px the chat needs beside a 280px sidebar.
    <aside
      aria-label={tr("inspector")}
      className={`flex h-full w-full flex-col border-l border-border bg-background max-lg:shadow-[var(--shadow)] lg:shrink-0 ${!remote && (props.tab === "browser" || (props.tab === "files" && props.preview)) ? "lg:w-[clamp(380px,100vw-700px,760px)]" : "lg:w-[380px]"}`}
    >
      <div data-titlebar="panel" className="flex h-16 shrink-0 items-center gap-1 border-b border-border px-3">
        <div role="tablist" aria-label={tr("inspector")} className="flex min-w-0 flex-1 gap-0.5">
          {/* Icons, with the open tab's name: six names don't fit the panel in any language. */}
          {tabs.map(({ Icon, ...t }) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={props.tab === t.id}
              onClick={() => props.onTab(t.id)}
              aria-label={tr("tabs", { tab: t.id })}
              title={tr("tabs", { tab: t.id })}
              className={`flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full text-sm transition-colors ${props.tab === t.id ? "bg-hover px-3 font-medium text-foreground" : "shrink-0 text-muted hover:bg-hover hover:text-foreground"}`}
            >
              <Icon size={16} className="shrink-0" />
              {props.tab === t.id && <span className="truncate">{tr("tabs", { tab: t.id })}</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={props.onClose}
          aria-label={tr("closeInspector")}
          className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
        >
          <CloseIcon size={17} />
        </button>
      </div>
      {props.tab === "overview" && <Overview {...props} />}
      {props.tab === "files" && <FilesList project={project} version={version} preview={props.preview} onPreview={props.onPreview} />}
      {props.tab === "terminal" && !remote && <TerminalPanel key={project.id} project={project} />}
      {props.tab === "browser" && !remote && <BrowserPanel key={project.id} project={project} onSettings={props.onBrowserSettings} />}
      {props.tab === "skills" && <SkillsPanel project={project} model={props.model?.id} />}
      {props.tab === "changes" && (
        <ChangesView
          project={project}
          since={session.items.find((it): it is Checkpoint => it.kind === "checkpoint")?.snapshot ?? null}
          onUndoAll={props.onUndoAll}
          version={version}
        />
      )}
    </aside>
  );
}

/** A project's permission rules (lib/agent/project-rules.ts), first in the one list (then yours, then your team's). */
function ProjectRules({ projectId }: { projectId: string }) {
  const t = useTranslations("code.inspector");
  const raw = useSyncExternalStore(
    onRules,
    () => JSON.stringify(readRules(projectId)),
    () => "[]",
  );
  return (
    <>
      <p className="mb-2 text-xs text-muted">{t("theLastRuleThat")}</p>
      <RulesEditor rules={JSON.parse(raw) as string[]} onChange={(rules) => writeRules(projectId, rules)} empty={t("noneYetAlwaysAllow")} />
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-3 text-sm">
      <span className="w-28 shrink-0 text-muted">{label}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-40 ${on ? "bg-accent" : "bg-border"}`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-background shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

function Overview(props: Parameters<typeof Inspector>[0]) {
  const tr = useTranslations("code.inspector");
  const modeText = useModeText();
  const { session, project } = props;
  const { policy } = useManagedPolicy();
  const remote = useRemoteCode();
  const stats = useMemo(() => sessionStats(session.items), [session.items]);
  const parts = useMemo(() => contextParts(session.items), [session.items]);
  const checkpoints = session.items.filter((it): it is Checkpoint => it.kind === "checkpoint");
  const [title, setTitle] = useState(session.title);
  const [sharing, setSharing] = useState(false);
  const [instructions, setInstructions] = useState<"yes" | "no" | null>(null);
  const [repo, setRepo] = useState<boolean | null>(null);
  const [hooks, setHooks] = useState<HookList | null>(null);
  const [mcp, setMcp] = useState<McpServerList | null>(null);
  const reloadMcp = () => loadMcpServers(project.id).then(setMcp, () => setMcp(null));

  useEffect(() => {
    codeCall<string | null>("code:instructions", { project: project.id }).then(
      (t) => setInstructions(t?.trim() ? "yes" : "no"),
      () => setInstructions(null),
    );
    codeCall<ToolRunResult>("code:tool", { project: project.id, name: "git_status", args: {} }).then(
      (r) => setRepo(!r.output.includes("not a git repository")),
      () => setRepo(null),
    );
    loadHooks(project.id).then(setHooks, () => setHooks(null));
    loadMcpServers(project.id).then(setMcp, () => setMcp(null));
    // A turn may bring the project's hooks and tool servers, once the user says yes, and its files.
  }, [project.id, props.running]);

  const share = props.contextTokens ? Math.min(1, stats.tokens / props.contextTokens) : 0;
  const status = props.waiting
    ? tr("sessionStatus.waiting")
    : props.running
      ? tr("sessionStatus.working")
      : stats.turns
        ? tr("sessionStatus.done")
        : tr("sessionStatus.notStarted");
  const dot = props.waiting ? "bg-[#d97706]" : props.running ? "animate-pulse bg-accent" : "bg-muted";

  return (
    // `relative` keeps its hidden labels inside the scroller; outside it they would make the window itself scroll.
    <div className="relative min-h-0 flex-1 overflow-y-auto">
      <Section title={tr("status")}>
        <div className="flex items-center gap-2.5">
          <span className={`size-2.5 shrink-0 rounded-full ${dot}`} />
          <span className="flex-1 text-sm font-medium">{status}</span>
          {props.running && (
            <button type="button" onClick={() => stop(session.id)} className="min-h-8 rounded-full border border-border px-3 text-sm hover:bg-hover">
              {tr("stop")}
            </button>
          )}
        </div>
        <div className="mt-3">
          <Row label={tr("model")}>
            <span className="block truncate text-sm" title={props.model?.id}>
              {props.modelName ?? tr("nonePicked")}
            </span>
          </Row>
          <p className="mt-1 text-xs text-muted">{props.destination}</p>
        </div>
      </Section>

      <RunningNow session={session} projectId={project.id} running={props.running} helpers={props.helpers} onOpenSession={props.onOpenSession} />

      <Section title={tr("permissions")}>
        <div className="flex flex-col gap-1" role="radiogroup" aria-label={tr("permissions")}>
          {modesFor(policy).map((m) => {
            const on = allowedMode(policy, session.mode) === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setMode(session.id, m.id as Mode)}
                className={`flex items-start gap-3 rounded-xl border px-3 py-2 text-left ${on ? "border-accent bg-accent-soft/40" : "border-border hover:bg-hover"}`}
              >
                <span className={`mt-1 size-3.5 shrink-0 rounded-full border-2 ${on ? "border-accent bg-accent" : "border-muted"}`} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{modeText[m.id].label}</span>
                  <span className="block text-xs text-muted">{modeText[m.id].hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={tr("project")}>
        <button
          type="button"
          onClick={() => void reveal(project)}
          title={tr("showInFinder")}
          className="mb-2 flex w-full items-center gap-2 rounded-xl border border-border px-3 py-2 text-left hover:bg-hover"
        >
          <FolderIcon size={16} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 font-mono text-[13px] break-all">{displayPath(project.root)}</span>
          <span className="shrink-0 text-xs text-muted">{tr("showInFinder")}</span>
        </button>
        <Row label={tr("sandbox")}>
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">
              {props.sandbox ? tr("onCommandsWriteOnly") : props.canSandbox ? tr("offCommandsRunAs") : tr("notOnThisSystem")}
            </span>
            {props.canSandbox && <Switch on={props.sandbox} onChange={props.onSandbox} label={tr("sandboxForCommands")} />}
          </span>
        </Row>
        <Row label={tr("network")}>
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">{project.network ? tr("commandsCanReachThe") : tr("offForCommands")}</span>
            <Switch on={project.network} onChange={props.onNetwork} label={tr("networkForCommands")} disabled={!props.sandbox} />
          </span>
        </Row>
        <Row label={tr("computer")}>
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">{session.computer !== false ? tr("onTerminalAndFiles") : tr("offOnlyThisFolder")}</span>
            <Switch on={session.computer !== false} onChange={(on) => setComputerAccess(session.id, on)} label={tr("computerAccess")} />
          </span>
        </Row>
        {/* Changed only at the computer: a paired browser never sees a session that has it on (docs/product/code.md#sessions-kept-to-this-computer). */}
        {!remote && (
          <Row label={tr("otherDevices")}>
            <span className="flex items-center gap-3">
              <span className="flex-1 text-muted">{session.local ? tr("keptToThisComputer") : tr("onYourOtherDevices")}</span>
              <Switch on={!session.local} onChange={(on) => setSessionLocal(session.id, !on)} label={tr("showOnOtherDevices")} />
            </span>
          </Row>
        )}
        <Row label={tr("agentsMd")}>{instructions === null ? "…" : instructions === "yes" ? tr("foundReadBeforeEvery") : tr("noneAtTheRoot")}</Row>
        <Row label={tr("git")}>{repo === null ? "…" : repo ? tr("aGitRepository") : tr("notAGitRepository")}</Row>
        <Row label={tr("hooks")}>
          <HooksSummary hooks={hooks} onForget={() => void untrustHooks(project.id).then(() => loadHooks(project.id).then(setHooks, () => setHooks(null)))} />
        </Row>
        <Row label={tr("mcpServers")}>
          <McpSummary
            list={mcp}
            projectId={project.id}
            onForget={() => void untrustMcp(project.id).then(reloadMcp)}
            onRestart={() => void restartMcp(project.id)}
            onReload={() => void reloadMcp()}
          />
        </Row>
      </Section>

      <Section title={tr("session")}>
        <label className="mb-2 block">
          <span className="sr-only">{tr("sessionName")}</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => renameSession(session.id, title)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="min-h-9 w-full rounded-lg border border-border bg-transparent px-3 text-sm outline-none focus:border-foreground/40"
          />
        </label>
        <Row label={tr("started")}>{stats.startedAt ? ago(stats.startedAt) : tr("notYet")}</Row>
        <Row label={tr("messages")}>{stats.turns}</Row>
        <Row label={tr("toolCalls")}>
          {stats.toolCalls}
          {stats.toolCalls > 0 && <span className="text-muted">{tr("readsEdits", { reads: stats.reads, edits: stats.edits })}</span>}
        </Row>
        <Row label={tr("filesSaved")}>{stats.filesChanged}</Row>
        <Row label={tr("commands")}>
          {stats.commands}
          {stats.failedCommands > 0 && <span className="text-danger"> {tr("failed", { failedCommands: stats.failedCommands })}</span>}
        </Row>
        {stats.subagents > 0 && <Row label={tr("subagents")}>{stats.subagents}</Row>}
        {stats.errors > 0 && (
          <Row label={tr("errors")}>
            <span className="text-danger">{stats.errors}</span>
          </Row>
        )}
        {stats.usage.input + stats.usage.output > 0 && (
          <Row label={tr("tokensUsed")}>
            <span className="tabular-nums">
              {tr("inOut", { input: stats.usage.input, output: stats.usage.output })}
              {stats.usage.cached > 0 && (
                <span className="text-muted"> {tr("fromCache", { round: Math.round((stats.usage.cached / stats.usage.input) * 100) })}</span>
              )}
            </span>
          </Row>
        )}
        {stats.subagentTokens > 0 && (
          <Row label={tr("bySubagents")}>
            <span className="tabular-nums">{tr("tokenCount", { tokens: stats.subagentTokens })}</span>
          </Row>
        )}
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-xs text-muted">
            <span>{tr("context")}</span>
            <span className="tabular-nums">
              {tr("about", { value: stats.tokens })}
              {props.contextTokens ? tr("ofTokens", { value: props.contextTokens }) : tr("tokens")}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-border">
            <div className={`h-full rounded-full ${share > 0.85 ? "bg-danger" : "bg-accent"}`} style={{ width: `${Math.max(2, share * 100)}%` }} />
          </div>
          {/* What the window is filled with, largest first. */}
          <ul className="mt-2 flex flex-col gap-0.5 text-xs">
            {parts.map((p) => (
              <li key={p.part} className="flex justify-between gap-3">
                <span className="min-w-0 truncate text-muted">{tr("contextPart", { part: p.part })}</span>
                <span className="shrink-0 tabular-nums">{tr("contextShare", { tokens: p.tokens, share: Math.round((p.tokens / Math.max(1, stats.tokens)) * 100) })}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">{tr("whenItFillsThe")}</p>
        </div>
      </Section>

      {session.todos.length > 0 && (
        <Section title={tr("taskList")}>
          <ul className="flex flex-col gap-1 text-sm">
            {session.todos.map((t, i) => (
              <li
                key={i}
                className={`flex items-center gap-2 ${t.status === "completed" ? "text-muted line-through" : t.status === "in_progress" ? "font-medium" : ""}`}
              >
                <span
                  className={`size-2 shrink-0 rounded-full ${t.status === "completed" ? "bg-muted" : t.status === "in_progress" ? "animate-pulse bg-accent" : "border border-muted"}`}
                />
                {t.content}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={tr("checkpoints")}>
        {checkpoints.length ? (
          <ul className="flex flex-col">
            {checkpoints
              .slice()
              .reverse()
              .map((c) => (
                <li key={c.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <button
                    type="button"
                    onClick={() => props.onJump(c.id)}
                    className="min-w-0 flex-1 truncate text-left hover:underline"
                    title={tr("showInTheConversation", { label: c.label })}
                  >
                    {c.label}
                  </button>
                  <span className="shrink-0 text-xs text-muted">{ago(c.at)}</span>
                  <RewindMenu hasCheckpoint disabled={props.running} onRewind={(restore) => props.onRewind(c.id, restore)} />
                </li>
              ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{tr("eachMessageSavesOne")}</p>
        )}
      </Section>

      <Section title={tr("permissionRules")}>
        <ProjectRules projectId={rulesOwner(project)} />
      </Section>

      <PluginSections project={project} running={props.running} say={props.say} />

      <div className="flex flex-col items-start gap-1 px-4 py-4">
        <button
          type="button"
          onClick={() => setSharing(true)}
          title={tr("shareLinkHint")}
          className="flex min-h-9 items-center gap-2 rounded-full px-3 text-sm hover:bg-hover"
        >
          <ShareIcon size={14} /> {tr("shareLink")}
        </button>
        {sharing && <CodeShareDialog open onClose={() => setSharing(false)} session={session} roots={[project.root, props.mainRoot ?? ""]} />}
        {([false, true] as const).map((strip) => (
          <button
            key={String(strip)}
            type="button"
            onClick={() => {
              const file = exportSession(session, { strip, roots: [project.root, props.mainRoot ?? ""], now: Date.now() });
              downloadFile(`${fileSlug(session.title) || "session"}${strip ? "-shared" : ""}.json`, JSON.stringify(file, null, 2), "application/json");
            }}
            title={strip ? tr("secretsFileContentsAnd") : tr("theWholeSessionTo")}
            className="flex min-h-9 items-center gap-2 rounded-full px-3 text-sm hover:bg-hover"
          >
            <DownloadIcon size={14} /> {strip ? tr("exportToShareNo") : tr("exportSession")}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            if (!window.confirm(tr("confirmDelete", { title: session.title }))) return;
            deleteSession(session.id);
            props.onDeleted();
          }}
          className="flex min-h-9 items-center gap-2 rounded-full px-3 text-sm text-danger hover:bg-hover"
        >
          <TrashIcon size={14} /> {tr("deleteSession")}
        </button>
      </div>
    </div>
  );
}

/**
 * Plugins (docs/product/code.md#plugins): the panels turned-on plugins add here, and this project's own plugins
 * with whether each is on. Yours are managed in Settings → Code.
 */
function PluginSections({ project, running, say }: { project: CodeProject; running: boolean; say?: (text: string) => void }) {
  const t = useTranslations("code.inspector");
  const { plugins, approve, forget } = usePlugins(project.id, running);
  const panels = (plugins ?? []).flatMap((p) => (p.slots ?? []).flatMap((sl) => (sl.slot === "inspector" ? [{ key: `${p.id}/${sl.title}`, title: sl.title, markdown: sl.markdown }] : [])));
  // Pages of the plugins' own, in a sandboxed frame that names the plugin (docs/product/code.md#panels).
  const pages = (plugins ?? []).flatMap((p) =>
    (p.slots ?? []).flatMap((sl) =>
      sl.slot === "panel" && sl.place === "inspector" ? [{ at: { plugin: p.id, panel: sl.id, project: { id: project.id, name: project.name } }, title: sl.title, plugin: p.name }] : [],
    ),
  );
  const own = (plugins ?? []).filter((p) => p.scope === "project");
  const link = "self-start text-xs text-muted underline hover:text-foreground";
  return (
    <>
      {panels.map((panel) => (
        <Section key={panel.key} title={panel.title}>
          <div className="text-sm">
            <Markdown text={panel.markdown} />
          </div>
        </Section>
      ))}
      {pages.map((p) => (
        <div key={`${p.at.plugin}/${p.at.panel}`} className="border-b border-border px-4 py-4">
          <PluginPanel at={p.at} title={p.title} plugin={p.plugin} say={say} />
        </div>
      ))}
      {own.length > 0 && (
        <Section title={t("projectPlugins")}>
          <ul className="flex flex-col gap-1.5 text-sm">
            {own.map((p) => (
              <li key={p.id} className="flex flex-col">
                <span className="font-medium">{p.name}</span>
                <span className={`text-xs ${p.error ? "text-danger" : "text-muted"}`}>
                  {p.error ? t("canTBeUsed", { error: p.error }) : p.approved ? t("on") : t("notTurnedOn")}
                </span>
                {p.approved && (
                  <button type="button" onClick={() => void forget(p.id)} className={link}>
                    {t("turnOff")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {own.some((p) => !p.approved && !p.error) && (
            <button type="button" onClick={() => void approve()} className={`${link} mt-2`}>
              {t("reviewAndTurnOn")}
            </button>
          )}
        </Section>
      )}
    </>
  );
}

/** MCP servers (docs/product/code.md#mcp-servers): yours, and the project's with whether you approved them. */
function McpSummary({
  list,
  projectId,
  onForget,
  onRestart,
  onReload,
}: {
  list: McpServerList | null;
  projectId: string;
  onForget: () => void;
  onRestart: () => void;
  onReload: () => void;
}) {
  const t = useTranslations("code.inspector");
  const format = useFormatter();
  if (!list) return <>…</>;
  // Remote servers that ask for a sign-in, yours and (once approved) the project's.
  const signIns = [...list.user, ...(list.project?.trusted ? list.project.servers : [])].filter((s) => s.type === "http" && (s.needsSignIn || s.signedIn));
  const own = list.user.map((s) => s.name);
  const p = list.project;
  const link = "self-start text-xs text-muted underline hover:text-foreground";
  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted">
        {own.length ? t("yours", { join: format.list(own, "unit") }) : t("noneOfYoursSettings")}
        {p?.error ? "" : p ? t("inTheProjectNeuralgtr", { length: p.servers.length, trusted: String(p.trusted) }) : ""}
      </span>
      {p?.error && <span className="text-danger">{p.error}</span>}
      {p?.servers.map((s) => (
        <code key={s.name} className="block truncate text-[12px]" title={s.url ?? [s.command, ...(s.args ?? [])].join(" ")}>
          {s.name}: {s.url ?? [s.command, ...(s.args ?? [])].join(" ")}
        </code>
      ))}
      {signIns.map((s) => (
        <span key={`signin-${s.name}`} className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="font-mono">{s.name}</span>
          <McpSignIn server={s} projectId={projectId} onDone={onReload} />
        </span>
      ))}
      <span className="flex flex-wrap gap-x-3">
        {(own.length > 0 || !!p?.servers.length) && (
          <button type="button" onClick={onRestart} className={link}>
            {t("restartServers")}
          </button>
        )}
        {p?.trusted && (
          <button type="button" onClick={onForget} className={link}>
            {t("askAgainBeforeThey")}
          </button>
        )}
      </span>
    </span>
  );
}

function HooksSummary({ hooks, onForget }: { hooks: HookList | null; onForget: () => void }) {
  const t = useTranslations("code.inspector");
  if (!hooks) return <>…</>;
  const own = hooks.user.length ? t("ofYours", { count: hooks.user.length }) : "";
  const p = hooks.project;
  const changed = hooks.changed && (
    <>
      <span>{t("hooksChanged")}</span>
      <button type="button" onClick={onForget} className="self-start text-xs text-muted underline hover:text-foreground">
        {t("forgetApproval")}
      </button>
    </>
  );
  if (!p || p.error)
    return (
      <span className="flex flex-col gap-1">
        {p?.error ? <span className="text-danger">{t("neuralgtrHooksJson", { error: p.error })}</span> : <span>{own ? t("settingsCode", { own }) : t("none")}</span>}
        {changed}
      </span>
    );
  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted">
        {t("inNeuralgtrHooksJson", { length: p.hooks.length, trusted: String(p.trusted) })}
        {own ? `; ${own}` : ""}
      </span>
      {p.hooks.map((h, i) => (
        <code key={i} className="block truncate text-[12px]" title={h.command}>
          {h.event}: {h.command}
        </code>
      ))}
      {p.trusted && (
        <button type="button" onClick={onForget} className="self-start text-xs text-muted underline hover:text-foreground">
          {t("askAgainBeforeThey2")}
        </button>
      )}
      {changed}
    </span>
  );
}
