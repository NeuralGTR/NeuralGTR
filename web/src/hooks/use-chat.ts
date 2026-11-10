"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { fetchModels, fetchTitle, streamChat, type ModelInfo, type Usage } from "@/lib/api-client";
import { messageText } from "@/lib/attachments";
import {
  createId,
  loadConversations,
  loadSettings,
  saveConversations,
  saveSettings,
  titleFrom,
} from "@/lib/conversation-store";
import type { Attachment, ChatMessage, ChatSettings, Conversation } from "@/types/chat";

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
    // Reuse an existing empty chat instead of piling up blank ones.
    const empty = conversations.find((c) => c.messages.length === 0);
    if (empty) {
      setActiveId(empty.id);
      return;
    }
    const conv = newConversation();
    setConversations((list) => [conv, ...list]);
    setActiveId(conv.id);
  }, [conversations]);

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

  const clearAll = useCallback(() => {
    abortRef.current?.abort();
    const conv = newConversation();
    setConversations([conv]);
    setActiveId(conv.id);
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  /**
   * Streams a reply into conversation `convId`. `history` ends with a user message
   * (a new reply is appended), or with an assistant message to continue (`resume`).
   */
  const complete = useCallback(
    async (convId: string, history: ChatMessage[], opts: { title?: string; resume?: boolean } = {}) => {
      const prev = opts.resume ? history[history.length - 1] : null;
      const target: ChatMessage = prev ?? { id: createId(), role: "assistant", content: "", createdAt: Date.now() };
      updateConversation(convId, (c) => ({
        ...c,
        ...(opts.title ? { title: opts.title } : {}),
        messages: prev ? history : [...history, target],
        updatedAt: Date.now(),
      }));

      const payload = [
        ...(settings.systemPrompt.trim() ? [{ role: "system" as const, content: settings.systemPrompt.trim() }] : []),
        ...history.map((m) => ({ role: m.role, content: messageText(m) })),
      ];

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === target.id ? fn(m) : m)),
        }));
      patch((m) => ({ ...m, finish: null, ...(prev ? {} : { search: undefined }) }));

      let first = 0;
      let chunks = 0;
      let reply = prev?.content ?? "";
      const finishStats = (usage: Usage | null) => {
        const tokens = usage?.completion_tokens ?? chunks;
        const ms = first ? performance.now() - first : 0;
        // A continued reply adds to the stats of the part before it.
        patch((m) => ({
          ...m,
          stats: tokens ? { tokens: tokens + (prev?.stats?.tokens ?? 0), ms: ms + (prev?.stats?.ms ?? 0) } : m.stats,
        }));
      };

      try {
        await streamChat(
          payload,
          settings,
          {
            onDelta: (delta) => {
              if (!first) first = performance.now();
              chunks += 1;
              reply += delta;
              patch((m) => ({ ...m, content: m.content + delta }));
            },
            onSearch: (search) => patch((m) => ({ ...m, search })),
            onFinish: (reason, usage) => {
              patch((m) => ({ ...m, finish: reason }));
              finishStats(usage);
            },
          },
          controller.signal,
        );
        setServerError(null);
      } catch (e) {
        if (controller.signal.aborted) {
          finishStats(null);
        } else {
          const message = e instanceof Error ? e.message : String(e);
          setServerError(message);
          patch((m) => ({ ...m, content: m.content || `⚠️ ${message}` }));
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
      return reply;
    },
    [settings, updateConversation],
  );

  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      if (!active || isStreaming || (!text.trim() && !attachments.length)) return;
      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: text.trim(),
        ...(attachments.length ? { attachments } : {}),
      };
      const title = active.messages.length
        ? undefined
        : titleFrom(text.trim() || attachments.map((a) => a.name).join(", "));
      const reply = await complete(active.id, [...active.messages, { ...userMsg, createdAt: Date.now() }], { title });
      // GTR names the chat from what it is about, after the first reply, or after a
      // later one when the chat opened with small talk (up to the third message).
      // The first words of the first message stay the title until then.
      const turn = active.messages.filter((m) => m.role === "user").length;
      if (!active.named && turn < 3 && reply.trim()) {
        const before = title ?? active.title;
        const named = await fetchTitle(settings.model, messageText(userMsg), reply);
        if (named) updateConversation(active.id, (c) => (c.title === before && !c.named ? { ...c, title: named, named: true } : c));
      }
    },
    [active, isStreaming, complete, settings.model, updateConversation],
  );

  /** Drops the last assistant reply and asks for a new one. */
  const regenerate = useCallback(async () => {
    if (!active || isStreaming) return;
    const lastUser = active.messages.findLastIndex((m) => m.role === "user");
    if (lastUser < 0) return;
    await complete(active.id, active.messages.slice(0, lastUser + 1));
  }, [active, isStreaming, complete]);

  /** Asks the model to keep writing the last reply (after it hit the max-token limit). */
  const continueReply = useCallback(async () => {
    const last = active?.messages[active.messages.length - 1];
    if (!active || isStreaming || last?.role !== "assistant" || !last.content) return;
    await complete(active.id, active.messages, { resume: true });
  }, [active, isStreaming, complete]);

  const renameChat = useCallback(
    (id: string, title: string) => {
      const t = title.trim().replace(/\s+/g, " ");
      if (t) updateConversation(id, (c) => ({ ...c, title: t.slice(0, 120), named: true }));
    },
    [updateConversation],
  );

  const togglePin = useCallback(
    (id: string) => updateConversation(id, (c) => ({ ...c, pinned: !c.pinned })),
    [updateConversation],
  );

  /** Adds chats from a backup, skipping ones already here (same id). Returns how many were added. */
  const importChats = useCallback(
    (incoming: Conversation[]) => {
      const known = new Set(conversations.map((c) => c.id));
      const fresh = incoming.filter((c) => !known.has(c.id));
      setConversations((list) => {
        const ids = new Set(list.map((c) => c.id));
        return [...list, ...fresh.filter((c) => !ids.has(c.id))];
      });
      return fresh.length;
    },
    [conversations],
  );

  /** Replaces a user message with new text, drops everything after it, and asks again. */
  const editMessage = useCallback(
    async (id: string, text: string) => {
      if (!active || isStreaming || !text.trim()) return;
      const i = active.messages.findIndex((m) => m.id === id && m.role === "user");
      if (i < 0) return;
      const edited = { ...active.messages[i], content: text.trim() };
      await complete(active.id, [...active.messages.slice(0, i), edited]);
    },
    [active, isStreaming, complete],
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
    send,
    regenerate,
    editMessage,
    continueReply,
    renameChat,
    togglePin,
    importChats,
    stop,
    newChat,
    deleteChat,
    clearAll,
  };
}
