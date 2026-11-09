"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { fetchModels, streamChat, type ModelInfo } from "@/lib/api-client";
import { messageText } from "@/lib/attachments";
import {
  createId,
  loadConversations,
  loadSettings,
  saveConversations,
  saveSettings,
  titleFrom,
} from "@/lib/conversation-store";
import type { Attachment, ChatMessage, ChatSettings, Conversation, FinishReason } from "@/types/chat";

function newConversation(): Conversation {
  return { id: createId(), title: "New chat", messages: [], updatedAt: Date.now() };
}

export function useChat() {
  // Persisted state is read from localStorage in lazy initializers. ChatApp only
  // mounts this hook on the client (see use-is-client.ts), so there is no
  // server/client hydration mismatch.
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const stored = loadConversations();
    return stored.length ? stored : [newConversation()];
  });
  const [activeId, setActiveId] = useState<string | null>(() => conversations[0]?.id ?? null);
  const [settings, setSettings] = useState<ChatSettings>(loadSettings);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [lastFinish, setLastFinish] = useState<FinishReason>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (conversations.length) saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const applyModels = useCallback((list: ModelInfo[]) => {
    setModels(list);
    setServerError(list.length ? null : "No model loaded on the server.");
    setSettings((s) => (!list.some((m) => m.id === s.model) && list[0] ? { ...s, model: list[0].id } : s));
  }, []);
  const applyModelsError = useCallback((e: unknown) => setServerError(e instanceof Error ? e.message : String(e)), []);

  const refreshModels = useCallback(
    () => fetchModels().then(applyModels, applyModelsError),
    [applyModels, applyModelsError],
  );

  // Ask the model server what it is serving once on mount.
  useEffect(() => {
    fetchModels().then(applyModels, applyModelsError);
  }, [applyModels, applyModelsError]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const updateConversation = useCallback((id: string, fn: (c: Conversation) => Conversation) => {
    setConversations((list) => list.map((c) => (c.id === id ? fn(c) : c)));
  }, []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    const conv = newConversation();
    setConversations((list) => [conv, ...list]);
    setActiveId(conv.id);
    setLastFinish(null);
  }, []);

  const deleteChat = useCallback(
    (id: string) => {
      setConversations((list) => {
        const rest = list.filter((c) => c.id !== id);
        const next = rest.length ? rest : [newConversation()];
        if (id === activeId) setActiveId(next[0].id);
        return next;
      });
    },
    [activeId],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      if (!active || isStreaming || (!text.trim() && !attachments.length)) return;
      const convId = active.id;
      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: text.trim(),
        ...(attachments.length ? { attachments } : {}),
      };
      const assistantMsg: ChatMessage = { id: createId(), role: "assistant", content: "" };
      const history = [...active.messages, userMsg];

      updateConversation(convId, (c) => ({
        ...c,
        title: c.messages.length ? c.title : titleFrom(text.trim() || attachments.map((a) => a.name).join(", ")),
        messages: [...history, assistantMsg],
        updatedAt: Date.now(),
      }));

      const payload = [
        ...(settings.systemPrompt.trim() ? [{ role: "system" as const, content: settings.systemPrompt.trim() }] : []),
        ...history.map((m) => ({ role: m.role, content: messageText(m) })),
      ];

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      setLastFinish(null);
      const appendToAssistant = (fn: (content: string) => string) =>
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === assistantMsg.id ? { ...m, content: fn(m.content) } : m)),
        }));

      try {
        await streamChat(
          payload,
          settings,
          {
            onDelta: (delta) => appendToAssistant((content) => content + delta),
            onFinish: setLastFinish,
          },
          controller.signal,
        );
        setServerError(null);
      } catch (e) {
        if (!controller.signal.aborted) {
          const message = e instanceof Error ? e.message : String(e);
          setServerError(message);
          appendToAssistant((content) => content || `⚠️ ${message}`);
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [active, settings, isStreaming, updateConversation],
  );

  return {
    conversations: [...conversations].sort((a, b) => b.updatedAt - a.updatedAt),
    active,
    activeId,
    setActiveId,
    settings,
    setSettings,
    models,
    serverError,
    refreshModels,
    isStreaming,
    lastFinish,
    send,
    stop,
    newChat,
    deleteChat,
  };
}
