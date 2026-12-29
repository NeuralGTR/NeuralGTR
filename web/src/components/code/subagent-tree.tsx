"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { AlertIcon, CheckIcon, ChevronDownIcon, ClockIcon, CloseIcon, StopIcon, UsersIcon } from "@/components/ui/icons";
import { stopSubagent, type CodeSession } from "@/lib/agent/sessions";
import { subagentNodes, workingCount, type SubagentNode, type SubagentState } from "@/lib/agent/subagent-view";

function StateIcon({ state }: { state: SubagentState }) {
  if (state === "working") return <span className="size-2.5 animate-pulse rounded-full bg-accent" />;
  if (state === "waiting") return <ClockIcon size={14} className="text-[#d97706]" />;
  if (state === "done") return <CheckIcon size={14} className="text-[#16a34a]" />;
  if (state === "failed") return <AlertIcon size={14} className="text-danger" />;
  return <CloseIcon size={14} className="text-muted" />;
}

/**
 * The session's subagents, live (docs/product/code.md#the-subagent-tree): who started whom, what each is doing, what it
 * used, and **Stop** for each one at work, which ends it and everything below it while the turn goes on.
 */
export function SubagentTree({ session }: { session: CodeSession }) {
  const nodes = subagentNodes(session.items);
  return <Level nodes={nodes} sessionId={session.id} />;
}

function Level({ nodes, sessionId, under }: { nodes: SubagentNode[]; sessionId: string; under?: true }) {
  return (
    <ul className={under ? "mt-1.5 ml-[7px] flex flex-col gap-2 border-l border-border pl-3" : "flex flex-col gap-2.5"}>
      {nodes.map((n) => (
        <Node key={n.id} node={n} sessionId={sessionId} />
      ))}
    </ul>
  );
}

function Node({ node, sessionId }: { node: SubagentNode; sessionId: string }) {
  const t = useTranslations("code.subagentTree");
  // Asked to stop: shown until the state from the host says it did.
  const [asked, setAsked] = useState<"no" | "stopping" | "failed">("no");
  const words: Record<SubagentState, string> = {
    waiting: t("state.waiting"),
    working: asked === "stopping" ? t("state.stopping") : (node.doing ?? t("state.thinking")),
    done: t("state.done"),
    failed: t("state.failed"),
    stopped: t("state.stopped"),
    declined: t("state.declined"),
  };
  const title = node.title || t("subagent");
  const working = node.state === "working";
  const stop = () => {
    setAsked("stopping");
    // False: it had just ended, which the next state shows.
    void stopSubagent(sessionId, node.id).catch(() => setAsked("failed"));
  };
  return (
    <li>
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center">
          <StateIcon state={node.state} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <span className="min-w-0 truncate" title={title}>
              {title}
            </span>
            {node.agent && <span className="shrink-0 rounded-full border border-border px-1.5 text-[11px] text-muted">{node.agent}</span>}
          </p>
          <p className={`truncate text-xs ${working ? "shimmer-text" : node.state === "failed" ? "text-danger" : "text-muted"}`}>{words[node.state]}</p>
          <p className="truncate text-xs text-muted">{t("note", { steps: node.steps, tokens: node.tokens, background: String(node.background) })}</p>
          {asked === "failed" && working && (
            <p role="alert" className="text-xs text-danger">
              {t("stopFailed")}
            </p>
          )}
        </div>
        {working && (
          <button
            type="button"
            onClick={stop}
            disabled={asked === "stopping"}
            aria-label={t("stopNamed", { title })}
            className="flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-border px-2.5 text-xs hover:bg-hover disabled:opacity-50 sm:min-h-7"
          >
            <StopIcon size={10} /> {t("stop")}
          </button>
        )}
      </div>
      {node.children.length > 0 && <Level nodes={node.children} sessionId={sessionId} under />}
    </li>
  );
}

/** Above the message box while subagents work: how many, opening to the tree. */
export function SubagentsBar({ session }: { session: CodeSession }) {
  const t = useTranslations("code.subagentTree");
  const [open, setOpen] = useState(false);
  const working = workingCount(subagentNodes(session.items));
  if (!working) return null;
  return (
    <div className="mb-2 rounded-xl border border-border text-sm">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-10 w-full items-center gap-2 px-3 py-2 text-left">
        <UsersIcon size={14} className="shrink-0 text-accent-ink" />
        <span className="shimmer-text min-w-0 flex-1 truncate">{t("working", { count: working })}</span>
        <ChevronDownIcon size={14} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="max-h-64 overflow-y-auto border-t border-border px-3 py-2.5">
          <SubagentTree session={session} />
        </div>
      )}
    </div>
  );
}
