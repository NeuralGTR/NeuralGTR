/**
 * "Continue in Code" for the native app (commands.ts; docs/product/web.md#continue-in-code): the web app's own dialog
 * state (lib/agent/handoff-machine.ts), told as it is drawn, and what can be done in it. The window keeps the goal
 * while it is typed and gives it back with `handoff.start`, whose answer is the session to make.
 */

import type { useCodeHandoff, HandoffStart } from "@/hooks/use-code-handoff";
import { contextMessages, requestHandoff } from "@/lib/agent/handoff";
import { handoffBusy, handoffError } from "@/lib/agent/handoff-machine";
import { createId } from "@/lib/chat/conversation-store";
import { translator } from "@/lib/i18n/core";

import type { Command, Reach } from "./commands";
import { bool, text } from "./fields";
import type { HandoffView } from "./protocol";

/** The dialog, and what its last **Start** made. */
export type Handoff = ReturnType<typeof useCodeHandoff> & { made: { current: HandoffStart | null } };

export function handoffView({ state }: Pick<Handoff, "state">): HandoffView | null {
  if (state.status === "idle") return null;
  const t = translator("chat");
  const { kept } = contextMessages(state.req.chat);
  const error = handoffError(state);
  return {
    id: state.req.id,
    via: state.req.via,
    goal: state.goal,
    include: state.include,
    messages: kept.length,
    files: kept.reduce((n, m) => n + (m.attachments?.length ?? 0), 0),
    projects: state.status === "loading" ? null : state.projects.map(({ id, name, root }) => ({ id, name, root })),
    project: state.status === "loading" ? null : state.projectId,
    busy: handoffBusy(state),
    error: error === null ? null : error === "timeout" ? t("handoffDialog.timeout") : t("handoffDialog.failed", { error }),
  };
}

const does = (event: (a: Parameters<Command>[0]) => Parameters<Handoff["dispatch"]>[0]): Command => (a, r: Reach) => r.handoff().dispatch(event(a));

export const handoffCommands = {
  /** Opens it for a chat, from its menu. A chat somebody shared stays where it is. */
  "handoff.open": (a, { now }) => {
    const chat = now().chat.conversations.find((c) => c.id === text(a.id, "id", 100));
    if (!chat || chat.shared) return;
    // Its end is told by the state, so nobody waits for it here.
    void requestHandoff({ id: createId(), goal: "", chat: { title: chat.title, messages: chat.messages }, via: "menu" });
  },
  "handoff.include": does((a) => ({ type: "include", on: bool(a.on, "on") })),
  "handoff.project": does((a) => ({ type: "pick", projectId: text(a.id, "id", 200) })),
  /** Asks for a folder with the system's own picker, and picks what it opened. */
  "handoff.folder": does(() => ({ type: "add-folder" })),
  "handoff.cancel": (_a, r) => r.handoff().cancel(),
  /** Closes it and answers with the session to make; null while it can't start. */
  "handoff.start": (a, r) => {
    r.handoff().dispatch({ type: "edit", goal: text(a.goal, "goal", 200_000) });
    r.settle();
    const { made } = r.handoff();
    made.current = null;
    r.handoff().start();
    const go = made.current as HandoffStart | null;
    return go && { project: go.projectId, text: go.text, attachments: go.attachments };
  },
} satisfies Record<string, Command>;
