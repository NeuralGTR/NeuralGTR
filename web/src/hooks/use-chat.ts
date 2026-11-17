"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchMemories,
  fetchModels,
  fetchTitle,
  streamChat,
  type ModelInfo,
  type OutgoingMessage,
  type Usage,
} from "@/lib/api-client";
import { messageContent, messageText } from "@/lib/attachments";
import { forkAt, forkBranches, switchBranch as switchTo } from "@/lib/branches";
import { applyEdit, canvasContext, editPrompt, extractEdit, withVersion } from "@/lib/canvas";
import { MAX_CODE_ROUNDS, codeToRun, toolArguments, toolCallCode } from "@/lib/code-tool";
import {
  createId,
  loadConversations,
  loadMemories,
  loadProjects,
  loadSettings,
  moveToProject,
  saveConversations,
  saveMemories,
  saveProjects,
  saveSettings,
  titleFrom,
} from "@/lib/conversation-store";
import { MAX_MEMORIES, MEMORY_HINT, memoryBlock } from "@/lib/memory";
import { runPython } from "@/lib/python-runner";
import { fitDocumentsHybrid } from "@/lib/retrieval";
import type { Attachment, Branches, Canvas, ChatMessage, ChatSettings, Conversation, Memory, Project, ToolCall } from "@/types/chat";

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
const DEFAULT_CONTEXT = 4096;

function newConversation(projectId?: string): Conversation {
  return { id: createId(), title: "New chat", messages: [], updatedAt: Date.now(), ...(projectId ? { projectId } : {}) };
}

function newPrivateConversation(): Conversation {
  return { id: createId(), title: "Private chat", messages: [], updatedAt: Date.now(), private: true };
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
  const [memories, setMemories] = useState<Memory[]>(loadMemories);
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (conversations.length) saveConversations(conversations);
  }, [conversations]);

  // A private chat lasts until you leave it: once another chat is open, it is dropped
  // (and a reply still streaming into it is stopped).
  useEffect(() => {
    setConversations((list) => {
      if (!list.some((c) => c.private && c.id !== activeId)) return list;
      abortRef.current?.abort();
      return list.filter((c) => !c.private || c.id === activeId);
    });
  }, [activeId]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveMemories(memories);
  }, [memories]);

  useEffect(() => {
    saveProjects(projects);
  }, [projects]);

  const deleteMemory = useCallback((id: string) => setMemories((list) => list.filter((m) => m.id !== id)), []);
  const clearMemories = useCallback(() => setMemories([]), []);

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

  /** Opens a blank chat (in `projectId`'s project, if given). */
  const newChat = useCallback(
    (projectId?: string) => {
      abortRef.current?.abort();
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
        abortRef.current?.abort();
        const conv = newPrivateConversation();
        setConversations((list) => [conv, ...list]);
        setActiveId(conv.id);
      } else {
        newChat();
      }
    },
    [newChat],
  );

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
      const question = messageText(history.findLast((m) => m.role === "user" && !m.codeRun) ?? { content: "" });
      const [files, ...fitted] = await fitDocumentsHybrid(
        [projectFiles, ...history],
        question,
        Math.max(4000, (context - settings.maxTokens) * 4 * 0.6),
      );
      const system = [
        settings.systemPrompt.trim(),
        project?.instructions.trim() ? `Project "${project.name}" instructions:\n${project.instructions.trim()}` : "",
        files.attachments?.length ? `Project files:\n\n${messageText(files)}` : "",
        conv?.canvas?.open ? canvasContext(conv.canvas) : "",
        // Private chats neither use nor add to memory.
        settings.memory && !conv?.private ? memoryBlock(memories) : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      const payload = [
        ...(system ? [{ role: "system" as const, content: system }] : []),
        ...fitted.map(outgoing),
      ];

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === target.id ? fn(m) : m)),
        }));
      patch((m) => ({ ...m, finish: null, ...(prev ? {} : { search: undefined, reasoning: undefined }) }));

      let first = 0;
      let chunks = 0;
      let reply = prev?.content ?? "";
      let toolCalls: ToolCall[] = [];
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
          opts.noSearch ? { ...settings, webSearch: false, autoSearch: false, research: false } : settings,
          {
            onReasoning: (delta) => {
              if (!first) first = performance.now();
              patch((m) => ({ ...m, reasoning: (m.reasoning ?? "") + delta }));
            },
            onDelta: (delta) => {
              if (!first) first = performance.now();
              chunks += 1;
              reply += delta;
              patch((m) => ({ ...m, content: m.content + delta }));
            },
            onSearch: (search) => patch((m) => ({ ...m, search })),
            onFinish: (reason, usage, calls) => {
              toolCalls = calls;
              patch((m) => ({ ...m, finish: reason, ...(calls.length ? { toolCalls: calls } : {}) }));
              finishStats(usage);
            },
          },
          controller.signal,
        );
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
        setIsStreaming(false);
        abortRef.current = null;
      }
      const base = prev ? history.slice(0, -1) : history;
      const final: ChatMessage = { ...target, content: reply, ...(toolCalls.length ? { toolCalls } : {}) };
      return { reply, history: [...base, final], aborted: controller.signal.aborted, toolCalls };
    },
    [settings, memories, models, projects, conversations, updateConversation, refreshModels],
  );

  /**
   * `complete`, then the code tool: while the reply ends with Python to run, runs it in
   * the browser, adds the output as a message, and lets GTR answer with it.
   */
  const respond = useCallback(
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
        const controller = new AbortController();
        abortRef.current = controller;
        setIsStreaming(true);
        const out = await runPython(code, controller.signal);
        abortRef.current = null;
        setIsStreaming(false);
        const done: ChatMessage = { ...run, codeRun: { ...run.codeRun!, output: out.output, ok: out.ok, running: false } };
        updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === run.id ? done : m)) }));
        // Stopped, or Python is unavailable (nothing for GTR to read back).
        if (controller.signal.aborted || out.unavailable) break;
        result = await complete(convId, [...result.history, done], { noSearch: true });
      }
      return result.reply;
    },
    [complete, settings.codeTool, updateConversation],
  );

  const send = useCallback(
    async (text: string, attachments: Attachment[] = []) => {
      if (!active || isStreaming || (!text.trim() && !attachments.length)) return undefined;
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
      if (settings.memory && !active.private && reply.trim() && MEMORY_HINT.test(said)) {
        void fetchMemories(settings.model, said, memories.map((m) => m.text)).then((facts) => {
          if (!facts.length) return;
          const now = Date.now();
          setMemories((list) => [...list, ...facts.map((text) => ({ id: createId(), text, createdAt: now }))].slice(-MAX_MEMORIES));
        });
      }
      // GTR names the chat from what it is about, after the first reply, or after a
      // later one when the chat opened with small talk (up to the third message).
      // The first words of the first message stay the title until then.
      const turn = active.messages.filter((m) => m.role === "user" && !m.codeRun).length;
      if (!active.named && !active.private && turn < 3 && reply.trim()) {
        const before = title ?? active.title;
        void fetchTitle(settings.model, messageText(userMsg), reply).then((named) => {
          if (named) updateConversation(active.id, (c) => (c.title === before && !c.named ? { ...c, title: named, named: true } : c));
        });
      }
      return reply;
    },
    [active, isStreaming, respond, settings.model, settings.memory, memories, updateConversation],
  );

  /** Asks for a new reply to the last message; the old reply stays as a version (‹ 1/2 ›). */
  const regenerate = useCallback(async () => {
    if (!active || isStreaming) return;
    const lastUser = active.messages.findLastIndex((m) => m.role === "user" && !m.codeRun);
    if (lastUser < 0) return;
    const head: ChatMessage = { id: createId(), role: "assistant", content: "", createdAt: Date.now() };
    const branches = forkBranches(active.messages, lastUser + 1, head);
    await respond(active.id, active.messages.slice(0, lastUser + 1), { branches });
  }, [active, isStreaming, respond]);

  /** Shows another version of the tail starting at message `id`. */
  const switchBranch = useCallback(
    (id: string, to: number) => {
      if (!active || isStreaming) return;
      updateConversation(active.id, (c) => ({ ...c, messages: switchTo(c.messages, id, to) }));
    },
    [active, isStreaming, updateConversation],
  );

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
      if (!active || isStreaming || !text.trim()) return;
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
      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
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
        setIsStreaming(false);
        abortRef.current = null;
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
    [active, isStreaming, settings, updateConversation],
  );

  return {
    canvas: active?.canvas,
    setCanvas,
    editCanvas,
    // The history: private chats are never listed (or searched, or exported in a backup).
    conversations: conversations.filter((c) => !c.private).sort((a, b) => b.updatedAt - a.updatedAt),
    isPrivate: !!active?.private,
    setPrivate,
    active,
    activeId,
    setActiveId,
    settings,
    setSettings,
    memories,
    deleteMemory,
    projects,
    saveProject,
    deleteProject,
    clearMemories,
    models,
    serverError,
    refreshModels,
    isStreaming,
    send,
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
