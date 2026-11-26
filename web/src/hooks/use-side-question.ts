"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";

import { streamChat } from "@/lib/chat/api-client";
import { sideQuestionMessages } from "@/lib/chat/side-question";
import { closedSide, sideTransition, type SideQuestion } from "@/lib/chat/side-question-machine";
import { identityBlock } from "@/lib/models/identity";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { ChatMessage, ChatSettings } from "@/types/chat";

/** A side answer is short; past this it ends with the usual "stopped at the max length". */
const SIDE_MAX_TOKENS = 1500;
/** No first word or end after this long: the request is given up, so the panel can't wait forever. */
const SIDE_TIMEOUT_MS = 120_000;

/**
 * Side questions (docs/product/web.md#side-questions): asked in a panel about the chat (or a quoted part of a
 * reply) and answered by the chat's model, without being added to the chat. The driver for side-question-machine.ts.
 */
export function useSideQuestion(settings: ChatSettings, models: readonly ModelInfo[], messages: readonly ChatMessage[], chatId: string | null) {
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

  // Another chat: the panel was about the old one.
  useEffect(() => close(), [chatId, close]);
  useEffect(() => abort, [abort]);

  const ask = useCallback(
    (question: string) => {
      if (state.status !== "open" && state.status !== "answered" && state.status !== "failed") return;
      if (!question.trim()) return;
      const id = ++attempt.current;
      const quote = state.quote;
      // Claimed before the request starts, so a second Enter does nothing (web/AGENTS.md).
      dispatch({ type: "ask", attempt: id, question });
      abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      const timer = setTimeout(() => ctrl.abort("timeout"), SIDE_TIMEOUT_MS);
      const model = models.find((m) => m.id === settings.model) ?? settings.model;
      const body = sideQuestionMessages(identityBlock(model, "chat"), messages, quote, question);
      // The chat's model and options, without the chat's tools, search or Think: a quick answer.
      const side: ChatSettings = { ...settings, webSearch: false, autoSearch: false, research: false, codeTool: false, readLinks: false, think: false };
      streamChat(
        body,
        side,
        {
          onDelta: (text) => dispatch({ type: "delta", attempt: id, text }),
          onFinish: () => dispatch({ type: "done", attempt: id }),
        },
        ctrl.signal,
        { max_tokens: Math.min(settings.maxTokens, SIDE_MAX_TOKENS), tools: undefined },
      )
        .then(() => dispatch({ type: "done", attempt: id }))
        .catch((e: unknown) => {
          if (ctrl.signal.aborted && ctrl.signal.reason !== "timeout") return; // stopped or closed: already a state
          const error = ctrl.signal.reason === "timeout" ? "No answer after 2 minutes. Try again or pick another model." : e instanceof Error ? e.message : String(e);
          dispatch({ type: "fail", attempt: id, error });
        })
        .finally(() => {
          clearTimeout(timer);
          if (controller.current === ctrl) controller.current = null;
        });
    },
    [state, settings, models, messages, abort],
  );

  return { state, open, close, stop, again, ask };
}
