/**
 * What is said while a reply hasn't started, for the native app (commands.ts; docs/product/desktop-core.md#the-chats):
 * the web app's own stages (lib/chat/wait-status.ts) with when each begins, so a client only follows its clock.
 */

import type { Workspace } from "@/hooks/use-workspace";
import { modelWarm, waitSteps, type WaitContext, type WaitStep } from "@/lib/chat/wait-status";
import { waitLabel } from "@/lib/models/anywhere";
import { isLocalLabel, localReady } from "@/lib/models/local-label";

import type { Command } from "./commands";
import { bool, object, text, within } from "./fields";
import type { WaitView } from "./protocol";

/** Whether a chat had an answer from it a moment ago. */
const answered = (provider?: string): boolean => (provider ? isLocalLabel(provider) && modelWarm(undefined, provider) : modelWarm());

/** The app knows whether a local model is loaded, whoever used it last; otherwise `warm` is what the asker knows. */
const stepsFor = (c: WaitContext): WaitStep[] => waitSteps({ ...c, warm: localReady(c.provider) ?? c.warm });

/** Whether the model was ready when the wait of this key began, as the page's line keeps it (components/chat/message-bubble.tsx). */
let began: { key: string; warm: boolean } | null = null;

export function waitView({ chat }: Workspace): WaitView | null {
  const messages = chat.active?.messages ?? [];
  const m = messages.at(-1);
  if (!chat.isStreaming || m?.role !== "assistant" || m.content || m.reasoning) return null;
  // A web search shows its own progress; the wait for the model is timed from its end.
  const searching = m.search?.status === "searching" || m.search?.status === "reading";
  const key = `${m.id} ${searching ? "search" : "model"}`;
  const provider = waitLabel(chat.models.find((x) => x.id === (m.replyModel ?? chat.settings.model)));
  if (began?.key !== key) began = { key, warm: answered(provider) };
  const files = !!messages.findLast((x) => x.role === "user" && !x.codeRun)?.attachments?.length;
  return { key, ...(m.retry ? { retry: m.retry } : {}), steps: searching ? [] : stepsFor({ provider, warm: began.warm, files, reading: m.reading }) };
}

export const waitCommands = {
  /** The stages of a wait in a Code session, asked as it begins. `provider` is the model's label, none for our own servers. */
  "wait.steps": (a) => {
    const reading = a.reading === undefined ? undefined : object(a.reading, "reading");
    const provider = a.provider === undefined ? undefined : text(a.provider, "provider", 400);
    return stepsFor({
      provider,
      warm: (a.warm !== undefined && bool(a.warm, "warm")) || answered(provider),
      files: a.files !== undefined && bool(a.files, "files"),
      reading: reading && { done: within(reading.done, "done", 0, 1e9), total: within(reading.total, "total", 1, 1e9) },
    });
  },
} satisfies Record<string, Command>;
