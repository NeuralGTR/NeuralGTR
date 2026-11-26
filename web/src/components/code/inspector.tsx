"use client";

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
  setMode,
  stop,
  untrustHooks,
  untrustMcp,
  type CodeSession,
  type HookList,
  type McpServerList,
} from "@/lib/agent/sessions";
import { addRule, onRules, readRules, writeRules, type RuleKind } from "@/lib/agent/project-rules";
import { ago, sessionStats } from "@/lib/agent/stats";
import type { Mode } from "@/lib/agent/tools";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { usePlugins } from "@/lib/desktop/plugins-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import { CloseIcon, FolderIcon, TrashIcon } from "@/components/ui/icons";

import { Markdown } from "@/components/chat/markdown";
import { McpSignIn } from "@/components/chat/mcp-settings";

import { BrowserPanel } from "./browser-panel";
import { ChangesView } from "./changes-view";
import { RewindMenu } from "./rewind-menu";
import { FilesList, reveal } from "./files-panel";
import { SkillsPanel } from "./skills-panel";
import { TerminalPanel } from "./terminal-panel";

export type InspectorTab = "overview" | "files" | "changes" | "terminal" | "browser" | "skills";

const TABS: { id: InspectorTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "files", label: "Files" },
  { id: "changes", label: "Changes" },
  { id: "terminal", label: "Terminal" },
  { id: "browser", label: "Browser" },
  { id: "skills", label: "Skills" },
];

type Checkpoint = Extract<AgentItem, { kind: "checkpoint" }>;

/**
 * The right-hand Inspector of a Code session (docs/product/desktop.md#inspector): an overview of the session
 * (status, model and where it sends the code, mode, project folder, sandbox and network, numbers, task list,
 * checkpoints, allowed commands), the project's files, the session's changes, the terminal and the agent's browser.
 * Docked on wide windows (wider on the Browser tab, so pages get room), a drawer on narrow ones.
 */
export function Inspector(props: {
  tab: InspectorTab;
  onTab: (t: InspectorTab) => void;
  onClose: () => void;
  session: CodeSession;
  project: CodeProject;
  running: boolean;
  waiting: boolean;
  sandbox: boolean;
  canSandbox: boolean;
  onSandbox: (on: boolean) => void;
  model: ModelInfo | undefined;
  destination: string;
  contextTokens: number;
  onNetwork: (on: boolean) => void;
  onRewind: (checkpointId: string, restore: RewindRestore) => void;
  /** Scrolls the transcript to a checkpoint's message. */
  onJump: (checkpointId: string) => void;
  onUndoAll: () => Promise<void>;
  onDeleted: () => void;
}) {
  const { session, project } = props;
  const version = session.updatedAt;
  // The terminal and the agent's browser are this computer's own: not offered to a paired browser (docs/product/remote.md).
  const remote = useRemoteCode();
  const tabs = remote ? TABS.filter((t) => t.id !== "terminal" && t.id !== "browser") : TABS;
  return (
    <aside
      aria-label="Inspector"
      className={`flex h-full w-full flex-col border-l border-border bg-background max-lg:shadow-[var(--shadow)] lg:shrink-0 ${props.tab === "browser" && !remote ? "lg:w-[min(760px,55vw)]" : "lg:w-[380px]"}`}
    >
      <div data-titlebar="panel" className="flex h-16 shrink-0 items-center gap-1 border-b border-border px-3">
        <div role="tablist" aria-label="Inspector" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={props.tab === t.id}
              onClick={() => props.onTab(t.id)}
              className={`min-h-9 shrink-0 rounded-full px-2.5 text-sm transition-colors ${props.tab === t.id ? "bg-hover font-medium text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close inspector"
          className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
        >
          <CloseIcon size={17} />
        </button>
      </div>
      {props.tab === "overview" && <Overview {...props} />}
      {props.tab === "files" && <FilesList project={project} version={version} />}
      {props.tab === "terminal" && !remote && <TerminalPanel key={project.id} project={project} />}
      {props.tab === "browser" && !remote && <BrowserPanel key={project.id} project={project} />}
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

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="border-b border-border px-4 py-4">
      <div className="mb-2.5 flex items-center gap-2">
        <h3 className="flex-1 text-xs font-medium tracking-wide text-muted uppercase">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

const RULE_TEXT: Record<RuleKind, { title: string; empty: string; placeholder: string }> = {
  allow: { title: "Allowed without asking", empty: "None yet. “Always allow” on a command adds it here.", placeholder: "npm test, git status *" },
  deny: { title: "Never run", empty: "None. Blocked even in full auto.", placeholder: "git push, rm *" },
};

/**
 * A project's allow or deny rules (lib/agent/project-rules.ts), with a field to add one. Words match as a prefix;
 * `*` matches anything. They apply to sandboxed commands only; computer access always asks.
 */
function RuleList({ projectId, kind }: { projectId: string; kind: RuleKind }) {
  const raw = useSyncExternalStore(onRules, () => JSON.stringify(readRules(projectId, kind)), () => "[]");
  const rules = JSON.parse(raw) as string[];
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(false);
  const text = RULE_TEXT[kind];
  const add = () => {
    if (!draft.trim()) return;
    if (addRule(projectId, kind, draft)) setDraft("");
    else setError(true);
  };
  return (
    <div className="mb-3 last:mb-0">
      <p className="mb-1 text-sm">{text.title}</p>
      {rules.length ? (
        <ul className="flex flex-col gap-1">
          {rules.map((r) => (
            <li key={r} className="flex min-h-8 items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{r}</code>
              <button
                type="button"
                aria-label={`Remove ${r}`}
                onClick={() => writeRules(projectId, kind, rules.filter((x) => x !== r))}
                className="flex size-8 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
              >
                <CloseIcon size={13} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{text.empty}</p>
      )}
      <form
        className="mt-1.5 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(false);
          }}
          placeholder={text.placeholder}
          aria-label={`Add to ${text.title.toLowerCase()}`}
          aria-invalid={error}
          className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-transparent px-3 font-mono text-[13px] outline-none focus:border-foreground/40 aria-invalid:border-danger"
        />
        <button type="submit" disabled={!draft.trim()} className="min-h-9 shrink-0 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground disabled:opacity-40">
          Add
        </button>
      </form>
      {error && <p className="mt-1 text-xs text-danger">A rule is a command, optionally with *; no ;, &amp;, |, $ or redirects, and not * alone.</p>}
    </div>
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
  const { session, project } = props;
  const { policy } = useManagedPolicy();
  const stats = useMemo(() => sessionStats(session.items), [session.items]);
  const checkpoints = session.items.filter((it): it is Checkpoint => it.kind === "checkpoint");
  const [title, setTitle] = useState(session.title);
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
  }, [project.id]);

  const share = props.contextTokens ? Math.min(1, stats.tokens / props.contextTokens) : 0;
  const status = props.waiting ? "Waiting for your OK" : props.running ? "Working" : stats.turns ? "Done" : "Not started";
  const dot = props.waiting ? "bg-[#d97706]" : props.running ? "animate-pulse bg-accent" : "bg-muted";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Section title="Status">
        <div className="flex items-center gap-2.5">
          <span className={`size-2.5 shrink-0 rounded-full ${dot}`} />
          <span className="flex-1 text-sm font-medium">{status}</span>
          {props.running && (
            <button type="button" onClick={() => stop(session.id)} className="min-h-8 rounded-full border border-border px-3 text-sm hover:bg-hover">
              Stop
            </button>
          )}
        </div>
        <div className="mt-3">
          <Row label="Model">
            <span className="block truncate font-mono text-[13px]" title={props.model?.id}>
              {props.model?.id ?? "None picked"}
            </span>
          </Row>
          <p className="mt-1 text-xs text-muted">{props.destination}</p>
        </div>
      </Section>

      <Section title="Permissions">
        <div className="flex flex-col gap-1" role="radiogroup" aria-label="Permissions">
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
                  <span className="block text-sm font-medium">{m.label}</span>
                  <span className="block text-xs text-muted">{m.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Project">
        <button
          type="button"
          onClick={() => void reveal(project)}
          title="Show in Finder"
          className="mb-2 flex w-full items-center gap-2 rounded-xl border border-border px-3 py-2 text-left hover:bg-hover"
        >
          <FolderIcon size={16} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 font-mono text-[13px] break-all">{displayPath(project.root)}</span>
          <span className="shrink-0 text-xs text-muted">Show in Finder</span>
        </button>
        <Row label="Sandbox">
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">
              {props.sandbox ? "On: commands write only in this folder" : props.canSandbox ? "Off: commands run as you" : "Not on this system: commands run as you"}
            </span>
            {props.canSandbox && <Switch on={props.sandbox} onChange={props.onSandbox} label="Sandbox for commands" />}
          </span>
        </Row>
        <Row label="Network">
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">{project.network ? "Commands can reach the internet" : "Off for commands"}</span>
            <Switch on={project.network} onChange={props.onNetwork} label="Network for commands" disabled={!props.sandbox} />
          </span>
        </Row>
        <Row label="Computer">
          <span className="flex items-center gap-3">
            <span className="flex-1 text-muted">
              {session.computer !== false ? "On: terminal and files outside the project, asked each time" : "Off: only this folder"}
            </span>
            <Switch on={session.computer !== false} onChange={(on) => setComputerAccess(session.id, on)} label="Computer access" />
          </span>
        </Row>
        <Row label="AGENTS.md">{instructions === null ? "…" : instructions === "yes" ? "Found: read before every task" : "None at the root"}</Row>
        <Row label="Git">{repo === null ? "…" : repo ? "A git repository" : "Not a git repository"}</Row>
        <Row label="Hooks">
          <HooksSummary hooks={hooks} onForget={() => void untrustHooks(project.id).then(() => loadHooks(project.id).then(setHooks, () => setHooks(null)))} />
        </Row>
        <Row label="MCP servers">
          <McpSummary list={mcp} projectId={project.id} onForget={() => void untrustMcp(project.id).then(reloadMcp)} onRestart={() => void restartMcp(project.id)} onReload={() => void reloadMcp()} />
        </Row>
      </Section>

      <Section title="Session">
        <label className="mb-2 block">
          <span className="sr-only">Session name</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => renameSession(session.id, title)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="min-h-9 w-full rounded-lg border border-border bg-transparent px-3 text-sm outline-none focus:border-foreground/40"
          />
        </label>
        <Row label="Started">{stats.startedAt ? ago(stats.startedAt) : "Not yet"}</Row>
        <Row label="Messages">{stats.turns}</Row>
        <Row label="Tool calls">
          {stats.toolCalls}
          {stats.toolCalls > 0 && (
            <span className="text-muted">
              {" "}
              · {stats.reads} reads, {stats.edits} edits
            </span>
          )}
        </Row>
        <Row label="Files saved">{stats.filesChanged}</Row>
        <Row label="Commands">
          {stats.commands}
          {stats.failedCommands > 0 && <span className="text-danger"> · {stats.failedCommands} failed</span>}
        </Row>
        {stats.subagents > 0 && <Row label="Subagents">{stats.subagents}</Row>}
        {stats.errors > 0 && (
          <Row label="Errors">
            <span className="text-danger">{stats.errors}</span>
          </Row>
        )}
        {stats.usage.input + stats.usage.output > 0 && (
          <Row label="Tokens used">
            <span className="tabular-nums">
              {stats.usage.input.toLocaleString()} in · {stats.usage.output.toLocaleString()} out
              {stats.usage.cached > 0 && <span className="text-muted"> · {Math.round((stats.usage.cached / stats.usage.input) * 100)}% from cache</span>}
            </span>
          </Row>
        )}
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-xs text-muted">
            <span>Context</span>
            <span className="tabular-nums">
              about {stats.tokens.toLocaleString()}
              {props.contextTokens ? ` of ${props.contextTokens.toLocaleString()} tokens` : " tokens"}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-border">
            <div className={`h-full rounded-full ${share > 0.85 ? "bg-danger" : "bg-accent"}`} style={{ width: `${Math.max(2, share * 100)}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted">When it fills, the oldest tool output is shortened first.</p>
        </div>
      </Section>

      {session.todos.length > 0 && (
        <Section title="Task list">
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

      <Section title="Checkpoints">
        {checkpoints.length ? (
          <ul className="flex flex-col">
            {checkpoints
              .slice()
              .reverse()
              .map((c) => (
                <li key={c.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <button type="button" onClick={() => props.onJump(c.id)} className="min-w-0 flex-1 truncate text-left hover:underline" title={`Show “${c.label}” in the conversation`}>
                    {c.label}
                  </button>
                  <span className="shrink-0 text-xs text-muted">{ago(c.at)}</span>
                  <RewindMenu hasCheckpoint disabled={props.running} onRewind={(restore) => props.onRewind(c.id, restore)} />
                </li>
              ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Each message saves one, so you can go back.</p>
        )}
      </Section>

      <Section title="Command rules">
        <RuleList projectId={project.id} kind="allow" />
        <RuleList projectId={project.id} kind="deny" />
      </Section>

      <PluginSections projectId={project.id} />

      <div className="px-4 py-4">
        <button
          type="button"
          onClick={() => {
            if (!window.confirm(`Delete “${session.title}”? Its changes to files stay.`)) return;
            deleteSession(session.id);
            props.onDeleted();
          }}
          className="flex min-h-9 items-center gap-2 rounded-full px-3 text-sm text-danger hover:bg-hover"
        >
          <TrashIcon size={14} /> Delete session
        </button>
      </div>
    </div>
  );
}

/**
 * Plugins (docs/product/desktop.md#plugins): the panels turned-on plugins add here, and this project's own plugins
 * with whether each is on. Yours are managed in Settings → Code.
 */
function PluginSections({ projectId }: { projectId: string }) {
  const { plugins, approve, forget } = usePlugins(projectId);
  const panels = (plugins ?? []).flatMap((p) => (p.slots ?? []).flatMap((sl) => (sl.slot === "inspector" ? [{ key: `${p.id}/${sl.title}`, title: sl.title, markdown: sl.markdown }] : [])));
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
      {own.length > 0 && (
        <Section title="Project plugins">
          <ul className="flex flex-col gap-1.5 text-sm">
            {own.map((p) => (
              <li key={p.id} className="flex flex-col">
                <span className="font-medium">{p.name}</span>
                <span className={`text-xs ${p.error ? "text-danger" : "text-muted"}`}>{p.error ? `Can't be used: ${p.error}` : p.approved ? "On" : "Not turned on"}</span>
                {p.approved && (
                  <button type="button" onClick={() => void forget(p.id)} className={link}>
                    Turn off
                  </button>
                )}
              </li>
            ))}
          </ul>
          {own.some((p) => !p.approved && !p.error) && (
            <button type="button" onClick={() => void approve()} className={`${link} mt-2`}>
              Review and turn on…
            </button>
          )}
        </Section>
      )}
    </>
  );
}

/** MCP servers (docs/product/desktop.md#mcp-servers): yours, and the project's with whether you approved them. */
function McpSummary({ list, projectId, onForget, onRestart, onReload }: { list: McpServerList | null; projectId: string; onForget: () => void; onRestart: () => void; onReload: () => void }) {
  if (!list) return <>…</>;
  // Remote servers that ask for a sign-in, yours and (once approved) the project's.
  const signIns = [...list.user, ...(list.project?.trusted ? list.project.servers : [])].filter((s) => s.type === "http" && (s.needsSignIn || s.signedIn));
  const own = list.user.map((s) => s.name);
  const p = list.project;
  const link = "self-start text-xs text-muted underline hover:text-foreground";
  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted">
        {own.length ? `Yours: ${own.join(", ")}` : "None of yours (Settings → Code)"}
        {p?.error ? "" : p ? `; ${p.servers.length} in the project (.neuralgtr/mcp.json, .mcp.json), ${p.trusted ? "approved" : "asked about before they start"}` : ""}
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
            Restart servers
          </button>
        )}
        {p?.trusted && (
          <button type="button" onClick={onForget} className={link}>
            Ask again before they start
          </button>
        )}
      </span>
    </span>
  );
}

function HooksSummary({ hooks, onForget }: { hooks: HookList | null; onForget: () => void }) {
  if (!hooks) return <>…</>;
  const own = hooks.user.length ? `${hooks.user.length} of yours` : "";
  const p = hooks.project;
  if (!p) return <>{own ? `${own} (Settings → Code)` : "None"}</>;
  if (p.error) return <span className="text-danger">.neuralgtr/hooks.json: {p.error}</span>;
  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted">
        {p.hooks.length} in .neuralgtr/hooks.json, {p.trusted ? "approved" : "asked about before they first run"}
        {own ? `; ${own}` : ""}
      </span>
      {p.hooks.map((h, i) => (
        <code key={i} className="block truncate text-[12px]" title={h.command}>
          {h.event}: {h.command}
        </code>
      ))}
      {p.trusted && (
        <button type="button" onClick={onForget} className="self-start text-xs text-muted underline hover:text-foreground">
          Ask again before they run
        </button>
      )}
    </span>
  );
}
