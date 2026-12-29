/**
 * Side questions about a Code session, for the native app (commands.ts; docs/product/code.md#side-questions-in-code): the web
 * app's own panel state (lib/chat/side-question-machine.ts) and request, in this thread, which reaches the models as chats
 * do. Neither the question nor the answer is added to the session.
 */

import { codeSideRequest, type SideRequest, type useSideQuestion } from "@/hooks/use-side-question";
import type { HostView } from "@/lib/agent/protocol";
import { sessionAsMessages } from "@/lib/agent/transcript";
import { quoteBlock } from "@/lib/chat/side-question";
import { codeCall } from "@/lib/desktop/desktop-bridge";
import type { ModelInfo } from "@/lib/chat/api-client";

import type { Command } from "./commands";
import { text } from "./fields";
import type { SideView } from "./protocol";

/** The session asked about, and the model that answers. */
export interface SideOf {
  session: string;
  model: string;
}

export type Side = ReturnType<typeof useSideQuestion> & { of: SideOf; about: (of: SideOf) => void };

/** Asks with the session as it is at that moment. */
export const sideRequest =
  ({ session, model }: SideOf, models: readonly ModelInfo[]): SideRequest =>
  async (quote, question, handlers, signal) => {
    const { sessions } = await codeCall<HostView>("agent:snapshot", {});
    if (signal.aborted) return;
    const history = Object.hasOwn(sessions, session) ? sessionAsMessages(sessions[session].items) : [];
    return codeSideRequest(models.find((m) => m.id === model) ?? model, history)(quote, question, handlers, signal);
  };

export function sideView({ state, of }: Pick<Side, "state" | "of">): SideView | null {
  if (state.status === "closed") return null;
  const question = state.status === "open" ? "" : state.question;
  return {
    session: of.session,
    status: state.status,
    quote: state.quote,
    question,
    answer: "answer" in state ? state.answer : "",
    stopped: state.status === "answered" && state.stopped,
    error: state.status === "failed" ? state.error : null,
    // What **Ask the agent** puts in the message field.
    message: `${state.quote ? quoteBlock(state.quote) : ""}${question}`,
  };
}

export const sideCommands = {
  /** Opens the panel about a session, or a `quote` of it, and asks at once when there is a question. */
  "side.open": (a, r) => {
    const side = r.side();
    side.about({ session: text(a.session, "session", 200), model: text(a.model, "model", 400) });
    side.open(a.quote === undefined ? "" : text(a.quote, "quote", 200_000));
    r.settle();
    if (a.question !== undefined) r.side().ask(text(a.question, "question", 200_000));
  },
  "side.ask": (a, r) => r.side().ask(text(a.question, "question", 200_000)),
  "side.stop": (_a, r) => r.side().stop(),
  /** Another question about the same. */
  "side.again": (_a, r) => r.side().again(),
  "side.close": (_a, r) => r.side().close(),
} satisfies Record<string, Command>;
