"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchMemoryOps,
  fetchModels,
  fetchTitle,
  RESEARCH_TOKENS,
  followReply,
  streamChat,
  summarize,
  THINK_TOKENS,
  type ModelInfo,
  type OutgoingMessage,
  type Usage,
} from "@/lib/chat/api-client";
import { useAccountSync } from "@/hooks/use-account-sync";
import { contextOverflow, documentBudget, estimateTokens, messageContent, messageText, shrinkFor, withFullTexts } from "@/lib/chat/attachments";
import { forkAt, forkBranches, switchBranch as switchTo } from "@/lib/chat/branches";
import { applyEdit, canvasContext, editPrompt, extractEdit, withVersion } from "@/lib/chat/canvas";
import { MAX_CODE_ROUNDS, codeToRun, toolArguments, toolCallCode } from "@/lib/chat/code-tool";
import {
  createId,
  DEFAULT_SETTINGS,
  loadConversations,
  withBlankChat,
  loadMemories,
  loadProjects,
  loadSettings,
  moveToProject,
  saveConversations,
  saveMemories,
  saveProjects,
  saveSettings,
  savePrivate,
  titleFrom,
} from "@/lib/chat/conversation-store";
import { browserLocality, fitHistory, localityBlock, summaryBlock, summaryPrompt, unsummarized } from "@/lib/chat/context";
import {
  applyMemoryOps,
  CHAT_RECALL_HINT,
  chatRecallBlock,
  FORGET_HINT,
  knownForWrite,
  markUsed,
  MEMORY_HINT,
  memoryBlock,
  memoriesFor,
  pruneMemories,
  recallChats,
  selectMemories,
} from "@/lib/chat/memory";
import { chooseModel } from "@/lib/models/model-choice";
import { onDeviceConnections } from "@/lib/models/device-providers";
import { helperModel, withCustomModels } from "@/lib/models/model-options";
import { runPython } from "@/lib/chat/python-runner";
import { answerKeyComment, answerKeyPrompt, unansweredQuestions } from "@/lib/visuals/quiz";
import { pruneFullTexts } from "@/lib/chat/file-store";
import { denseScores, fitDocumentsHybrid } from "@/lib/chat/retrieval";
import { VISUALS_MIN_CONTEXT, VISUALS_PROMPT, visualHint, visualRequest, visualSkipsSearch } from "@/lib/visuals/visuals";
import { markModelActive } from "@/lib/chat/wait-status";
import type {
  Attachment,
  Branches,
  Canvas,
  ChatMessage,
  ChatSettings,
  Conversation,
  Memory,
  MemoryCategory,
  Project,
  ToolCall,
} from "@/types/chat";

import { useSharedSync } from "./use-shared-sync";

/** A stored message as the model server receives it (OpenAI format, tool calls included). */
function outgoing(m: ChatMessage): OutgoingMessage {
  if (m.codeRun?.toolCallId) return { role: "tool", tool_call_id: m.codeRun.toolCallId, content: messageText(m) };
  if (m.role === "assistant" && m.toolCalls?.length)
    return {
      role: "assistant",
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: toolArguments(c.name, c.arguments) } })),
    };
  return { role: m.role, content: messageContent(m) };
}

/** Context window assumed when the server doesn't report one. */
const DEFAULT_CONTEXT = 32_768; // a model whose server doesn't report its context

function newConversation(projectId?: string): Conversation {
  return { id: createId(), title: "New chat", messages: [], updatedAt: Date.now(), ...(projectId ? { projectId } : {}) };
}

function newPrivateConversation(): Conversation {
  return { id: createId(), title: "Private chat", messages: [], updatedAt: Date.now(), private: true };
}

/** A message written while GTR was still replying; it is sent when the reply ends (or now, on request). */
export interface QueuedMessage {
  id: string;
  convId: string;
  text: string;
  attachments: Attachment[];
}

/**
 * In a shared chat the model sees who said what: each person's message starts with their name
 * (your unsent ones with `selfName`). Other messages are unchanged.
 */
export function withSpeakers(messages: ChatMessage[], selfName: string): ChatMessage[] {
  return messages.map((m) =>
    m.role === "user" && !m.codeRun && m.content ? { ...m, content: `${m.author?.name ?? selfName}: ${m.content}` } : m,
  );
}

/** The signed-in person, for shared chats (null for guests). */
export interface ChatIdentity {
  id: string;
  name: string;
}

export function useChat(me: ChatIdentity | null = null) {
  // Persisted state is read from localStorage in lazy initializers. ChatApp only
  // mounts this hook on the client (see use-is-client.ts), so there is no
  // server/client hydration mismatch.
  // A new page opens on a blank chat, not the last one you had open (lib/conversation-store.ts).
  const [start] = useState(() => withBlankChat(loadConversations(), () => newConversation()));
  const [conversations, setConversations] = useState<Conversation[]>(start.list);
  const [activeId, setActiveId] = useState<string | null>(start.openId);
  const [settings, setSettings] = useState<ChatSettings>(loadSettings);
  const [memories, setMemories] = useState<Memory[]>(loadMemories);
  // The latest memories for async work that outlives a render (applying GTR's changes after a reply).
  const memoriesRef = useRef(memories);
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  // Once per load: drop the kept full texts of files no saved chat or project has (lib/file-store.ts).
  const pruned = useRef(false);
  useEffect(() => {
    if (pruned.current) return;
    pruned.current = true;
    const keep = new Set([...conversations.flatMap((c) => c.messages), { attachments: projects.flatMap((p) => p.files ?? []) }].flatMap((m) => m.attachments?.map((a) => a.id) ?? []));
    void pruneFullTexts(keep);
  }, [conversations, projects]);
  const [listed, setModels] = useState<ModelInfo[]>([]);
  // The server's list plus models typed by hand in the picker.
  const models = useMemo(() => withCustomModels(listed, settings.customModels), [listed, settings.customModels]);
  const [serverError, setServerError] = useState<string | null>(null);
  // Replies run per chat: one keeps going when you open another chat (or a private one), and
  // each chat has its own stop. `streamingIds`: text (or a code run) is streaming into the chat;
  // `replyingIds`: a whole turn is running there (reply, code runs, the replies after them).
  const aborts = useRef(new Map<string, AbortController>());
  const [streamingIds, setStreamingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [replyingIds, setReplyingIds] = useState<ReadonlySet<string>>(() => new Set());
  // The same turns, for account sync (changes from other devices to these chats wait).
  const replyingRef = useRef(new Set<string>());
  const isStreaming = !!activeId && streamingIds.has(activeId);
  const replying = !!activeId && replyingIds.has(activeId);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const meName = me?.name || "Me";
  const toggleId = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  /** Starts streaming into `convId`: its stop button aborts the returned controller. */
  const beginStream = useCallback((convId: string) => {
    const controller = new AbortController();
    aborts.current.set(convId, controller);
    setStreamingIds((s) => toggleId(s, convId, true));
    return controller;
  }, []);
  const endStream = useCallback((convId: string, controller: AbortController) => {
    if (aborts.current.get(convId) !== controller) return;
    aborts.current.delete(convId);
    setStreamingIds((s) => toggleId(s, convId, false));
  }, []);
  const abortChat = useCallback((convId: string) => aborts.current.get(convId)?.abort(), []);
  const abortAll = useCallback(() => aborts.current.forEach((c) => c.abort()), []);

  /** A shared chat this browser can't reach any more was dropped: open a blank chat if it was the open one. */
  const onGone = useCallback((convId: string) => {
    const fresh = newConversation();
    setConversations((list) => (list.some((c) => c.id === convId) ? list : [fresh, ...list]));
    setActiveId((cur) => (cur === convId ? fresh.id : cur));
    setQueue((q) => q.filter((x) => x.convId !== convId));
  }, []);
  const sync = useSharedSync({ conversations, setConversations, activeId, onGone, meId: me?.id ?? null });

  useEffect(() => {
    if (conversations.length) saveConversations(conversations);
  }, [conversations]);

  // A private chat lasts until you leave it: once another chat is open, it is dropped
  // (and a reply still streaming into it is stopped). Replies in other chats keep going.
  useEffect(() => {
    setConversations((list) => {
      if (!list.some((c) => c.private && c.id !== activeId)) return list;
      for (const c of list) if (c.private && c.id !== activeId) aborts.current.get(c.id)?.abort();
      return list.filter((c) => !c.private || c.id === activeId);
    });
  }, [activeId]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    memoriesRef.current = memories;
    saveMemories(memories);
  }, [memories]);

  useEffect(() => {
    saveProjects(projects);
  }, [projects]);

  /** Another account signed in on this browser: its data comes from sync, the last one's is dropped. */
  const resetLocal = useCallback(() => {
    abortAll();
    const conv = newConversation();
    setConversations([conv]);
    setActiveId(conv.id);
    setProjects([]);
    setMemories([]);
    setSettings(DEFAULT_SETTINGS);
  }, [abortAll]);
  const accountSync = useAccountSync({
    meId: me?.id ?? null,
    data: { conversations, projects, memories, settings },
    setConversations,
    setProjects,
    setMemories,
    setSettings,
    resetLocal,
    replyingRef,
  });


  const deleteMemory = useCallback((id: string) => setMemories((list) => list.filter((m) => m.id !== id)), []);
  const clearMemories = useCallback(() => setMemories([]), []);
  /** A memory you add yourself in Settings (kept over GTR's own when there are too many). */
  const addMemory = useCallback((text: string, category: MemoryCategory, projectId?: string) => {
    const t = text.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!t) return;
    const now = Date.now();
    setMemories((list) =>
      pruneMemories([...list, { id: createId(), text: t, category, source: "manual", createdAt: now, updatedAt: now, ...(projectId ? { projectId } : {}) }]),
    );
  }, []);
  /** Edit, pin or rescope a memory. Editing the text makes it yours ("manual"). */
  const updateMemory = useCallback((id: string, patch: Partial<Pick<Memory, "text" | "category" | "pinned" | "projectId">>) => {
    setMemories((list) =>
      list.map((m) => {
        if (m.id !== id) return m;
        const next = { ...m, ...patch };
        if ("projectId" in patch && !patch.projectId) delete next.projectId;
        if (patch.text !== undefined) {
          const t = patch.text.replace(/\s+/g, " ").trim().slice(0, 300);
          if (!t || t === m.text) next.text = m.text;
          else Object.assign(next, { text: t, source: "manual", updatedAt: Date.now() });
        }
        return next;
      }),
    );
  }, []);

  // The first model list of this visit drops a research model saved from an earlier one (lib/model-choice.ts).
  const modelsLoaded = useRef(false);
  const applyModels = useCallback((list: ModelInfo[]) => {
    setModels(list);
    setServerError(list.length ? null : "No model loaded on the server.");
    const firstLoad = !modelsLoaded.current && list.length > 0;
    if (list.length) modelsLoaded.current = true;
    setSettings((s) => {
      const model = chooseModel(withCustomModels(list, s.customModels), s.model, firstLoad);
      return model === s.model ? s : { ...s, model };
    });
  }, []);
  const applyModelsError = useCallback((e: unknown) => setServerError(e instanceof Error ? e.message : String(e)), []);

  const refreshModels = useCallback(
    () => fetchModels().then(applyModels, applyModelsError),
    [applyModels, applyModelsError],
  );

  // Ask the model server what it is serving once on mount, and again when this device's provider
  // connections change (Settings → Models).
  useEffect(() => {
    fetchModels().then(applyModels, applyModelsError);
    return onDeviceConnections(() => void fetchModels().then(applyModels, applyModelsError));
  }, [applyModels, applyModelsError]);

  const active = conversations.find((c) => c.id === activeId) ?? null;
  // Titles, memory and summaries run on the helper model when one is set (Settings → Models).
  const helper = helperModel(
    settings.model,
    settings.helperModel,
    models.map((m) => m.id),
  );

  const updateConversation = useCallback((id: string, fn: (c: Conversation) => Conversation) => {
    setConversations((list) => list.map((c) => (c.id === id ? fn(c) : c)));
  }, []);

  // Background replies (lib/server/replies.ts): a reply still being written when this tab
  // opened (started in another tab, or before a reload) is followed here from its start.
  const followed = useRef(new Set<string>());
  useEffect(() => {
    for (const c of conversations) {
      const m = c.messages.at(-1);
      if (m?.role !== "assistant" || !m.replyId || followed.current.has(m.replyId) || aborts.current.has(c.id)) continue;
      const replyId = m.replyId;
      followed.current.add(replyId);
      const patch = (fn: (x: ChatMessage) => ChatMessage) =>
        updateConversation(c.id, (cv) => ({ ...cv, messages: cv.messages.map((x) => (x.id === m.id ? fn(x) : x)) }));
      const controller = beginStream(c.id);
      // The server sends the reply from its first word: start the message over.
      patch((x) => ({ ...x, content: "", reasoning: undefined }));
      void followReply(
        replyId,
        {
          onDelta: (d) => patch((x) => ({ ...x, content: x.content + d })),
          onReasoning: (d) => patch((x) => ({ ...x, reasoning: (x.reasoning ?? "") + d })),
          onSearch: (search) => patch((x) => ({ ...x, search })),
          onFinish: (reason, _usage, calls) => patch((x) => ({ ...x, finish: reason, ...(calls.length ? { toolCalls: calls } : {}) })),
        },
        controller.signal,
      )
        .then((found) => {
          if (!found)
            patch((x) => ({
              ...x,
              content: x.content || m.content || "⚠️ This reply was interrupted before it finished. Regenerate it to try again.",
            }));
        })
        .catch((e) => {
          if (!controller.signal.aborted) patch((x) => ({ ...x, content: x.content || `⚠️ ${e instanceof Error ? e.message : String(e)}` }));
        })
        .finally(() => {
          patch((x) => ({ ...x, replyId: undefined }));
          endStream(c.id, controller);
        });
    }
    // Only replies already running when the tab opens or a chat arrives; new ones stream here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations.length]);

  /** Opens a blank chat (in `projectId`'s project, if given). */
  const newChat = useCallback(
    (projectId?: string) => {
      // A reply still running in the open chat keeps going in the background.
      // Reuse an existing empty chat instead of piling up blank ones.
      const empty = conversations.find((c) => c.messages.length === 0 && !c.private);
      if (empty) {
        if (empty.projectId !== projectId) updateConversation(empty.id, (c) => ({ ...c, projectId }));
        setActiveId(empty.id);
        return;
      }
      const conv = newConversation(projectId);
      setConversations((list) => [conv, ...list]);
      setActiveId(conv.id);
    },
    [conversations, updateConversation],
  );

  /**
   * Turns private mode on (opens a new private chat) or off (back to a normal new chat;
   * the private chat is discarded).
   */
  const setPrivate = useCallback(
    (on: boolean) => {
      if (on) {
        const conv = newPrivateConversation();
        setConversations((list) => [conv, ...list]);
        setActiveId(conv.id);
      } else {
        newChat();
      }
    },
    [newChat],
  );

  /**
   * Keeps the open private chat as a normal chat: it is saved and listed from now on, and GTR
   * names it. Memory is not filled in from what was said while it was private.
   */
  const saveChat = useCallback(() => {
    if (!active?.private) return;
    const saved = savePrivate(active);
    updateConversation(active.id, (c) => ({ ...savePrivate(c), updatedAt: saved.updatedAt }));
    const first = active.messages.find((m) => m.role === "user" && !m.codeRun);
    const reply = active.messages.find((m) => m.role === "assistant" && m.content.trim());
    if (first && reply && !active.named) {
      void fetchTitle(helper, messageText(first), reply.content).then((named) => {
        if (named) updateConversation(active.id, (c) => (c.title === saved.title && !c.named ? { ...c, title: named, named: true } : c));
      });
    }
  }, [active, helper, updateConversation]);

  /** Creates or updates a project. */
  const saveProject = useCallback((project: Project) => {
    setProjects((list) => (list.some((p) => p.id === project.id) ? list.map((p) => (p.id === project.id ? project : p)) : [...list, project]));
  }, []);

  /** Deletes a project; its chats stay, outside any project. */
  const deleteProject = useCallback((id: string) => {
    setProjects((list) => list.filter((p) => p.id !== id));
    setConversations((list) => list.map((c) => (c.projectId === id ? { ...c, projectId: undefined } : c)));
  }, []);

  const deleteChat = useCallback(
    (id: string) => {
      abortChat(id);
      setConversations((list) => {
        const rest = list.filter((c) => c.id !== id);
        const next = rest.length ? rest : [newConversation()];
        if (id === activeId) setActiveId(next[0].id);
        return next;
      });
    },
    [activeId, abortChat],
  );

  const clearAll = useCallback(() => {
    abortAll();
    const conv = newConversation();
    setConversations([conv]);
    setActiveId(conv.id);
  }, [abortAll]);

  const stop = useCallback(() => {
    if (activeId) abortChat(activeId);
  }, [activeId, abortChat]);

  /**
   * Streams a reply into conversation `convId`. `history` ends with a user message
   * (a new reply is appended), or with an assistant message to continue (`resume`).
   */
  const complete = useCallback(
    async (
      convId: string,
      history: ChatMessage[],
      opts: { title?: string; resume?: boolean; noSearch?: boolean; branches?: Branches } = {},
    ): Promise<{ reply: string; history: ChatMessage[]; aborted: boolean; toolCalls: ToolCall[] }> => {
      const prev = opts.resume ? history[history.length - 1] : null;
      const target: ChatMessage = prev ?? {
        id: createId(),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        ...(opts.branches ? { branches: opts.branches } : {}),
      };
      updateConversation(convId, (c) => ({
        ...c,
        ...(opts.title ? { title: opts.title } : {}),
        messages: prev ? history : [...history, target],
        updatedAt: Date.now(),
      }));

      // Big documents (attachments and project files): keep the passages that answer the
      // latest question (about 60% of the context), by keywords and, with an embedding
      // server running, by meaning (lib/retrieval.ts).
      const conv = conversations.find((c) => c.id === convId);
      const project = projects.find((p) => p.id === conv?.projectId);
      const projectFiles: ChatMessage = { id: "project", role: "user", content: "", attachments: project?.files ?? [] };
      const context = models.find((m) => m.id === settings.model)?.context_length ?? DEFAULT_CONTEXT;
      // What the user typed, not the attached text: the files are what's being searched.
      const question = history.findLast((m) => m.role === "user" && !m.codeRun)?.content ?? "";
      // Everything sent, built for a share of the context for documents (`docScale`): built
      // again with less when the server says the request was too big (see the retry below).
      const prepare = async (docScale: number) => {
        const [files, ...fitted] = await fitDocumentsHybrid(
          await withFullTexts([projectFiles, ...history]),
          question,
          documentBudget(context, settings.maxTokens, docScale),
        );
        const shared = conv?.shared;
        // Memory (lib/memory.ts): pinned and identity facts plus the ones that match the recent
        // turns, about 8% of the context; everything when it all fits. Private and shared chats
        // neither use nor add to memory (it is one person's, and others would see it).
        let memoryText = "";
        let recalled = "";
        if (!conv?.private && !shared) {
          const recentText = history
            .filter((m) => m.role === "user" && !m.codeRun)
            .slice(-3)
            .map((m) => m.content)
            .join("\n");
          if (settings.memory) {
            const pool = memoriesFor(memories, conv?.projectId);
            const memBudget = Math.max(600, Math.min(3000, context * 4 * 0.08));
            const fits = pool.reduce((n, m) => n + m.text.length + 3, 0) <= memBudget;
            const dense = fits ? null : await denseScores(pool.map((m) => m.text), question).catch(() => null);
            const chosen = selectMemories(pool, `${question}\n${recentText}`, memBudget, dense);
            memoryText = memoryBlock(chosen);
            const ids = new Set(chosen.map((m) => m.id));
            if (ids.size && !opts.resume && docScale === 1) setMemories((list) => markUsed(list, ids));
          }
          // "Like we discussed last time": the best-matching passages from other saved chats.
          if (settings.chatRecall && CHAT_RECALL_HINT.test(question)) {
            recalled = chatRecallBlock(recallChats(conversations, question, Math.max(800, Math.min(4000, context * 4 * 0.1)), convId));
          }
        }
        const system = [
          settings.systemPrompt.trim(),
          // This model's own instructions (Settings → Models).
          settings.modelOptions[settings.model]?.systemPrompt?.trim() ?? "",
          // Today's date, the local time, time zone and where the user is (lib/context.ts).
          localityBlock(browserLocality(settings.location)),
          // Tables, charts, diagrams, quizzes (lib/visuals.ts); skipped for small-context models.
          settings.visuals && context >= VISUALS_MIN_CONTEXT ? VISUALS_PROMPT : "",
          shared
            ? `This is a group chat with ${shared.members} people. Each user message starts with the name of the person who sent it; answer the latest one and address people by name when it helps.`
            : "",
          project?.instructions.trim() ? `Project "${project.name}" instructions:\n${project.instructions.trim()}` : "",
          files.attachments?.length ? `Project files:\n\n${messageText(files)}` : "",
          conv?.canvas?.open ? canvasContext(conv.canvas) : "",
          // Private and shared chats neither use nor add to memory (it is one person's, and others would see it).
          recalled,
          memoryText,
        ]
          .filter(Boolean)
          .join("\n\n");

        // A chat longer than the model's context: the latest turns go as they are, the older
        // ones as a running summary kept on the conversation and updated as more turns overflow.
        const replyTokens =
          (settings.research ? Math.max(settings.maxTokens, RESEARCH_TOKENS) : settings.maxTokens) + (settings.think ? THINK_TOKENS : 0);
        // Search results are added to the last message on the server.
        const searchTokens = settings.research ? Math.min(16_000, context * 2) / 4 : settings.webSearch || settings.autoSearch ? 1200 : 0;
        const budget = context - replyTokens - searchTokens - estimateTokens(system) - 600;
        const { older, recent } = fitHistory(fitted, budget);
        let summary = conv?.summary;
        if (older.length) {
          const fresh = unsummarized(older, summary);
          if (fresh === null || fresh.length) {
            const text = await summarize(helper, summaryPrompt(fresh === null ? "" : (summary?.text ?? ""), fresh ?? older, !!shared));
            if (text) {
              summary = { text, upTo: older[older.length - 1].id };
              updateConversation(convId, (c) => ({ ...c, summary }));
            } else if (fresh === null) summary = undefined;
          }
        }
        const fullSystem = [system, older.length && summary ? summaryBlock(summary.text) : ""].filter(Boolean).join("\n\n");
        const payload = [
          ...(fullSystem ? [{ role: "system" as const, content: fullSystem }] : []),
          ...(shared ? withSpeakers(recent, meName) : recent).map(outgoing),
        ];
        // "Quiz me", "draw a diagram": a format hint on the latest message (lib/visuals.ts),
        // since small models follow one there far better than in the system prompt.
        const visual = settings.visuals && !settings.research ? visualRequest(question) : null;
        const lastOut = payload.at(-1);
        if (visual && lastOut?.role === "user" && !history.at(-1)?.codeRun) {
          const hint = visualHint(question);
          lastOut.content =
            typeof lastOut.content === "string"
              ? lastOut.content + hint
              : (lastOut.content ?? []).map((p, i, all) => (p.type === "text" && i === all.length - 1 ? { ...p, text: p.text + hint } : p));
        }
        // A quiz or flashcards need room: about 80 tokens a question.
        const visualTokens = visual === "quiz" || visual === "flashcards" ? 1500 : visual ? 800 : 0;
        const sendSettings = {
          ...settings,
          maxTokens: Math.max(settings.maxTokens, visualTokens),
          ...(opts.noSearch || (visualSkipsSearch(visual) && !settings.webSearch) ? { webSearch: false, autoSearch: false, research: false } : {}),
        };
        return { payload, sendSettings, visual };
      };
      let { payload, sendSettings, visual } = await prepare(1);

      const controller = beginStream(convId);
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === target.id ? fn(m) : m)),
        }));
      patch((m) => ({ ...m, finish: null, ...(prev ? {} : { search: undefined, reasoning: undefined }) }));

      let first = 0;
      let chunks = 0;
      // Our own model (not an external provider): its answers tell the wait line the GPU is on (lib/wait-status.ts).
      const ours = !models.find((m) => m.id === settings.model)?.provider;
      let reply = prev?.content ?? "";
      let toolCalls: ToolCall[] = [];
      const finishStats = (usage: Usage | null) => {
        const tokens = usage?.completion_tokens ?? chunks;
        const ms = first ? performance.now() - first : 0;
        // A continued reply adds to the stats of the part before it.
        patch((m) => ({
          ...m,
          stats: tokens
            ? {
                tokens: tokens + (prev?.stats?.tokens ?? 0),
                ms: ms + (prev?.stats?.ms ?? 0),
                // What the model read for this reply, when the server reports it (the context meter).
                ...(usage?.prompt_tokens ? { prompt: usage.prompt_tokens } : {}),
              }
            : m.stats,
        }));
      };

      try {
        // Documents are cut to fit by an estimate of tokens per character; text far denser than
        // that (a chat export) can still overflow. Then build it again with documents cut by
        // the overshoot the server reported, at most twice (lib/attachments.ts).
        for (let attempt = 0, docScale = 1; ; attempt++) {
          // The reply runs on the server to the end whatever happens to this tab; any tab can
          // follow it by this id until then (lib/server/replies.ts).
          const replyId = createId();
          followed.current.add(replyId);
          patch((m) => ({ ...m, replyId }));
          try {
            await streamChat(
              payload,
              sendSettings,
              {
                onReasoning: (delta) => {
                  if (!first) {
                    first = performance.now();
                    if (ours) markModelActive();
                  }
                  patch((m) => ({ ...m, reasoning: (m.reasoning ?? "") + delta }));
                },
                onDelta: (delta) => {
                  if (!first) {
                    first = performance.now();
                    if (ours) markModelActive();
                  }
                  chunks += 1;
                  reply += delta;
                  patch((m) => ({ ...m, content: m.content + delta }));
                },
                onSearch: (search) => patch((m) => ({ ...m, search })),
                onFinish: (reason, usage, calls) => {
                  if (ours) markModelActive();
                  toolCalls = calls;
                  patch((m) => ({ ...m, finish: reason, ...(calls.length ? { toolCalls: calls } : {}) }));
                  finishStats(usage);
                },
              },
              controller.signal,
              { reply_id: replyId },
            );
            break;
          } catch (e) {
            const over = attempt < 2 && !first && !controller.signal.aborted ? contextOverflow(e) : null;
            if (!over) throw e;
            docScale *= shrinkFor(over);
            ({ payload, sendSettings, visual } = await prepare(docScale));
          }
        }
        // A quiz whose questions came without answers: ask for an answer key (lib/quiz.ts)
        // while the reply still shows "Writing quiz…".
        if (visual === "quiz" && !controller.signal.aborted) {
          const missing = unansweredQuestions(reply);
          if (missing.length) {
            const out = await summarize(settings.model, answerKeyPrompt(missing));
            const key = out ? answerKeyComment(out, missing) : "";
            if (key) {
              reply += key;
              patch((m) => ({ ...m, content: m.content + key }));
            }
          }
        }
        setServerError(null);
      } catch (e) {
        if (controller.signal.aborted) {
          finishStats(null);
          // Stopped mid-search: don't leave "Searching…" / "reading pages…" behind.
          patch((m) =>
            m.search && (m.search.status === "searching" || m.search.status === "reading")
              ? { ...m, search: { ...m.search, status: "stopped" } }
              : m,
          );
        } else {
          const message = e instanceof Error ? e.message : String(e);
          // The error shows in the reply. Whether the server is offline is decided by
          // asking it again: a failed request (e.g. a 500 for a bad prompt) is not an outage.
          void refreshModels();
          patch((m) => ({ ...m, content: m.content || `⚠️ ${message}` }));
        }
      } finally {
        // Done here, so no other tab needs to follow it (an open one finishes on its own).
        patch((m) => ({ ...m, replyId: undefined }));
        endStream(convId, controller);
      }
      const base = prev ? history.slice(0, -1) : history;
      const final: ChatMessage = { ...target, content: reply, ...(toolCalls.length ? { toolCalls } : {}) };
      return { reply, history: [...base, final], aborted: controller.signal.aborted, toolCalls };
    },
    [settings, memories, models, projects, conversations, updateConversation, refreshModels, meName, helper, beginStream, endStream],
  );

  /**
   * `complete`, then the code tool: while the reply ends with Python to run, runs it in
   * the browser, adds the output as a message, and lets GTR answer with it.
   */
  const respond = useCallback(
    async (convId: string, history: ChatMessage[], opts: { title?: string; resume?: boolean; branches?: Branches } = {}) => {
      replyingRef.current.add(convId);
      setReplyingIds((s) => toggleId(s, convId, true));
      try {
        return await respondTurn(convId, history, opts);
      } finally {
        replyingRef.current.delete(convId);
        setReplyingIds((s) => toggleId(s, convId, false));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- respondTurn is defined right below and only uses these
    [complete, settings.codeTool, updateConversation],
  );

  const respondTurn = useCallback(
    async (convId: string, history: ChatMessage[], opts: { title?: string; resume?: boolean; branches?: Branches } = {}) => {
      let result = await complete(convId, history, opts);
      for (let round = 0; settings.codeTool && round < MAX_CODE_ROUNDS && !result.aborted; round++) {
        // A run_python tool call, or else a python block at the end of the reply.
        const call = result.toolCalls.find((c) => c.name === "run_python");
        const code = call ? toolCallCode(call.arguments) : codeToRun(result.reply);
        if (!code) break;
        const run: ChatMessage = {
          id: createId(),
          role: "user",
          content: "",
          codeRun: { code, output: "", ok: true, running: true, ...(call ? { toolCallId: call.id } : {}) },
          createdAt: Date.now(),
        };
        updateConversation(convId, (c) => ({ ...c, messages: [...c.messages, run], updatedAt: Date.now() }));
        const controller = beginStream(convId);
        const out = await runPython(code, controller.signal);
        endStream(convId, controller);
        const done: ChatMessage = { ...run, codeRun: { ...run.codeRun!, output: out.output, ok: out.ok, running: false } };
        updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === run.id ? done : m)) }));
        // Stopped, or Python is unavailable (nothing for GTR to read back).
        if (controller.signal.aborted || out.unavailable) break;
        result = await complete(convId, [...result.history, done], { noSearch: true });
      }
      return result.reply;
    },
    [complete, settings.codeTool, updateConversation, beginStream, endStream],
  );

  /** Sends a message now (the caller made sure no reply is running). */
  const deliver = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      if (!active || (!text.trim() && !attachments.length)) return undefined;
      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        content: text.trim(),
        ...(attachments.length ? { attachments } : {}),
      };
      const title = active.messages.length
        ? undefined
        : titleFrom(text.trim() || attachments.map((a) => a.name).join(", "));
      const reply = await respond(active.id, [...active.messages, { ...userMsg, createdAt: Date.now() }], { title });
      const said = messageText({ content: userMsg.content });
      if (settings.memory && !active.private && !active.shared && reply.trim() && MEMORY_HINT.test(said)) {
        // GTR proposes changes against the memories most related to the message; the app applies
        // them with guards and notes them under the reply ("Memory updated").
        const convId = active.id;
        const projectId = active.projectId;
        const known = knownForWrite(memoriesFor(memoriesRef.current, projectId), said);
        void fetchMemoryOps(
          helper,
          said,
          known.map((m) => m.text),
          reply,
        ).then((ops) => {
          if (!ops.length) return;
          const { memories: next, changes } = applyMemoryOps(memoriesRef.current, ops, known, {
            said,
            allowForget: FORGET_HINT.test(said),
            projectId,
            newId: createId,
          });
          if (!changes.length) return;
          memoriesRef.current = next;
          setMemories(next);
          updateConversation(convId, (c) => {
            const i = c.messages.findLastIndex((m) => m.role === "assistant" && !m.codeRun);
            if (i < 0) return c;
            const messages = [...c.messages];
            messages[i] = { ...messages[i], memory: [...(messages[i].memory ?? []), ...changes] };
            return { ...c, messages };
          });
        });
      }
      // GTR names the chat from what it is about, after the first reply, or after a
      // later one when the chat opened with small talk (up to the third message).
      // The first words of the first message stay the title until then.
      const turn = active.messages.filter((m) => m.role === "user" && !m.codeRun).length;
      if (!active.named && !active.private && !active.shared && turn < 3 && reply.trim()) {
        const before = title ?? active.title;
        void fetchTitle(helper, messageText(userMsg), reply).then((named) => {
          if (named) updateConversation(active.id, (c) => (c.title === before && !c.named ? { ...c, title: named, named: true } : c));
        });
      }
      return reply;
    },
    [active, respond, helper, settings.memory, updateConversation],
  );

  const busy = isStreaming || replying || (!!active?.shared && !!sync.typing);

  /** Sends a message, or queues it while GTR (or, in a shared chat, someone else's reply) is still going. */
  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      if (!active || (!text.trim() && !attachments.length)) return undefined;
      if (busy) {
        setQueue((q) => [...q, { id: createId(), convId: active.id, text: text.trim(), attachments }]);
        return undefined;
      }
      return deliver(text, attachments);
    },
    [active, busy, deliver],
  );

  // The queue moves on when a turn ends: the next message for the open chat is sent.
  const deliverRef = useRef(deliver);
  useEffect(() => {
    deliverRef.current = deliver;
  }, [deliver]);
  useEffect(() => {
    if (busy || !active) return;
    const next = queue.find((q) => q.convId === active.id);
    if (!next) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to the reply ending is the point
    setQueue((q) => q.filter((x) => x.id !== next.id));
    void deliverRef.current(next.text, next.attachments);
  }, [busy, active, queue]);

  /** "Send now": stops the reply being written and sends this queued message next. */
  const sendNow = useCallback(
    (id: string) => {
      const item = queue.find((q) => q.id === id);
      if (!item) return;
      if (isStreaming || replying) {
        setQueue((q) => [item, ...q.filter((x) => x.id !== id)]);
        abortChat(item.convId);
      } else {
        // Waiting on someone else's reply in a shared chat: go ahead anyway.
        setQueue((q) => q.filter((x) => x.id !== id));
        void deliver(item.text, item.attachments);
      }
    },
    [queue, isStreaming, replying, deliver, abortChat],
  );
  const unqueue = useCallback((id: string) => setQueue((q) => q.filter((x) => x.id !== id)), []);

  /** Asks for a new reply to the last message; the old reply stays as a version (‹ 1/2 ›). */
  const regenerate = useCallback(async () => {
    // Shared chats have one version of everything: the others can't see local versions.
    if (!active || isStreaming || active.shared) return;
    const lastUser = active.messages.findLastIndex((m) => m.role === "user" && !m.codeRun);
    if (lastUser < 0) return;
    const head: ChatMessage = { id: createId(), role: "assistant", content: "", createdAt: Date.now() };
    const branches = forkBranches(active.messages, lastUser + 1, head);
    await respond(active.id, active.messages.slice(0, lastUser + 1), { branches });
  }, [active, isStreaming, respond]);

  /** Shows another version of the tail starting at message `id`. */
  const switchBranch = useCallback(
    (id: string, to: number) => {
      if (!active || isStreaming || active.shared) return;
      updateConversation(active.id, (c) => ({ ...c, messages: switchTo(c.messages, id, to) }));
    },
    [active, isStreaming, updateConversation],
  );

  /** Asks the model to keep writing the last reply (after it hit the max-token limit). */
  const continueReply = useCallback(async () => {
    const last = active?.messages[active.messages.length - 1];
    if (!active || isStreaming || last?.role !== "assistant" || !last.content) return;
    // Only the browser that wrote a shared reply can add to it.
    if (active.shared && last.author && last.author.id !== me?.id) return;
    await complete(active.id, active.messages, { resume: true });
  }, [active, isStreaming, complete, me?.id]);

  const renameChat = useCallback(
    (id: string, title: string) => {
      const t = title.trim().replace(/\s+/g, " ");
      const c = conversations.find((x) => x.id === id);
      // A shared chat has one name for everyone, which only its owner sets.
      if (!t || c?.shared?.role === "member") return;
      updateConversation(id, (x) => ({ ...x, title: t.slice(0, 120), named: true }));
      if (c?.shared) void sync.rename(id, t.slice(0, 120)).catch(() => {});
    },
    [updateConversation, conversations, sync],
  );

  /** Moves a chat into a project, or out of any project (`projectId` undefined). */
  const moveChat = useCallback(
    (id: string, projectId?: string) => updateConversation(id, (c) => moveToProject(c, projectId)),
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

  /** Sends an edited version of a user message; the original and its replies stay as a version. */
  const editMessage = useCallback(
    async (id: string, text: string) => {
      if (!active || isStreaming || active.shared || !text.trim()) return;
      const i = active.messages.findIndex((m) => m.id === id && m.role === "user");
      if (i < 0) return;
      const edited: ChatMessage = { ...active.messages[i], id: createId(), content: text.trim(), createdAt: Date.now() };
      await respond(active.id, forkAt(active.messages, i, edited));
    },
    [active, isStreaming, respond],
  );

  /** Sets (or with `null`, removes) the active chat's canvas. */
  const setCanvas = useCallback(
    (fn: (c: Canvas | undefined) => Canvas | undefined) => {
      if (!active) return;
      updateConversation(active.id, (c) => ({ ...c, canvas: fn(c.canvas) }));
    },
    [active, updateConversation],
  );

  /**
   * GTR edits the canvas: all of it (streamed in live) or only `range` (replaced when
   * done). The previous content stays as a version. Returns an error message, if any.
   */
  const editCanvas = useCallback(
    async (instruction: string, range?: { start: number; end: number }): Promise<string | null> => {
      const canvas = active?.canvas;
      if (!active || !canvas || isStreaming || !instruction.trim()) return null;
      const convId = active.id;
      const original = canvas.content;
      const setContent = (content: string) =>
        updateConversation(convId, (c) => (c.canvas ? { ...c, canvas: { ...c.canvas, content } } : c));
      const controller = beginStream(convId);
      let out = "";
      let error: string | null = null;
      try {
        await streamChat(
          [{ role: "user", content: editPrompt(canvas, instruction.trim(), range) }],
          {
            ...settings,
            webSearch: false,
            autoSearch: false,
            research: false,
            codeTool: false,
            readLinks: false,
            think: false,
            // Room for the whole document plus some growth.
            maxTokens: Math.min(16_384, Math.max(settings.maxTokens, Math.ceil(((range ? range.end - range.start : original.length) / 4) * 2) + 512)),
          },
          {
            onDelta: (d) => {
              out += d;
              if (!range) setContent(extractEdit(out));
            },
            onFinish: () => {},
          },
          controller.signal,
          // An edit copies most of the text unchanged: no DRY repeat penalty (llama.cpp), low temperature.
          { dry_multiplier: 0, temperature: Math.min(settings.temperature, 0.3) },
        );
      } catch (e) {
        if (!controller.signal.aborted) error = e instanceof Error ? e.message : String(e);
      } finally {
        endStream(convId, controller);
      }
      const edit = extractEdit(out);
      if (error || controller.signal.aborted || !edit.trim()) {
        setContent(original);
        return error ?? (controller.signal.aborted ? null : "GTR returned no edit. Try rephrasing the instruction.");
      }
      updateConversation(convId, (c) =>
        c.canvas ? { ...c, canvas: withVersion({ ...c.canvas, content: original }, range ? applyEdit(original, range, edit) : edit) } : c,
      );
      return null;
    },
    [active, isStreaming, settings, updateConversation, beginStream, endStream],
  );

  return {
    canvas: active?.canvas,
    setCanvas,
    editCanvas,
    // The history: private chats are never listed (or searched, or exported in a backup).
    conversations: conversations.filter((c) => !c.private).sort((a, b) => b.updatedAt - a.updatedAt),
    isPrivate: !!active?.private,
    setPrivate,
    saveChat,
    active,
    activeId,
    setActiveId,
    settings,
    setSettings,
    memories,
    deleteMemory,
    addMemory,
    updateMemory,
    projects,
    saveProject,
    deleteProject,
    clearMemories,
    models,
    serverError,
    refreshModels,
    isStreaming,
    /** A turn is running (or someone else's reply in a shared chat): new messages are queued. */
    busy,
    queue: queue.filter((q) => q.convId === activeId),
    sendNow,
    unqueue,
    send,
    sync,
    accountSync,
    regenerate,
    switchBranch,
    editMessage,
    continueReply,
    renameChat,
    togglePin,
    moveChat,
    importChats,
    stop,
    newChat,
    deleteChat,
    clearAll,
  };
}
