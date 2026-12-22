"use client";

import { useFormatter, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useEffect, useState, type KeyboardEvent, type ReactNode, useSyncExternalStore } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import {
  BookIcon,
  BulbIcon,
  CanvasIcon,
  ChevronDownIcon,
  EditIcon,
  FlagIcon,
  ForwardIcon,
  ImageIcon,
  RefreshIcon,
  SpeakerIcon,
  StopIcon,
  TerminalIcon,
  GlobeIcon,
  SparkleIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { canvasTitle, openCanvas } from "@/lib/chat/canvas";
import { getFullText } from "@/lib/chat/file-store";
import { toolRunsState, toolRunsSummary, type ToolRunMessage } from "@/lib/chat/tool-runs";
import { isMediaTool } from "@/lib/media/media";
import { formatCost, replyUsageNote } from "@/lib/chat/chat-usage";
import { linkCitations, stripCitations } from "@/lib/search/citations";
import type { ReadProgress } from "@/lib/chat/sse";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { sendChoice } from "@/lib/visuals/choices";
import { modelWarm, waitStage } from "@/lib/chat/wait-status";
import { isLocalLabel, localReady, onLocalStates } from "@/lib/models/local-label";
import type { ChatMessage, MemoryChange } from "@/types/chat";

import { AttachmentChip } from "./attachment-chip";
import { LongText, Quoted } from "./long-text";
import { Markdown } from "./markdown";
import type { McpAppPlace } from "./mcp-app";
import { SearchSources, SourceList } from "./search-sources";

interface MessageBubbleProps {
  message: ChatMessage;
  isStreaming: boolean;
  /** Last assistant reply: always shows its actions and offers Regenerate. */
  isLast: boolean;
  /** More of this reply's turn follows (a search, then the answer): its actions wait for the turn's last message. */
  step?: boolean;
  /**
   * On a turn's last reply, when the turn has more than one: all of its replies, first to last. The actions act on the
   * whole turn: its versions are the first reply's, and copy takes every part.
   */
  turn?: { parts: ChatMessage[]; onBranch: (to: number) => void };
  busy: boolean;
  onRegenerate: () => void;
  /** "Try with another model": the button and its menu, given the model that wrote this reply (chat-app.tsx). */
  modelMenu?: (writtenBy: string | undefined) => ReactNode;
  /** A model's name as the picker shows it, for telling a reply's versions apart. */
  modelName?: (id: string) => string;
  onContinue: () => void;
  onEdit: (text: string) => void;
  /** Show version `to` of this message (edited / regenerated versions). */
  onBranch: (to: number) => void;
  /** Read-aloud; omitted when the browser has no speech synthesis. */
  speech?: { speaking: boolean; toggle: () => void };
  /** Shared chats (docs/product/sharing.md): names on other people's messages, Report and Remove instead of Edit and Regenerate. */
  shared?: SharedBubble;
  /** The external provider this reply comes from (the wait line names it); unset for our own servers. */
  provider?: string;
  /** The message this reply answers has attachments (the wait line says files are being read). */
  files?: boolean;
  /** Show [n] citations and the source checks; off shows and copies the reply without them (Settings → Tools). */
  citations?: boolean;
}

export interface SharedBubble {
  /** This message was written by you (or answers your message). */
  mine: boolean;
  /** Its author's name, shown when it is someone else's. */
  author?: string;
  /** You can remove it for everyone (your own, or any as the owner). */
  canRemove: boolean;
  onReport: () => void;
  onRemove: () => void;
}


const actionBtn =
  "flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-40";

export function MessageBubble(props: MessageBubbleProps) {
  if (props.message.codeRun) return <CodeRunCard run={props.message.codeRun} />;
  return props.message.role === "user" ? <UserMessage {...props} /> : <AssistantMessage {...props} />;
}

/**
 * A run of tool calls (lib/chat/tool-runs.ts) as one quiet line: "Searched the web twice, read 3 pages", a lone call's
 * own line, or what the running one does; it opens to their cards.
 */
export function ToolRuns({ runs }: { runs: ToolRunMessage[] }) {
  const t = useTranslations("chat.messageBubble");
  const { failed, running } = toolRunsState(runs);
  const [open, setOpen] = useState(false);
  const tool = (runs.find((r) => r.codeRun.running) ?? runs[0]).codeRun.tool;
  const Icon = tool === "web_search" || tool === "fetch_url" ? GlobeIcon : tool === "remember" || tool === "forget" || tool === "recall" ? SparkleIcon : TerminalIcon;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-h-9 max-w-full items-center gap-2 rounded-lg px-1 text-left text-sm text-muted hover:text-foreground"
      >
        <Icon size={14} className="shrink-0" />
        <span className={`min-w-0 truncate ${running ? "shimmer-text" : ""}`}>{running ?? toolRunsSummary(runs)}</span>
        {failed > 0 && <span className="shrink-0 text-danger">{t("failed", { failed })}</span>}
        <ChevronDownIcon size={12} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-2 border-l border-border pl-3">
          {runs.map((r) => (
            <CodeRunCard key={r.id} run={r.codeRun} />
          ))}
        </div>
      )}
    </div>
  );
}

const McpApp = dynamic(() => import("./mcp-app").then((m) => m.McpApp), { ssr: false });

/** An MCP app in a chat (docs/product/code.md#mcp-apps): the desktop app asks about its calls, and a message it asks for goes out as the user's. */
const CHAT_PLACE = (name: string): McpAppPlace => ({ project: "@chats", call: (tool, args) => desktopCall("chat:mcp-app-call", { name, tool, args }), say: sendChoice });

/** Python GTR wrote and the browser ran, or a computer-access call the desktop app ran; the output went back to the model. */
function CodeRunCard({ run }: { run: NonNullable<ChatMessage["codeRun"]> }) {
  const t = useTranslations("chat.messageBubble");
  if (run.tool && run.app) {
    const { args, ...app } = run.app;
    return (
      <div className="flex flex-col gap-1">
        <ComputerRunCard run={run} />
        <McpApp name={run.tool} args={args} app={app} place={CHAT_PLACE(run.tool)} />
      </div>
    );
  }
  if (run.tool) return <ComputerRunCard run={run} />;
  return (
    <details className="group/run text-sm">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 py-1 text-muted select-none hover:text-foreground">
        <TerminalIcon size={14} className="shrink-0" />
        {run.running ? (
          <span className="animate-pulse">{t("runningPython")}</span>
        ) : (
          <span className={run.ok ? "" : "text-danger"}>{run.ok ? t("ranPython") : t("pythonFailed")}</span>
        )}
      </summary>
      <div className="mb-1 rounded-xl border border-border px-4 py-3">
        <pre className="overflow-x-auto font-mono text-xs leading-5 whitespace-pre-wrap">{run.code}</pre>
        {!run.running && (
          <pre
            className={`mt-2 overflow-x-auto border-t border-border pt-2 font-mono text-xs leading-5 whitespace-pre-wrap ${
              run.ok ? "" : "text-danger"
            }`}
          >
            {run.output || t("noOutput")}
          </pre>
        )}
      </div>
    </details>
  );
}

/**
 * A tool call other than Python (web, memory, computer access, screen control; docs/product/web.md#tools): one quiet
 * line that opens to its output. Closed even when it failed (the line says so): only a picture or video the model made
 * shows open, since that is the answer.
 */
function ComputerRunCard({ run }: { run: NonNullable<ChatMessage["codeRun"]> }) {
  const t = useTranslations("chat.messageBubble");
  const web = run.tool === "web_search" || run.tool === "fetch_url";
  const memory = run.tool === "remember" || run.tool === "forget" || run.tool === "recall";
  const media = !!run.tool && isMediaTool(run.tool);
  const Icon = web ? GlobeIcon : memory ? SparkleIcon : media ? ImageIcon : TerminalIcon;
  return (
    <details className={`group/run text-sm ${run.media ? "rounded-2xl border border-border" : ""}`} open={!!run.media}>
      <summary className={`flex min-h-8 cursor-pointer list-none items-center gap-2 py-1 text-muted select-none hover:text-foreground ${run.media ? "px-4" : ""}`}>
        <Icon size={14} className="shrink-0" />
        <span className={`min-w-0 flex-1 truncate ${run.tool === "run_terminal" ? "font-mono text-[13px]" : ""}`}>{run.code}</span>
        {run.running ? (
          <span className="shrink-0 animate-pulse text-xs">{web || memory || media || run.tool === "notify" ? t("working") : t("askingYou")}</span>
        ) : (
          !run.ok && <span className="shrink-0 text-xs text-danger">{t("failed2")}</span>
        )}
      </summary>
      <div className={run.media ? "" : "mb-1 overflow-hidden rounded-xl border border-border [&>:first-child]:border-t-0"}>
        {!run.running && run.image && (
          // eslint-disable-next-line @next/next/no-img-element -- a data URL from the desktop app
          <img src={run.image} alt={t("screenshot")} className="max-h-80 w-full border-t border-border object-contain" />
        )}
        {run.media && <MadeMedia media={run.media} alt={run.code} />}
        {!run.running && (
          <pre className={`max-h-80 overflow-auto border-t border-border px-4 py-3 font-mono text-xs leading-5 whitespace-pre-wrap ${run.ok ? "" : "text-danger"}`}>
            {run.output || t("noOutput")}
          </pre>
        )}
      </div>
    </details>
  );
}

/**
 * A picture or video generate_image / generate_video made (docs/product/web.md#image-and-video-generation), shown
 * open under its card. The file is kept in the browser that made it (lib/chat/file-store.ts), not in the chat, so a
 * synced copy of the chat on another device shows a note instead.
 */
function MadeMedia({ media, alt }: { media: NonNullable<NonNullable<ChatMessage["codeRun"]>["media"]>; alt: string }) {
  const t = useTranslations("chat.messageBubble");
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getFullText(media.id).then(
      (u) => live && setUrl(u),
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
  }, [media.id]);
  if (url === undefined) return null;
  if (!url) return <p className="border-t border-border px-4 py-3 text-xs text-muted">{t("theFileIsKept")}</p>;
  const name = `${alt.replace(/^Made an? \w+: /, "").replace(/[^\w -]+/g, "").trim().slice(0, 40) || "made"}.${media.kind === "image" ? url.slice(11, url.indexOf(";")).replace("jpeg", "jpg") : "mp4"}`;
  return (
    <div className="border-t border-border">
      {media.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data URL kept in this browser
        <img src={url} alt={alt} className="max-h-[32rem] w-full object-contain" />
      ) : (
        <video src={url} controls playsInline className="max-h-[32rem] w-full" />
      )}
      <a href={url} download={name} className="block px-4 py-2 text-xs text-muted hover:text-foreground">
        {t("download")}
      </a>
    </div>
  );
}

/** Report (other people's messages) and Remove (yours, or any as the owner) in a shared chat. */
function SharedActions({ shared }: { shared?: SharedBubble }) {
  const t = useTranslations("chat.messageBubble");
  if (!shared) return null;
  return (
    <>
      {!shared.mine && (
        <button type="button" onClick={shared.onReport} aria-label={t("reportMessage")} title={t("report")} className={actionBtn}>
          <FlagIcon size={15} />
        </button>
      )}
      {shared.canRemove && (
        <button
          type="button"
          onClick={() => {
            if (window.confirm(t("confirmRemove"))) shared.onRemove();
          }}
          aria-label={t("removeMessageForEveryone")}
          title={t("removeForEveryone")}
          className={actionBtn}
        >
          <TrashIcon size={15} />
        </button>
      )}
    </>
  );
}

/** The name above someone else's message in a shared chat. */
function AuthorLabel({ shared, align }: { shared?: SharedBubble; align: "start" | "end" }) {
  if (!shared || shared.mine || !shared.author) return null;
  return <span className={`label px-1 text-xs text-muted ${align === "end" ? "self-end" : ""}`}>{shared.author}</span>;
}

/** ‹ 2/3 ›: flips between the versions of an edited or regenerated message. */
function BranchSwitch({ message, busy, onBranch }: Pick<MessageBubbleProps, "message" | "busy" | "onBranch">) {
  const t = useTranslations("chat.messageBubble");
  const b = message.branches;
  if (!b || b.tails.length < 2) return null;
  const btn = "flex h-7 w-6 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground disabled:opacity-30";
  return (
    <span className="flex items-center text-xs text-muted tabular-nums" aria-label={t("versions")}>
      <button type="button" className={btn} disabled={busy || b.index === 0} onClick={() => onBranch(b.index - 1)} aria-label={t("previousVersion")}>
        <ChevronDownIcon size={14} className="rotate-90" />
      </button>
      {b.index + 1}/{b.tails.length}
      <button
        type="button"
        className={btn}
        disabled={busy || b.index === b.tails.length - 1}
        onClick={() => onBranch(b.index + 1)}
        aria-label={t("nextVersion")}
      >
        <ChevronDownIcon size={14} className="-rotate-90" />
      </button>
    </span>
  );
}

/** The model's reasoning (Think mode): folded, also while it streams, until the person opens it. */
function Reasoning({ text, active }: { text: string; active: boolean }) {
  const t = useTranslations("chat.messageBubble");
  return (
    <details className="group/think mb-1">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-sm text-muted select-none hover:text-foreground">
        <BulbIcon size={15} />
        <span className={active ? "animate-pulse" : ""}>{active ? t("thinking") : t("thoughtItThrough")}</span>
        <ChevronDownIcon size={14} className="transition-transform group-open/think:rotate-180" />
      </summary>
      <div className="mt-2 rounded-2xl bg-surface px-4 py-3 text-sm leading-6 whitespace-pre-wrap text-muted">{text.trim()}</div>
    </details>
  );
}

function UserMessage({ message, busy, onEdit, onBranch, shared }: MessageBubbleProps) {
  const format = useFormatter();
  const when = (at?: number) => (at ? format.dateTime(at, "full") : undefined);
  const t = useTranslations("chat.messageBubble");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  const save = () => {
    if (!draft.trim()) return;
    setEditing(false);
    onEdit(draft);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault(); // only cancels the edit, doesn't also stop a reply
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <div className="flex justify-end">
        <div className="w-full rounded-2xl border border-border bg-background p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
            aria-label={t("editMessage")}
            className="field-sizing-content max-h-72 min-h-12 w-full resize-none bg-transparent px-2 py-1 text-[16px] leading-7 outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full px-3.5 py-1.5 text-sm font-medium hover:bg-hover"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!draft.trim() || busy}
              className="rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-foreground disabled:opacity-40"
            >
              {t("send")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <AuthorLabel shared={shared} align="end" />
      {message.steer && <span className="px-1 text-xs text-muted">{t("sentWhileItWorked")}</span>}
      {message.scheduled && <span className="px-1 text-xs text-muted">{t("scheduled")}</span>}
      {!!message.attachments?.length && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {message.attachments.map((a) => (
            <AttachmentChip key={a.id} attachment={a} />
          ))}
        </div>
      )}
      {message.content && <UserText text={message.content} pictures={message.attachments?.filter((a) => a.kind === "image").map((a) => a.name)} title={when(message.createdAt)} />}
      <div
        className={`flex items-center gap-0.5 transition-opacity ${
          message.branches && message.branches.tails.length > 1
            ? ""
            : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
        }`}
      >
        <BranchSwitch message={message} busy={busy} onBranch={onBranch} />
        {message.content && <CopyButton text={message.content} className={actionBtn} />}
        {shared ? (
          <SharedActions shared={shared} />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
            disabled={busy}
            aria-label={t("editMessage")}
            title={t("edit")}
            className={actionBtn}
          >
            <EditIcon size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Your own message; a long one (a pasted document, a log) folds to its first lines with Show more
 * (docs/product/web.md#long-messages). The whole text is still what the model reads and what Copy copies.
 */
function UserText({ text, title, pictures }: { text: string; title?: string; pictures?: string[] }) {
  return (
    <div title={title} className="flex max-w-[85%] flex-col items-end gap-1">
      <LongText text={text} className="rounded-3xl bg-accent-soft px-5 py-2.5 text-[16px] leading-7 break-words whitespace-pre-wrap">
        <Quoted text={text} pictures={pictures} />
      </LongText>
    </div>
  );
}

/** The documents of your knowledge bases a reply was given passages from. */
function KnowledgeNote({ documents }: { documents: string[] }) {
  const t = useTranslations("chat.messageBubble");
  return (
    <details className="group/kb mb-1 text-sm text-muted">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 select-none hover:text-foreground">
        <BookIcon size={15} /> {t("knowledgeRead", { count: documents.length })}
        <ChevronDownIcon size={14} className="transition-transform group-open/kb:rotate-180" />
      </summary>
      <ul className="mt-1.5 flex flex-col gap-1 border-l border-border pl-3 text-xs">
        {documents.map((d, i) => (
          <li key={i} className="truncate">
            {d}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** "Memory updated" under a reply: what GTR saved, changed or forgot (Settings -> Memory to manage). */
function MemoryNote({ changes }: { changes: MemoryChange[] }) {
  const t = useTranslations("chat.messageBubble");
  const verb = { added: "Saved", updated: "Updated", forgot: "Forgot" } as const;
  return (
    <details className="group/mem mt-1 text-xs text-muted">
      <summary data-tip="memory" className="inline-flex cursor-pointer list-none items-center gap-1 select-none hover:text-foreground">
        <BulbIcon size={13} /> {t("memoryUpdated")}
        <ChevronDownIcon size={12} className="transition-transform group-open/mem:rotate-180" />
      </summary>
      <ul className="mt-1.5 flex flex-col gap-1 border-l border-border pl-3">
        {changes.map((c, i) => (
          <li key={i}>
            <span className="font-medium text-foreground/80">{verb[c.kind]}:</span>{" "}
            <span className={c.kind === "forgot" ? "line-through" : ""}>{c.text}</span>
          </li>
        ))}
        <li className="text-muted/80">{t("manageInSettingsMemory")}</li>
      </ul>
    </details>
  );
}

function AssistantMessage({ message, isStreaming, isLast, step, turn, busy, onRegenerate, modelMenu, modelName, onContinue, onBranch, speech, shared, provider, files, citations }: MessageBubbleProps) {
  const format = useFormatter();
  const when = (at?: number) => (at ? format.dateTime(at, "full") : undefined);
  const t = useTranslations("chat.messageBubble");
  const sources = message.search?.sources ?? [];
  // What is shown and copied: with its [n] citations linked, or without them (the default).
  const shown = citations ? linkCitations(message.content, sources) : stripCitations(message.content, sources);
  const plain = (m: ChatMessage) => (citations ? m.content : stripCitations(m.content, m.search?.sources ?? []));
  const copied = turn ? turn.parts.map(plain).filter(Boolean).join("\n\n") : plain(message);
  // Versions of a turn of several replies live on its first one.
  const versions = turn?.parts[0].branches ? { message: turn.parts[0], onBranch: turn.onBranch } : { message, onBranch };
  // Which model wrote the version shown, once there is more than one to tell apart.
  const writer = message.stats?.model && (versions.message.branches?.tails.length ?? 0) > 1 ? modelName?.(message.stats.model) : undefined;
  const waiting = isStreaming && !message.content && !message.reasoning;
  const stats = message.stats;
  const perSecond = stats && stats.ms > 0 ? (stats.tokens / stats.ms) * 1000 : 0;
  return (
    <div className="group flex flex-col gap-1">
      {shared && !shared.mine && <AuthorLabel shared={{ ...shared, author: shared.author && `Answering ${shared.author}` }} align="start" />}
      {message.search && <SearchSources search={message.search} />}
      {!!message.knowledge?.length && <KnowledgeNote documents={message.knowledge} />}
      {message.reasoning && <Reasoning text={message.reasoning} active={isStreaming && !message.content} />}
      {waiting ? (
        // Three soft dots stand in for the reply until its first words arrive; a slow start says why.
        // Timed from the end of a web search, which shows its own progress above.
        <WaitLine
          key={message.search?.status === "searching" || message.search?.status === "reading" ? "search" : "model"}
          provider={provider}
          files={files}
          retry={message.retry}
          reading={message.reading}
          quiet={!message.retry && (message.search?.status === "searching" || message.search?.status === "reading")}
        />
      ) : message.content ? (
        <div>
          <Markdown text={shown} streaming={isStreaming} interactive={isLast && !busy && (!shared || shared.mine)} />
        </div>
      ) : isStreaming || message.toolCalls?.length ? null : (
        <p className="text-sm text-muted">
          {message.finish === "stopped" || message.search?.status === "stopped" ? t("youStoppedThisReply") : t("theModelSentAn")}
        </p>
      )}
      {!isStreaming && message.content && message.search?.sources?.length ? <SourceList content={message.content} search={message.search} checks={!!citations} /> : null}
      {!isStreaming && message.memory?.length ? <MemoryNote changes={message.memory} /> : null}
      {!isStreaming && isLast && message.finish === "length" && message.content && (!shared || shared.mine) && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>{t("stoppedAtTheMax")}</span>
          <button
            type="button"
            onClick={onContinue}
            disabled={busy}
            className="label inline-flex items-center gap-1 rounded-full border border-border px-3 py-1.5 text-foreground hover:bg-hover disabled:opacity-40"
          >
            {t("continue")} <ForwardIcon size={13} />
          </button>
        </div>
      )}
      {!isStreaming && !step && (
        <div
          className={`relative -ml-1.5 flex flex-wrap items-center gap-0.5 transition-opacity ${
            isLast || (versions.message.branches && versions.message.branches.tails.length > 1)
              ? ""
              : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
          }`}
        >
          <BranchSwitch message={versions.message} busy={busy} onBranch={versions.onBranch} />
          {copied && <CopyButton text={copied} className={actionBtn} />}
          {copied && (
            <button
              type="button"
              onClick={() => openCanvas({ title: canvasTitle(copied, "markdown"), language: "markdown", content: copied })}
              aria-label={t("editInCanvas")}
              title={t("editInCanvas")}
              className={actionBtn}
            >
              <CanvasIcon size={15} />
            </button>
          )}
          {speech && copied && (
            <button
              type="button"
              onClick={speech.toggle}
              aria-label={speech.speaking ? t("stopReading") : t("readAloud")}
              aria-pressed={speech.speaking}
              title={speech.speaking ? t("stopReading") : t("readAloud")}
              className={actionBtn}
            >
              {speech.speaking ? <StopIcon size={14} /> : <SpeakerIcon size={15} />}
            </button>
          )}
          <SharedActions shared={shared} />
          {isLast && !shared && (
            <button type="button" onClick={onRegenerate} disabled={busy} aria-label={t("regenerateReply")} title={t("regenerate")} className={actionBtn}>
              <RefreshIcon size={15} />
            </button>
          )}
          {isLast && !shared && !busy && modelMenu?.(message.stats?.model)}
          {writer && (
            <span className="label ml-1.5 max-w-44 truncate text-xs text-muted" title={message.stats?.model}>
              {writer}
            </span>
          )}
          {stats && stats.tokens > 0 && (
            <span className="label ml-auto text-muted tabular-nums" title={replyUsageNote(stats, when(message.createdAt))}>
              {stats.estimated ? "~" : ""}
              {t("tokens", { value: stats.tokens })}{perSecond ? t("tokS", { value: perSecond }) : ""}
              {stats.cost !== undefined ? ` · ${formatCost(stats.cost)}` : ""}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The dots, then (after a few seconds) what is going on: reading files, starting the GPU, ... (lib/chat/wait-status.ts).
 * Also used by NeuralGTR Code for a reply that hasn't started.
 */
export function WaitLine({ provider, files, quiet, retry, reading, warm: answered }: { provider?: string; files?: boolean; quiet: boolean; /** How much of the prompt a model on this computer has read. */ reading?: ReadProgress; /** The caller knows the model answered a moment ago (a Code session keeps its own record). */ warm?: boolean; /** Waiting to try again (lib/chat/api-client.ts): said instead of the stage. */ retry?: string }) {
  const tr = useTranslations("chat.messageBubble");
  const [start] = useState(() => Date.now());
  // Whether the model was ready when this reply was asked for: it answered a moment ago (our GPU on, a local one loaded).
  const [answeredLately] = useState(() => answered || (provider ? isLocalLabel(provider) && modelWarm(start, provider) : modelWarm(start)));
  // The desktop app knows whether a local model is loaded, whoever used it last (a chat, Code, another app).
  const ready = useSyncExternalStore(onLocalStates, () => localReady(provider), () => undefined);
  const warm = ready ?? answeredLately;
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (quiet) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [quiet]);
  const stage = retry ? { title: retry } : quiet ? null : waitStage(now - start, { provider, warm, files, reading });
  return (
    <div className="flex min-h-7 items-center gap-3" role="status" aria-live="polite" aria-label={stage?.title ?? tr("writing")}>
      <span className="flex items-center gap-1.5" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className="typing-dot" style={{ animationDelay: `${i * 0.15}s` }} />
        ))}
      </span>
      {stage && (
        <span key={stage.title} className="animate-fade-up flex min-w-0 flex-col">
          <span className="shimmer-text text-sm">{stage.title}</span>
          {stage.detail && <span className="text-xs text-muted">{stage.detail}</span>}
        </span>
      )}
    </div>
  );
}
