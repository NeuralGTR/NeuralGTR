"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useReducer, useRef } from "react";

import { streamChat, streamCompletion, type StreamHandlers } from "@/lib/chat/api-client";
import { SIDE_MAX_TOKENS, sideQuestionMessages, type SideHistory } from "@/lib/chat/side-question";
import { closedSide, sideTransition, type SideQuestion } from "@/lib/chat/side-question-machine";
import { identityBlock } from "@/lib/models/identity";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { ChatSettings } from "@/types/chat";

/** No first word or end after this long: the request is given up, so the panel can't wait forever. */
const SIDE_TIMEOUT_MS = 120_000;

/** Sends one side question and streams its answer to `handlers`; resolves when it ends. */
export type SideRequest = (quote: string, question: string, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>;

/**
 * A chat's side questions: the chat's model and options, without the chat's tools, search or Think (a quick answer).
 */
export function chatSideRequest(settings: ChatSettings, models: readonly ModelInfo[], history: SideHistory): SideRequest {
  return (quote, question, handlers, signal) => {
    const model = models.find((m) => m.id === settings.model) ?? settings.model;
    const body = sideQuestionMessages(identityBlock(model, "chat"), history, quote, question);
    const side: ChatSettings = { ...settings, webSearch: false, autoSearch: false, research: false, codeTool: false, readLinks: false, think: false };
    return streamChat(body, side, handlers, signal, { max_tokens: Math.min(settings.maxTokens, SIDE_MAX_TOKENS), tools: undefined });
  };
}

/** A Code session's side questions (docs/product/desktop.md#side-questions-in-code): the session's model, no tools. */
export function codeSideRequest(model: ModelInfo | string, history: SideHistory): SideRequest {
  return (quote, question, handlers, signal) => {
    const id = typeof model === "string" ? model : model.id;
    const messages = sideQuestionMessages(identityBlock(model, "code"), history, quote, question);
    return streamCompletion({ model: id, messages, max_tokens: SIDE_MAX_TOKENS, chat_template_kwargs: { enable_thinking: false } }, handlers, signal);
  };
}

/**
 * Side questions (docs/product/web.md#side-questions): asked in a panel about the chat or Code session (or a quoted
 * part of it) and answered by its model, without being added to it. The driver for side-question-machine.ts;
 * `request` sends the question, and a new `key` (another chat or session) closes the panel.
 */
export function useSideQuestion(request: SideRequest, key: string | null) {
  const t = useTranslations("chat.sideQuestionPanel");
  const [state, dispatch] = useReducer(sideTransition, closedSide as SideQuestion);
  const attempt = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  const open = useCallback(
    (quote: string) => {
      abort();
      dispatch({ type: "open", quote });
    },
    [abort],
  );
  const close = useCallback(() => {
    abort();
    dispatch({ type: "close" });
  }, [abort]);
  const stop = useCallback(() => {
    abort();
    dispatch({ type: "stop" });
  }, [abort]);
  const again = useCallback(() => dispatch({ type: "again" }), []);

  // Another chat or session: the panel was about the old one.
  useEffect(() => close(), [key, close]);
  useEffect(() => abort, [abort]);

  // Sends a question; the panel must already be open for it (or opened by an event dispatched just before).
  const start = useCallback(
    (quote: string, question: string) => {
      const id = ++attempt.current;
      // Claimed before the request starts, so a second Enter does nothing (web/AGENTS.md).
      dispatch({ type: "ask", attempt: id, question });
      abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      const timer = setTimeout(() => ctrl.abort("timeout"), SIDE_TIMEOUT_MS);
      request(
        quote,
        question,
        {
          onDelta: (text) => dispatch({ type: "delta", attempt: id, text }),
          onFinish: () => dispatch({ type: "done", attempt: id }),
        },
        ctrl.signal,
      )
        .then(() => dispatch({ type: "done", attempt: id }))
        .catch((e: unknown) => {
          if (ctrl.signal.aborted && ctrl.signal.reason !== "timeout") return; // stopped or closed: already a state
          const error = ctrl.signal.reason === "timeout" ? t("timedOut") : e instanceof Error ? e.message : String(e);
          dispatch({ type: "fail", attempt: id, error });
        })
        .finally(() => {
          clearTimeout(timer);
          if (controller.current === ctrl) controller.current = null;
        });
    },
    [request, abort, t],
  );

  const ask = useCallback(
    (question: string) => {
      if (state.status !== "open" && state.status !== "answered" && state.status !== "failed") return;
      if (!question.trim()) return;
      start(state.quote, question);
    },
    [state, start],
  );

  /** Opens the panel with no quote and asks at once (Code's `/btw question`); with no question it only opens. */
  const askNew = useCallback(
    (question: string) => {
      abort();
      dispatch({ type: "open", quote: "" });
      if (question.trim()) start("", question);
    },
    [abort, start],
  );

  return { state, open, close, stop, again, ask, askNew };
}
