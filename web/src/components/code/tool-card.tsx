"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useState } from "react";

import { diffLines, diffStats } from "@/lib/agent/diff";
import { toolEdits, type AgentItem } from "@/lib/agent/loop";
import { callInside, wouldRun } from "@/lib/agent/question";
import { REMOVED } from "@/lib/agent/session-export";
import type { SharedChange } from "@/lib/agent/session-share";
import { commandRule, describeCall } from "@/lib/agent/tools";
import { visible } from "@/lib/agent/visible";
import { lookupsState, lookupsSummary } from "@/lib/agent/transcript";
import { callForApp, type Approval } from "@/lib/agent/sessions";
import { isComputerTool } from "@/lib/desktop/computer";
import { openPreview } from "@/lib/visuals/preview";
import { ChevronDownIcon, EditIcon, FileIcon, ImageIcon, SearchIcon, SparkleIcon, TerminalIcon } from "@/components/ui/icons";

import { Markdown } from "@/components/chat/markdown";
import type { McpAppPlace } from "@/components/chat/mcp-app";

import { EditDiff, UnifiedDiff } from "./diff-view";
import { WholeText } from "./whole-text";

const McpApp = dynamic(() => import("@/components/chat/mcp-app").then((m) => m.McpApp), { ssr: false });

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

const ICON: Record<string, typeof FileIcon> = {
  read_file: FileIcon,
  list_dir: FileIcon,
  glob: SearchIcon,
  grep: SearchIcon,
  edit_file: EditIcon,
  write_file: EditIcon,
  apply_patch: EditIcon,
  run_command: TerminalIcon,
  task: SparkleIcon,
  run_terminal: TerminalIcon,
  read_computer_file: FileIcon,
  list_computer_dir: FileIcon,
  write_computer_file: EditIcon,
  multi_edit: EditIcon,
  move_file: EditIcon,
  delete_file: EditIcon,
  git_commit: TerminalIcon,
  git_branch: TerminalIcon,
  start_background: TerminalIcon,
  browser_eval: TerminalIcon,
  read_background: TerminalIcon,
  read_terminal: TerminalIcon,
  stop_background: TerminalIcon,
  web_search: SearchIcon,
  fetch_url: SearchIcon,
  ask_user: SparkleIcon,
};

/** What the approval row asks, per tool, and the status words of a call and a background subagent. */
function useToolWords() {
  const t = useTranslations("code.toolCard");
  const approvalQuestion = (name: string, isCommand: boolean): string => {
    if (isCommand || name === "start_background") return t("ask.command");
    if (name === "browser_eval") return t("ask.script");
    if (name === "write_file") return t("ask.writeFile");
    if (name === "delete_file") return t("ask.deleteFile");
    if (name === "move_file") return t("ask.moveFile");
    if (name === "git_commit") return t("ask.commit");
    if (name === "git_branch") return t("ask.branch");
    if (name === "generate_image") return t("ask.image");
    if (name === "generate_video") return t("ask.video");
    if (name === "task") return t("ask.task");
    return t("ask.edit");
  };
  const status: Partial<Record<ToolItem["status"], string>> = {
    waiting: t("status.waiting"),
    running: t("status.running"),
    error: t("status.failed"),
    denied: t("status.declined"),
    stopped: t("status.stopped"),
  };
  const background: Record<NonNullable<ToolItem["background"]>["status"], string> = {
    running: t("status.background"),
    done: t("status.ended"),
    error: t("status.failed"),
    stopped: t("status.stopped"),
  };
  return { approvalQuestion, status, background };
}

/**
 * One tool call in the transcript: a one-line summary that opens to its output. Edits show their diff
 * (open by default), commands their output, subagents (`task`) their steps and report. A call waiting for
 * the user's OK shows the approval buttons.
 */
export function ToolCard({
  item,
  onAnswer,
  onChoose,
  onSecret,
  changes,
  app,
}: {
  item: ToolItem;
  onAnswer?: (a: Approval) => void;
  /** Hands a typed secret to the process that runs commands, never to the session (docs/product/code.md#secrets). */
  onSecret?: (item: ToolItem, value: string) => Promise<void>;
  onChoose?: (answer: string) => void;
  /** A shared session's copy (docs/product/sharing.md#code-session-links): the files this call changed, in place of its edits. */
  changes?: SharedChange[];
  /** Where an MCP server's app runs its calls (docs/product/code.md#mcp-apps): the session the card is in. */
  app?: Pick<McpAppPlace, "project" | "say"> & { session: string };
}) {
  if (item.app && app)
    return (
      <div className="space-y-2">
        <ToolCardInner item={item} />
        <McpApp name={item.name} args={item.args} app={item.app} place={{ project: app.project, say: app.say, call: (tool, args) => callForApp(app.session, item.id, tool, args) }} />
      </div>
    );
  if (item.name === "ask_user" && item.status === "done") return <AskCard item={item} onChoose={onChoose} />;
  if (item.name === "request_secret" && item.status === "waiting" && onAnswer && onSecret) return <SecretCard item={item} onAnswer={onAnswer} onSecret={onSecret} />;
  if (item.artifact) return <ArtifactCard artifact={item.artifact} />;
  // A run_script call waiting for the user: the approval is for one call inside it, shown with that call's own card.
  const inner = callInside(item);
  if (inner)
    return (
      <div className="space-y-2">
        <ToolCardInner item={{ ...item, status: "running" }} />
        <ToolCardInner item={inner} onAnswer={onAnswer} />
      </div>
    );
  return <ToolCardInner item={item} onAnswer={onAnswer} changes={changes} />;
}

/** show_artifact (docs/product/code.md#artifacts): the file it shared, opened in the preview beside the session. */
function ArtifactCard({ artifact }: { artifact: NonNullable<ToolItem["artifact"]> }) {
  const t = useTranslations("code.toolCard");
  const open = () => openPreview({ lang: artifact.lang, code: artifact.content, title: artifact.title });
  return (
    <button type="button" onClick={open} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-border px-4 py-2.5 text-left hover:bg-hover">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface text-muted">
        <ImageIcon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{artifact.title}</span>
        <span className="block truncate font-mono text-xs text-muted">{artifact.path}</span>
      </span>
      <span className="shrink-0 text-sm text-muted">{t("open")}</span>
    </button>
  );
}

/** ask_user: the question, and its choices as buttons while it is the open question. */
function AskCard({ item, onChoose }: { item: ToolItem; onChoose?: (answer: string) => void }) {
  const t = useTranslations("code.toolCard");
  const choices = Array.isArray(item.args.choices) ? item.args.choices.map(String).filter(Boolean).slice(0, 6) : [];
  return (
    <div className="rounded-2xl border border-border p-4">
      <p className="text-[15px] leading-7">{String(item.args.question ?? "")}</p>
      {choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((c) => (
            <button
              key={c}
              type="button"
              disabled={!onChoose}
              onClick={() => onChoose?.(c)}
              className="min-h-10 rounded-full border border-border px-4 text-left text-sm enabled:hover:bg-hover disabled:opacity-60"
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {onChoose && <p className="mt-2 text-xs text-muted">{choices.length ? t("pickOneOrReply") : t("replyBelow")}</p>}
    </div>
  );
}

/** request_secret (docs/product/code.md#secrets): a masked box; what is typed goes to `onSecret` and is kept nowhere here. */
function SecretCard({ item, onAnswer, onSecret }: { item: ToolItem; onAnswer: (a: Approval) => void; onSecret: (item: ToolItem, value: string) => Promise<void> }) {
  const t = useTranslations("code.toolCard");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = String(item.args.name ?? "");
  const give = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSecret(item, value);
      setValue("");
      onAnswer("once");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-2xl border border-accent p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy) void give();
      }}
    >
      <div>
        <p className="text-[15px] leading-6 font-medium break-words">{t("secretAsk", { name })}</p>
        {!!item.args.reason && <p className="mt-1 text-sm leading-5 break-words text-muted">{String(item.args.reason)}</p>}
      </div>
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        aria-label={name}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={t("secretPlaceholder")}
        className="min-h-11 w-full rounded-xl border border-border bg-background px-3 font-mono text-base outline-none focus:border-accent sm:text-sm"
      />
      <p className="text-xs leading-4 text-muted">{t("secretHint")}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => onAnswer("deny")} className="min-h-10 rounded-full px-4 text-sm text-muted hover:bg-hover hover:text-foreground">
          {t("decline")}
        </button>
        <button type="submit" disabled={busy || !value.trim()} className="min-h-10 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50">
          {t("secretGive")}
        </button>
      </div>
    </form>
  );
}

function ToolCardInner({ item, onAnswer, changes }: { item: ToolItem; onAnswer?: (a: Approval) => void; changes?: SharedChange[] }) {
  const t = useTranslations("code.toolCard");
  const words = useToolWords();
  const edits = toolEdits(item);
  const shared = changes?.length ? changes : null;
  const isEdit = edits.length > 0 || !!shared?.some((c) => c.diff);
  const isCommand = item.name === "run_command" || item.name === "run_terminal";
  const [open, setOpen] = useState(isEdit || item.status === "waiting");
  const Icon = ICON[item.name] ?? FileIcon;
  const stats = edits.length
    ? edits.map((e) => diffStats(diffLines(e.before, e.after))).reduce((a, b) => ({ added: a.added + b.added, removed: a.removed + b.removed }))
    : shared
      ? shared.reduce((a, b) => ({ added: a.added + b.added, removed: a.removed + b.removed }), { added: 0, removed: 0 })
      : null;
  const bg = item.background;
  const failed = item.status === "error" || bg?.status === "error" || (isCommand && item.status === "done" && item.exitCode !== undefined && item.exitCode !== 0);
  const rule = isCommand && !item.onceOnly ? commandRule(String(item.args.command ?? "")) : null;
  const steps = item.sub?.filter((s): s is ToolItem => s.kind === "tool") ?? [];
  const asks = item.status === "waiting" ? wouldRun(item) : null;

  return (
    <div className={`overflow-hidden rounded-xl border ${item.status === "waiting" ? "border-accent" : "border-border"}`}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-hover"
        aria-expanded={open}
      >
        <Icon size={15} />
        <span className={`min-w-0 flex-1 truncate ${isCommand ? "font-mono text-[13px]" : ""}`}>{describeCall(item.name, item.args)}</span>
        {stats && (
          <span className="shrink-0 font-mono text-xs">
            <span className="text-[#16a34a]">+{stats.added}</span> <span className="text-danger">-{stats.removed}</span>
          </span>
        )}
        {item.sub && steps.length > 0 && (
          <span className="shrink-0 text-xs text-muted">
            {t("stepCount", { count: steps.length })}
          </span>
        )}
        {bg ? (
          <span className={`shrink-0 text-xs ${failed ? "text-danger" : "text-muted"}`}>{words.background[bg.status]}</span>
        ) : (words.status[item.status] || failed) && (
          <span className={`shrink-0 text-xs ${failed ? "text-danger" : "text-muted"}`}>
            {failed && item.status === "done"
              ? t("exit", { exitCode: String(item.exitCode ?? "") })
              : item.status === "running" && isComputerTool(item.name)
                ? t("askingYouInA")
                : words.status[item.status]}
          </span>
        )}
        <ChevronDownIcon size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-border bg-surface">
          {/* The line above is cut; what is asked about is seen whole. */}
          {item.status === "waiting" && asks === null && (
            <p className="px-3 py-2 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap">
              {typeof item.args.path === "string" ? visible(item.args.path) : describeCall(item.name, item.args)}
            </p>
          )}
          {item.status === "waiting" && item.edit === undefined && item.name !== "run_command" && item.args.content !== undefined && (
            <EditDiff before="" after={String(item.args.content)} maxLines={Infinity} path={typeof item.args.path === "string" ? item.args.path : undefined} />
          )}
          {item.status === "waiting" && item.name === "edit_file" && (
            <EditDiff before={String(item.args.old_string ?? "")} after={String(item.args.new_string ?? "")} maxLines={Infinity} />
          )}
          {item.status === "waiting" &&
            item.name === "multi_edit" &&
            Array.isArray(item.args.edits) &&
            item.args.edits.map((e: { old_string?: unknown; new_string?: unknown } | null, k) => (
              <div key={k} className="border-b border-border last:border-b-0">
                <EditDiff before={String(e?.old_string ?? "")} after={String(e?.new_string ?? "")} maxLines={Infinity} />
              </div>
            ))}
          {item.status === "waiting" && item.name === "apply_patch" && (
            <WholeText text={visible(String(item.args.patch ?? ""))} className="max-h-80 text-[12px] leading-5" />
          )}
          {item.status === "waiting" && item.name === "task" && (
            <p className="px-3 py-2 text-sm whitespace-pre-wrap">{visible(String(item.args.prompt ?? ""))}</p>
          )}
          {asks !== null && <WholeText text={asks} className="max-h-60 text-[12px] leading-5" />}
          {(item.name === "browser_eval" || item.name === "run_script") && item.status !== "waiting" && (
            <pre className="max-h-60 overflow-auto border-b border-border px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap">{String(item.args.script ?? "")}</pre>
          )}
          {item.sub && <SubagentSteps steps={steps} />}
          {item.image && (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL from the desktop app
            <img src={item.image} alt={t("picture")} className="max-h-80 w-full object-contain" />
          )}
          {shared && <SharedChanges changes={shared} />}
          {edits.length > 1 ? (
            edits.map((e) => (
              <div key={e.path} className="border-b border-border last:border-b-0">
                <p className="px-3 pt-2 font-mono text-xs text-muted">{visible(e.path)}</p>
                <EditDiff before={e.before} after={e.after} path={e.path} />
              </div>
            ))
          ) : edits.length ? (
            <EditDiff before={edits[0].before} after={edits[0].after} path={edits[0].path} />
          ) : item.sub && item.name !== "run_script" && (bg ? bg.report : item.output) && item.status === "done" ? (
            <div className="max-h-96 overflow-auto px-3 py-2 text-sm">
              <Markdown text={(bg ? bg.report : item.output) ?? ""} />
            </div>
          ) : shared ? null : item.output === REMOVED ? (
            <p className="px-3 py-2 text-xs text-muted">{t("outputNotShared")}</p>
          ) : item.output && item.status !== "waiting" ? (
            <pre className="max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-5 whitespace-pre-wrap text-muted">{item.output}</pre>
          ) : null}
        </div>
      )}
      {item.status === "waiting" && item.notice && (
        // What a plugin's permission hook said about this call (docs/product/code.md#plugins).
        <p className="border-t border-border px-3 py-2 text-sm whitespace-pre-wrap text-muted">{item.notice}</p>
      )}
      {item.status === "waiting" && onAnswer && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2.5">
          {/* On a phone the question has its own line, so its answers stay together. */}
          <span className="w-full text-sm sm:mr-auto sm:w-auto">{words.approvalQuestion(item.name, isCommand)}</span>
          <button type="button" onClick={() => onAnswer("deny")} className="min-h-11 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground sm:min-h-9">
            {t("decline")}
          </button>
          {((!isCommand && item.kind === "tool" && ["edit_file", "write_file", "multi_edit", "move_file"].includes(item.name)) || rule) && (
            <button
              type="button"
              onClick={() => onAnswer("always")}
              className="min-h-11 rounded-full border border-border px-3 text-sm hover:bg-hover sm:min-h-9"
              title={isCommand ? t("donTAskAgain", { rule: rule ?? "" }) : t("switchThisSessionTo")}
            >
              {isCommand ? t("alwaysAllow", { rule: rule ?? "" }) : t("allowAllEdits")}
            </button>
          )}
          <button type="button" onClick={() => onAnswer("once")} className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground sm:min-h-9">
            {isCommand || item.name === "start_background" || item.name === "browser_eval" ? t("run") : t("allow")}
          </button>
        </div>
      )}
    </div>
  );
}

/** A subagent's tool calls, one line each, above its report; `under`: the calls of a subagent it started, below that one's line. */
function SubagentSteps({ steps, under }: { steps: ToolItem[]; under?: true }) {
  const t = useTranslations("code.toolCard");
  const words = useToolWords();
  if (!steps.length) return <p className="px-3 py-2 text-xs text-muted">{t("starting")}</p>;
  return (
    <ul className={under ? "ml-1.5 border-l border-border pl-3" : "max-h-56 overflow-auto border-b border-border px-3 py-2"}>
      {steps.map((s) => {
        const Icon = ICON[s.name] ?? FileIcon;
        const inner = s.sub?.filter((x): x is ToolItem => x.kind === "tool") ?? [];
        return (
          <li key={s.id} className="text-xs text-muted">
            <div className="flex min-w-0 items-center gap-2 py-0.5">
              <Icon size={12} />
              <span className="min-w-0 flex-1 truncate">{describeCall(s.name, s.args)}</span>
              {s.status !== "done" && <span className={`shrink-0 ${s.status === "error" ? "text-danger" : ""}`}>{words.status[s.status]}</span>}
            </div>
            {inner.length > 0 && <SubagentSteps steps={inner} under />}
          </li>
        );
      })}
    </ul>
  );
}

/** A shared session's changes: each file with its line counts, and its changed lines when they were shared. */
function SharedChanges({ changes }: { changes: SharedChange[] }) {
  const t = useTranslations("code.toolCard");
  return (
    <>
      {changes.map((c, i) => (
        <div key={`${c.path}-${i}`} className="border-b border-border last:border-b-0">
          <p className="flex items-center gap-2 px-3 py-2 font-mono text-xs text-muted">
            <span className="min-w-0 flex-1 truncate">{c.path}</span>
            <span className="shrink-0">
              <span className="text-[#16a34a]">+{c.added}</span> <span className="text-danger">-{c.removed}</span>
            </span>
          </p>
          {c.diff !== undefined ? (
            <>
              <UnifiedDiff text={c.diff} />
              {c.cut && <p className="px-3 pb-2 text-xs text-muted">{t("sharedDiffCut")}</p>}
            </>
          ) : null}
        </div>
      ))}
    </>
  );
}

/**
 * Lookups and commands (reads, searches, listings, commands; lib/agent/transcript.ts), one or a run of them, as one quiet
 * line: "Ran 4 commands, read 3 files", a lone call's own line, or what the running one does; it opens to their cards.
 */
export function Lookups({ tools }: { tools: Extract<AgentItem, { kind: "tool" }>[] }) {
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
