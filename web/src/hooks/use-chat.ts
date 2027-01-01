"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  chatTools,
  chatWindow,
  fetchMemoryOps,
  fetchTitle,
  RESEARCH_TOKENS,
  followReply,
  joinReply,
  streamChat,
  summarize,
  THINK_TOKENS,
  type ModelInfo,
  type Usage,
} from "@/lib/chat/api-client";
import { useAccountSync } from "@/hooks/use-account-sync";
import type { AccountFeature } from "@/lib/accounts/features";
import { pauseSync } from "@/lib/sync/client";
import { setSyncedCodeSessions, useSyncedCodeSessions } from "@/lib/sync/code-sessions";
import { writePreferences } from "@/lib/sync/preferences";
import { usePreferences } from "@/hooks/use-preferences";
import { notifyAccountSearch } from "@/lib/search/account-search";
import { useKnowledge } from "@/hooks/use-knowledge";
import { useSchedules } from "@/hooks/use-schedules";
import { basesFor, knowledgeBlock, knowledgeBudget, knowledgeQuery, sourceIds } from "@/lib/knowledge/knowledge";
import { embedSources, searchKnowledge, type KnowledgeResult } from "@/lib/knowledge/search";
import { documentBudget, estimateTokens, messageText, withFullTexts, withVideos } from "@/lib/chat/attachments";
import { forkAt, forkBranches, switchBranch as switchTo } from "@/lib/chat/branches";
import { steerable } from "@/lib/chat/steer";
import { applyEdit, canvasContext, editPrompt, extractEdit, withVersion } from "@/lib/chat/canvas";
import { MAX_CODE_ROUNDS, codeToRun } from "@/lib/chat/code-tool";
import {
  createId,
  DEFAULT_SETTINGS,
  loadConversations,
  withBlankChat,
  loadProjects,
  loadSettings,
  moveToProject,
  saveConversations,
  saveProjects,
  saveSettings,
  savePrivate,
  titleFrom,
} from "@/lib/chat/conversation-store";
import { cleanCheckpoint } from "@/lib/chat/checkpoint";
import { translator } from "@/lib/i18n/core";
import { currentPolicy } from "@/lib/desktop/managed-policy-client";
import { toolOff } from "@/lib/managed-policy";
import { addReplyStats, spendLimitMessage, spendState } from "@/lib/chat/chat-usage";
import { browserLocality, localityBlock, plainSummary, splitHistory, summaryChars, timeNote, summaryAhead, summaryBlock, summaryPrompt, unsummarized } from "@/lib/chat/context";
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
  recallChats,
  selectMemories,
} from "@/lib/chat/memory";
import { identityBlock } from "@/lib/models/identity";
import { isLocalModel } from "@/lib/models/model-choice";
import { activePreset, replyWith, type ReplySettings } from "@/lib/models/presets";
import { productsBlock } from "@/lib/models/products";
import { handoffAvailable, handoffResult, isHandoffTool, requestHandoff } from "@/lib/agent/handoff";
import { describeAttachments, describeImage, describerName, imageDescriber, screenModel } from "@/lib/chat/image-describe";
import { readAhead, readAheadEnded } from "@/lib/models/read-ahead";
import { helperModel } from "@/lib/models/model-options";
import { track } from "@/lib/analytics/client";
import { outgoing, withSpeakers } from "@/lib/chat/outgoing";
import { pythonRuns, runPython } from "@/lib/chat/python-runner";
import { isComputerTool, runComputerTool, stopComputerTool } from "@/lib/desktop/computer";
import { accountHasExtension, browserState, desktopBrowserStatus, runBrowserTool } from "@/lib/browser/client";
import { browserNotConnectedPrompt, isUserBrowserTool } from "@/lib/browser/tools";
import { isMcpTool, loadMcpTools, runMcpTool, type McpAppCall, type McpToolInfo } from "@/lib/tools/mcp-tools";
import {
  BROWSER_OUTPUT_CHARS,
  COMPUTER_OUTPUT_CHARS,
  FETCH_OUTPUT_CHARS,
  PYTHON_OUTPUT_CHARS,
  TOOL_LIMIT_NOTE,
  chatToolSet,
  chatToolsPrompt,
  describeToolCall,
  toolRounds,
  type ChatToolSet,
} from "@/lib/tools/chat-tools";
import { repairToolCall, resolveToolName, type ToolSchema } from "@/lib/tools/repair";
import { isOutputTool, keepWhole, runOutputTool } from "@/lib/tools/tool-output";
import { isMemoryTool, runMemoryTool } from "@/lib/tools/memory-tools";
import { isWebTool, runWebTool } from "@/lib/tools/web-tools";
import { chatSkills, isSkillTool, loadChatSkill, parseSkillCommand, ranSkillPrompt, skillsPrompt } from "@/lib/tools/skill-tools";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { asksForScreen, isScreenTool, screenControlOn, screenUseEnded } from "@/lib/desktop/screen";
import { answerKeyComment, answerKeyPrompt, unansweredQuestions } from "@/lib/visuals/quiz";
import { keptFiles, pruneFullTexts, putFullText } from "@/lib/chat/file-store";
import { generateMedia, madeNote } from "@/lib/media/client";
import { isMediaTool, mediaKindOf, mediaKinds, type MediaKind } from "@/lib/media/media";
import { isExternalModel, parseExternalId } from "@/lib/models/providers";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { denseScores, fitDocumentsHybrid } from "@/lib/chat/retrieval";
import { VISUALS_MIN_CONTEXT, VISUALS_PROMPT, visualHint, visualRequest, visualSkipsSearch } from "@/lib/visuals/visuals";
import { markModelActive } from "@/lib/chat/wait-status";
import { charsPerToken, contextOverflow, fitMessages, learnDensity, learnOverflow, MAX_OVERFLOWS, messageBudget, messageChars, SHRINK_STEPS, shrinkFor, windowOf } from "@/lib/chat/fit";
import { isLocalLabel, isLocalModel as runsHere } from "@/lib/models/local-label";
import type {
  Attachment,
  Branches,
  Canvas,
  ChatMessage,
  ChatSettings,
  ChatSummary,
  Conversation,
  Project,
  ToolCall,
} from "@/types/chat";

import { useMemories } from "./use-memories";
import { useSharedProjects } from "./use-shared-projects";
import { codeWorkBlock } from "@/lib/chat/projects";
import { markChanged } from "@/lib/sharing/projects";
import { useModels } from "./use-models";
import { useSharedSync } from "./use-shared-sync";


/** Context window assumed when the server doesn't report one. */
const DEFAULT_CONTEXT = 32_768; // a model whose server doesn't report its context

/** A reply that failed: what came of it stays, with what broke it off; one that never started is the error itself. */
function brokenOff(m: ChatMessage, e: unknown): ChatMessage {
  const why = e instanceof Error ? e.message : String(e);
  return m.content ? { ...m, cut: why } : { ...m, content: `⚠️ ${why}` };
}

function newConversation(projectId?: string): Conversation {
  const t = translator("chat");
  return { id: createId(), title: t("chatApp.newChat"), messages: [], updatedAt: Date.now(), ...(projectId ? { projectId } : {}) };
}

function newPrivateConversation(): Conversation {
  const t = translator("chat");
  return { id: createId(), title: t("chatApp.privateChat"), messages: [], updatedAt: Date.now(), private: true };
}

/** How long reading ahead waits for MCP servers to start: their tools come first in what the model reads. */
const MCP_AHEAD_WAIT_MS = 60_000;

/** A message written while GTR was still replying; it is sent when the reply ends (or now, on request). */
export interface QueuedMessage {
  id: string;
  convId: string;
  text: string;
  attachments: Attachment[];
}

/** Computer access applies in NeuralGTR Desktop, when it is on, and never in a shared chat (others would see local files). */
function computerOn(settings: ChatSettings, conv: Conversation | undefined): boolean {
  return settings.computerAccess && !!desktopBridge() && !conv?.shared;
}

/** Your MCP servers in chats: NeuralGTR Desktop, the setting on, and never a shared chat (others would see the results). */
function mcpOn(settings: ChatSettings, conv: Conversation | undefined): boolean {
  return settings.mcpInChats && !!desktopBridge() && !conv?.shared;
}

/** The user's browser, while the extension is connected (lib/browser/client.ts), never in a shared chat (others would see the pages). */
function browserOn(conv: Conversation | undefined): boolean {
  return browserState().connected && !conv?.shared;
}

/** The tools a chat offers (lib/tools/chat-tools.ts): memory tools only where memory is used (not private or shared chats). */
function toolsOf(settings: ReplySettings, conv: Conversation | undefined, models: ModelInfo[], mcp: readonly McpToolInfo[] = [], media: readonly MediaKind[] = []): ChatToolSet {
  return chatToolSet({
    // A model asked for one reply isn't switched for one that sees, so it gets the screen only if it sees itself.
    seesScreen: settings.onlyThisModel ? !!models.find((m) => m.id === settings.model)?.vision : !!screenModel(models, settings.model),
    computer: computerOn(settings, conv),
    browser: browserOn(conv),
    mcp: mcpOn(settings, conv) ? mcp : [],
    webSearch: settings.webSearch,
    autoSearch: settings.autoSearch,
    research: settings.research,
    memory: settings.memory,
    skills: settings.skills,
    media,
    privateOrShared: !!conv?.private || !!conv?.shared,
    code: handoffAvailable(),
  });
}

/** The signed-in person, for shared chats (null for guests). */
export interface ChatIdentity {
  id: string;
  name: string;
}

/** `sharedProjects`: signed in where projects can be shared (docs/product/sharing.md#shared-projects). `off`: what this app or browser doesn't do through the account. */
export function useChat(me: ChatIdentity | null = null, opts: { sharedProjects?: boolean; off?: (f: AccountFeature) => boolean } = {}) {
  const tc = useTranslations("chat.canvasPanel");
  // Persisted state is read from localStorage in lazy initializers. ChatApp only
  // mounts this hook on the client (see use-is-client.ts), so there is no
  // server/client hydration mismatch.
  // A new page opens on a blank chat, not the last one you had open (lib/chat/conversation-store.ts).
  const [start] = useState(() => withBlankChat(loadConversations(), () => newConversation()));
  const [conversations, setConversations] = useState<Conversation[]>(start.list);
  const [activeId, setActiveId] = useState<string | null>(start.openId);
  const [settings, setSettings] = useState<ChatSettings>(loadSettings);
  // The same, for a reply's code, where `settings` is what that one reply is sent with (`replyWith`).
  const chatSettings = settings;
  // Screen control from a text-only model: the model that sees to switch to, then the reply to ask again (respond).
  // `turn`: the switch came before the reply (the message asked for the screen), so that turn runs as it was.
  type ScreenRedo = { convId: string; model: string; turn?: { history: ChatMessage[]; opts: { title?: string; resume?: boolean; branches?: Branches } } };
  const screenSwitch = useRef<ScreenRedo | null>(null);
  const [screenRedo, setScreenRedo] = useState<ScreenRedo | null>(null);
  const { memories, setMemories, memoriesRef, addMemory, updateMemory, deleteMemory, clearMemories } = useMemories();
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  // Turned off for this app or browser (Settings → Your data): sync, sharing and scheduled chats run as if signed out.
  const idFor = (f: AccountFeature) => (opts.off?.(f) ? null : (me?.id ?? null));
  const syncId = idFor("sync");
  const syncPaused = !!me && !syncId;
  useEffect(() => {
    if (syncPaused) pauseSync();
  }, [syncPaused]);
  const knowledge = useKnowledge(syncId);
  const setKnowledge = knowledge.setBases;
  // Once per load: drop the kept full texts of files, and pictures or videos made, that no saved chat or project has.
  const pruned = useRef(false);
  useEffect(() => {
    if (pruned.current) return;
    pruned.current = true;
    void pruneFullTexts(keptFiles(conversations, projects));
  }, [conversations, projects]);
  const { models, serverError, setServerError, refreshModels } = useModels(settings.customModels, setSettings);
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
  // The queue as of now, for a running turn to take messages from between tool rounds (`takeSteers`).
  const queueRef = useRef(queue);
  // The MCP tools the latest request offered, for running its calls (respondTurn).
  const mcpToolsRef = useRef<McpToolInfo[]>([]);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  // Searches and deep research running on the server that a queued message can still join (lib/chat/steer.ts):
  // per chat, the reply's id and how to show a joined message. `steerBusy`: chats with a join request in flight.
  const searching = useRef(new Map<string, { replyId: string; model: string; join: (q: QueuedMessage) => void }>());
  const steerBusy = useRef(new Set<string>());
  /** Sends the chat's steerable queued messages, in order, into its running search; stops at the first refused. */
  const steerSearch = useCallback(async (convId: string) => {
    if (steerBusy.current.has(convId)) return;
    steerBusy.current.add(convId);
    try {
      for (;;) {
        const run = searching.current.get(convId);
        const q = run && steerable(queueRef.current, convId)[0];
        if (!run || !q) return;
        // Refused: the search moved on to writing (or the server lost it); the message waits for the turn as before.
        if (!(await joinReply(run.replyId, run.model, q.text))) return;
        queueRef.current = queueRef.current.filter((x) => x.id !== q.id);
        setQueue((list) => list.filter((x) => x.id !== q.id));
        run.join(q);
      }
    } finally {
      steerBusy.current.delete(convId);
    }
  }, []);
  useEffect(() => {
    for (const convId of searching.current.keys()) void steerSearch(convId);
  }, [queue, steerSearch]);
  const meName = me?.name || "Me";
  // The signed-in account's name goes with the memories, so the model knows it without a saved one (docs/product/memory.md).
  const accountName = me?.name ?? "";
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
    // The last reply running has ended: screen control, if a reply used it, ends too.
    if (!aborts.current.size) screenUseEnded();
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
  const projectShares = useSharedProjects({ on: !!me && !!opts.sharedProjects, projects, setProjects });
  const sync = useSharedSync({ conversations, setConversations, activeId, onGone, meId: idFor("sharing"), projects });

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
    setSyncedCodeSessions([]);
    // Knowledge bases of the last account; one kept only on this device is nowhere else, so it stays.
    setKnowledge((list) => list.filter((b) => !b.sync));
  }, [abortAll, setMemories, setKnowledge]);
  // Code sessions from every computer in the account (lib/sync/code-sessions.ts; this computer's own are written in by
  // lib/agent/session-sync.ts in the desktop app).
  const codeSessions = useSyncedCodeSessions();
  // The theme and Code's settings follow the account too (lib/sync/preferences.ts).
  const preferences = usePreferences();
  const accountSync = useAccountSync({
    meId: syncId,
    data: { conversations, projects, memories, settings, codeSessions, preferences, knowledge: knowledge.bases },
    setConversations,
    setProjects,
    setMemories,
    setSettings,
    setCodeSessions: setSyncedCodeSessions,
    setPreferences: writePreferences,
    setKnowledge,
    // Providers or the search engine saved to the account on another device: read the models again here.
    onProvidersChanged: () => {
      void refreshModels();
      notifyAccountSearch();
    },
    resetLocal,
    replyingRef,
  });
  const schedules = useSchedules({ meId: idFor("schedules"), setConversations, replyingRef });

  const active = conversations.find((c) => c.id === activeId) ?? null;
  // Titles, memory and summaries run on the helper model when one is set (Settings → Models).
  const helper = helperModel(
    settings.model,
    settings.helperModel,
    models.map((m) => m.id),
  );

  // The chats as of the last render, for checks inside a running turn whose closure holds an older list.
  const conversationsRef = useRef(conversations);
  useEffect(() => {
    conversationsRef.current = conversations;
  });

  const updateConversation = useCallback((id: string, fn: (c: Conversation) => Conversation) => {
    setConversations((list) => list.map((c) => (c.id === id ? fn(c) : c)));
  }, []);

  // Long chats (docs/product/web.md#context): what the last request of each chat sent, and the summary being written
  // ahead of time after a reply, which the next message waits for only if it hasn't finished.
  const lastSent = useRef(new Map<string, { fitted: ChatMessage[]; budget: number; summary: ChatSummary | undefined; shared: boolean }>());
  const summaryJobs = useRef(new Map<string, Promise<ChatSummary | undefined>>());
  /** After a turn: folds the turns that will soon not fit into the chat's summary, in the background. */
  const summarizeAhead = useCallback(
    (convId: string, reply: ChatMessage) => {
      const sent = lastSent.current.get(convId);
      if (!sent || summaryJobs.current.has(convId)) return;
      const work = summaryAhead([...sent.fitted.filter((m) => m.id !== reply.id), reply], sent.budget, sent.summary);
      if (!work) return;
      const job = summarize(helper, summaryPrompt(work.previous, work.turns, sent.shared, summaryChars(sent.budget)))
        .then((out) => {
          const text = cleanCheckpoint(out);
          if (!text) return sent.summary;
          const summary = { text, upTo: work.upTo };
          updateConversation(convId, (c) => ({ ...c, summary }));
          return summary;
        })
        // The next message writes the summary itself if this one failed.
        .catch(() => sent.summary)
        .finally(() => summaryJobs.current.delete(convId));
      summaryJobs.current.set(convId, job);
    },
    [helper, updateConversation],
  );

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
      // Counted and priced like a reply written here (lib/chat/chat-usage.ts), by the model that started it.
      const model = m.replyModel ?? m.stats?.model;
      const pricing = model ? models.find((x) => x.id === model)?.pricing : undefined;
      let first = 0;
      let chunks = 0;
      const started = () => (first ||= performance.now());
      void followReply(
        replyId,
        model,
        {
          onDelta: (d) => {
            started();
            chunks += 1;
            patch((x) => ({ ...x, content: x.content + d }));
          },
          onReasoning: (d) => {
            started();
            patch((x) => ({ ...x, reasoning: (x.reasoning ?? "") + d }));
          },
          onSearch: (search) => patch((x) => ({ ...x, search })),
          onFinish: (reason, usage, calls) =>
            patch((x) => ({
              ...x,
              finish: reason,
              ...(calls.length ? { toolCalls: calls } : {}),
              stats: (model && addReplyStats(undefined, usage, { chunks, ms: first ? performance.now() - first : 0, model, pricing })) || x.stats,
            })),
        },
        controller.signal,
      )
        .then((found) => {
          const t = translator("chat");
          if (!found)
            patch((x) => ({
              ...x,
              content: x.content || m.content || t("chatApp.interrupted"),
            }));
        })
        .catch((e) => {
          if (!controller.signal.aborted) patch((x) => brokenOff(x, e));
        })
        .finally(() => {
          patch((x) => ({ ...x, replyId: undefined, replyModel: undefined }));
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
        if (empty.projectId !== projectId || empty.knowledge) updateConversation(empty.id, (c) => ({ ...c, projectId, knowledge: undefined }));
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
    setProjects((list) =>
      list.some((p) => p.id === project.id) ? list.map((p) => (p.id === project.id ? markChanged(p, project) : p)) : [...list, project],
    );
  }, []);

  /** Changes a project from its latest state (several files read at once each add to the list). */
  const updateProject = useCallback((id: string, fn: (p: Project) => Project) => {
    setProjects((list) => list.map((p) => (p.id === id ? markChanged(p, { ...fn(p), updatedAt: Date.now() }) : p)));
  }, []);

  /** Deletes a project; its chats stay, outside any project. */
  // Its chats go back to the history; its memories go with it (nothing else would ever show or use them).
  const deleteProject = useCallback(
    (id: string) => {
      setProjects((list) => list.filter((p) => p.id !== id));
      setConversations((list) => list.map((c) => (c.projectId === id ? { ...c, projectId: undefined } : c)));
      setMemories((list) => list.filter((m) => m.projectId !== id));
    },
    [setMemories],
  );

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
      opts: { title?: string; resume?: boolean; noSearch?: boolean; noTools?: boolean; branches?: Branches; model?: string; /** Only have the model read what comes before the message (lib/models/read-ahead.ts): nothing is written to the chat. */ readAhead?: boolean } = {},
    ): Promise<{ reply: string; history: ChatMessage[]; aborted: boolean; toolCalls: ToolCall[] }> => {
      // The picked preset's options act as its model's; `opts.model` answers this reply alone (lib/models/presets.ts).
      const settings = replyWith(chatSettings, opts.model);
      const prev = opts.resume ? history[history.length - 1] : null;
      const target: ChatMessage = prev ?? {
        id: createId(),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        ...(opts.branches ? { branches: opts.branches } : {}),
      };
      if (!opts.readAhead)
        updateConversation(convId, (c) => ({
          ...c,
          ...(opts.title ? { title: opts.title } : {}),
          messages: prev ? history : [...history, target],
          updatedAt: Date.now(),
        }));

      // Spending limits for the user's own keys (docs/product/web.md#spending-limits): checked before every request,
      // tool rounds included, against every chat as it is now (the ref, not this render's list).
      if (models.find((m) => m.id === settings.model)?.pricing) {
        const spend = spendState(conversationsRef.current, convId, settings.spendLimits, Date.now());
        if (spend.reached) {
          const note = `⚠️ ${spendLimitMessage(spend.reached, spend.reached.kind === "chat" ? spend.chat : spend.day)}`;
          const content = prev?.content ? `${prev.content}\n\n${note}` : note;
          updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === target.id ? { ...m, content, finish: null } : m)) }));
          const base = prev ? history.slice(0, -1) : history;
          return { reply: "", history: [...base, { ...target, content }], aborted: true, toolCalls: [] };
        }
      }

      // Big documents (attachments and project files): keep the passages that answer the
      // latest question (about 60% of the context), by keywords and, with an embedding
      // server running, by meaning (lib/chat/retrieval.ts).
      const conv = conversations.find((c) => c.id === convId);
      const project = projects.find((p) => p.id === conv?.projectId);
      const projectFiles: ChatMessage = { id: "project", role: "user", content: "", attachments: project?.files ?? [] };
      const listed = chatWindow(models.find((m) => m.id === settings.model)) ?? DEFAULT_CONTEXT;
      // What the user typed, not the attached text: the files are what's being searched.
      const question = history.findLast((m) => m.role === "user" && !m.codeRun)?.content ?? "";
      // Skills (lib/tools/skill-tools.ts): listed to the model, which loads one with the skill tool; a message
      // starting with /name runs one, its instructions going in the system prompt.
      const skillList = settings.skills ? await chatSkills().catch(() => []) : [];
      const ran = parseSkillCommand(question, skillList);
      const ranText = ran ? await loadChatSkill(ran.name).then((t) => ranSkillPrompt(ran.name, t), () => "") : "";
      // Your MCP servers' tools (lib/tools/mcp-tools.ts): started in the desktop app, waited for a few seconds at most.
      // In the desktop app the browser's link is in the background process: ask whether one is paired now.
      // Whether the desktop app has screen control on (asked once; lib/desktop/screen.ts): chatToolSet reads the answer.
      if (desktopBridge()) await Promise.all([desktopBrowserStatus(), screenControlOn()]);
      const mcp = mcpOn(settings, conversations.find((c) => c.id === convId)) ? await loadMcpTools(opts.readAhead ? MCP_AHEAD_WAIT_MS : undefined) : { tools: [], errors: [] };
      const mcpTools = mcp.tools;
      mcpToolsRef.current = mcpTools;
      if (mcp.errors.length && !opts.readAhead) setServerError(mcp.errors.join("\n"));
      // The knowledge bases this chat and its project search (docs/product/web.md#knowledge-bases).
      const searched = basesFor(knowledge.bases, conv, project, activePreset(settings));
      const asked = knowledgeQuery(history.filter((m) => m.role === "user" && !m.codeRun).map((m) => m.content));
      // A chat with a model on the user's own computer isn't sent to our embedding server either: its documents, memories
      // and knowledge are found by their words alone (docs/product/local-anywhere.md#what-is-private).
      const byMeaning = !isAnywhereModel({ id: settings.model });
      // Those not found by meaning yet get their vectors for the next message.
      if (searched.length && byMeaning) void embedSources([...sourceIds(searched)], new AbortController().signal);
      let passages: KnowledgeResult = { found: [], missing: [] };
      // Everything sent, built for a share of the context for documents (`docScale`) and, after `shrinks` overflows, of
      // the window for everything: built again with less when the server says the request was too big (see the retry below).
      const prepare = async (docScale: number, shrinks = 0) => {
        // A window the server showed to be smaller than its listing (lib/chat/fit.ts).
        const context = windowOf(settings.model, listed);
        const [files, ...fitted] = await fitDocumentsHybrid(
          // Videos come back from this browser only for sending (lib/chat/attachments.ts).
          await withVideos(await withFullTexts([projectFiles, ...history])),
          question,
          documentBudget(context, settings.maxTokens, docScale),
          byMeaning,
        );
        if (searched.length) passages = await searchKnowledge(searched, asked, knowledgeBudget(context, docScale), byMeaning);
        const shared = conv?.shared;
        // Memory (lib/chat/memory.ts): pinned and identity facts plus the ones that match the recent
        // turns, about 8% of the context; everything when it all fits. Private and shared chats
        // neither use nor add to memory (it is one person's, and others would see it).
        let memoryText = "";
        // Every memory went into the prompt: no recall tool to look them up again.
        let allMemoriesShown = false;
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
            const dense = fits || !byMeaning ? null : await denseScores(pool.map((m) => m.text), question).catch(() => null);
            const chosen = selectMemories(pool, `${question}\n${recentText}`, memBudget, dense);
            allMemoriesShown = chosen.length === pool.length;
            memoryText = memoryBlock(chosen, accountName);
            const ids = new Set(chosen.map((m) => m.id));
            if (ids.size && !opts.resume && !opts.readAhead && docScale === 1) setMemories((list) => markUsed(list, ids));
          }
          // "Like we discussed last time": the best-matching passages from other saved chats.
          if (settings.chatRecall && CHAT_RECALL_HINT.test(question)) {
            recalled = chatRecallBlock(recallChats(conversations, question, Math.max(800, Math.min(4000, context * 4 * 0.1)), convId));
          }
        }
        const locality = browserLocality(settings.location);
        const offered = toolsOf(settings, conv, models, mcpTools, mediaKinds(models));
        // The app's own words, the same in every chat and on every day. They come first, so that a model reads them once, and
        // one on this computer may keep them on disk (lib/models/read-ahead.ts): nothing of the user's belongs here.
        const fixed = [
          // Which model this is and where it runs (lib/models/identity.ts); the user's own prompts below can override it.
          identityBlock(models.find((m) => m.id === settings.model) ?? settings.model, "chat", desktopBridge() ? "desktop" : "web"),
          // The other NeuralGTR products, and which are connected here (lib/models/products.ts).
          productsBlock({ here: desktopBridge() ? "desktop" : "web", browser: offered.browser, extensionOnAccount: accountHasExtension(), computer: offered.computer, screen: offered.screen, handoff: offered.code }),
          // Tables, charts, diagrams, quizzes (lib/visuals/visuals.ts); skipped for small-context models.
          settings.visuals && context >= VISUALS_MIN_CONTEXT ? VISUALS_PROMPT : "",
          chatToolsPrompt(offered),
          // Without the extension on this page a model asked to use the browser says how to connect it, knowing whether
          // the account has one signed in elsewhere (shared chats never get it).
          !browserState().connected && !conv?.shared ? browserNotConnectedPrompt(accountHasExtension()) : "",
        ]
          .filter(Boolean)
          .join("\n\n");
        const system = [
          fixed,
          settings.systemPrompt.trim(),
          // This model's own instructions (Settings → Models).
          settings.modelOptions[settings.model]?.systemPrompt?.trim() ?? "",
          // Today's date, time zone and where the user is (lib/chat/context.ts).
          localityBlock(locality),
          skillsPrompt(skillList),
          ranText,
          shared
            ? `This is a group chat with ${shared.members} people. Each user message starts with the name of the person who sent it; answer the latest one and address people by name when it helps.`
            : "",
          project?.instructions.trim() ? `Project "${project.name}" instructions:\n${project.instructions.trim()}` : "",
          files.attachments?.length ? `Project files:\n\n${messageText(files)}` : "",
          // What Code did in the project's linked folders (lib/chat/projects.ts); one person's work, so not in shared chats.
          project && !shared && !conv?.private ? codeWorkBlock(project, codeSessions) : "",
          knowledgeBlock(searched, passages),
          conv?.canvas?.open ? canvasContext(conv.canvas) : "",
          // Private and shared chats neither use nor add to memory (it is one person's, and others would see it).
          recalled,
          memoryText,
        ]
          .filter(Boolean)
          .join("\n\n");

        // "Quiz me", "draw a diagram": a format hint on the latest message (lib/visuals/visuals.ts),
        // since small models follow one there far better than in the system prompt.
        const visual = settings.visuals && !settings.research ? visualRequest(question) : null;
        // A quiz or flashcards need room: about 80 tokens a question.
        const visualTokens = visual === "quiz" || visual === "flashcards" ? 1500 : visual ? 800 : 0;

        // A chat longer than the model's context: the latest turns go as they are, the older
        // ones as a running summary kept on the conversation and updated as more turns overflow.
        const replyTokens =
          (settings.research ? Math.max(settings.maxTokens, RESEARCH_TOKENS) : settings.maxTokens) + (settings.think ? THINK_TOKENS : 0);
        // Search results are added to the last message on the server.
        const searchTokens = settings.research ? Math.min(16_000, context * 2) / 4 : settings.webSearch || settings.autoSearch ? 1200 : 0;
        const sendSettings = {
          noStore: !!conv?.private,
          ...settings,
          codeTool: settings.codeTool && pythonRuns(),
          computerAccess: computerOn(settings, conv),
          browserTools: browserOn(conv),
          managedPolicy: currentPolicy(),
          mcpTools: toolsOf(settings, conv, models, mcpTools).mcp as McpToolInfo[],
          memoryTools: toolsOf(settings, conv, models).memory,
          memoryRecall: !allMemoriesShown,
          screenTools: toolsOf(settings, conv, models).screen,
          codeHandoff: toolsOf(settings, conv, models).code,
          mediaTools: [...toolsOf(settings, conv, models, [], mediaKinds(models)).media],
          skillsTool: skillList.length > 0,
          // read_output once a tool result in this chat was cut and saved (lib/tools/tool-output.ts); from the start for a model
          // on this computer, which would have to read everything anew when it joined.
          outputTool: runsHere(settings.model) || history.some((m) => m.codeRun?.outputId),
          // A model the catalog says can't call tools gets none; Auto search then searches before its reply (api/chat).
          noTools: !!opts.noTools || models.find((m) => m.id === settings.model)?.tools === false,
          maxTokens: Math.max(settings.maxTokens, visualTokens),
          // The same tools in every round of a chat, whether or not the server may search before this one: a model can search
          // again after its first tool, and one on this computer needn't read everything anew, as tools come first in its text.
          webTools: (settings.webSearch || settings.autoSearch) && !settings.research && !(visualSkipsSearch(visual) && !settings.webSearch && !runsHere(settings.model)),
          ...(opts.noSearch || opts.noTools || (visualSkipsSearch(visual) && !settings.webSearch) ? { webSearch: false, autoSearch: false, research: false } : {}),
        };
        // The tools' own descriptions go with every request.
        const toolChars = JSON.stringify(chatTools(sendSettings)).length;
        // Counted at about 4 characters a token, or as few as this model's server showed (lib/chat/fit.ts).
        const density = Math.min(1, charsPerToken(settings.model) / 3) * SHRINK_STEPS[shrinks];
        const budget = Math.floor((context - replyTokens - searchTokens) * density) - estimateTokens(system) - Math.ceil(toolChars / 4) - 600;
        // A summary still being written ahead (after the last reply) is waited for rather than written twice.
        const ahead = summaryJobs.current.get(convId);
        let summary = ahead ? await ahead : conv?.summary;
        const { older, recent } = splitHistory(fitted, budget, summary);
        if (older.length) {
          const fresh = unsummarized(older, summary);
          if (fresh === null || fresh.length) {
            const previous = fresh === null ? "" : (summary?.text ?? "");
            const turns = fresh ?? older;
            // The model wrote none: the app's own, from the turns, so the chat goes on knowing what was said.
            const text = cleanCheckpoint(await summarize(helper, summaryPrompt(previous, turns, !!shared, summaryChars(context)))) ?? plainSummary(previous, turns);
            summary = text ? { text, upTo: older[older.length - 1].id } : undefined;
            updateConversation(convId, (c) => ({ ...c, summary }));
          }
        }
        if (!opts.readAhead) lastSent.current.set(convId, { fitted, budget, summary, shared: !!shared });
        const fullSystem = [system, older.length && summary ? summaryBlock(summary.text) : ""].filter(Boolean).join("\n\n");
        const chosen = models.find((m) => m.id === settings.model);
        const vision = chosen?.vision;
        const video = chosen?.video;
        // The turn being answered starts at the user's last message (`recent` keeps their order).
        const turn = recent.findLastIndex((m) => m.role === "user" && !m.codeRun);
        const payload = [
          ...(fullSystem ? [{ role: "system" as const, content: fullSystem }] : []),
          // A screenshot can't go in a tool result (text only), so it follows as a user message with the image, or, for a
          // model that can't see, with its description (described when the tool returned it, below).
          ...(shared ? withSpeakers(recent, meName) : recent).flatMap((m, i) =>
            m.codeRun?.image
              ? [
                  outgoing(m, { vision, video }),
                  {
                    role: "user" as const,
                    content: vision
                      ? [
                          { type: "text" as const, text: "(Sent by the app, not the user.) The screenshot:" },
                          { type: "image_url" as const, image_url: { url: m.codeRun.image } },
                        ]
                      : `(Sent by the app, not the user.) ${
                          m.codeRun.imageDescription
                            ? `You can't see images, so the screenshot was described for you:\n\n${m.codeRun.imageDescription}`
                            : "You can't see images and no model was available to describe the screenshot. Tell the user to pick a model that reads images for screen control."
                        }`,
                  },
                ]
              : [outgoing(m, { vision, video, reasoning: i > turn })],
          ),
        ];
        const lastOut = payload.at(-1);
        // The local time goes on the newest message, not in the system prompt (lib/chat/context.ts timeNote).
        if (lastOut?.role === "user" && !history.at(-1)?.codeRun) {
          const hint = timeNote(locality) + (visual ? visualHint(question) : "");
          lastOut.content =
            typeof lastOut.content === "string"
              ? lastOut.content + hint
              : (lastOut.content ?? []).map((p, i, all) => (p.type === "text" && i === all.length - 1 ? { ...p, text: p.text + hint } : p));
        }
        // Whatever is left over the window (long tool results in this turn, one huge message) is shortened, so it always fits.
        const room = messageBudget(settings.model, context, toolChars + searchTokens * 4, shrinks);
        const sent = fitMessages(payload, room) as typeof payload;
        return { payload: sent, fixed, sendSettings, visual, chars: messageChars(sent) + toolChars };
      };
      // Images for a model that can't see: one of our vision models describes each once, and the
      // description is kept on the message (lib/chat/image-describe.ts).
      const describer = imageDescriber(models, settings.model);
      if (describer && history.some((m) => m.attachments?.some((a) => a.kind === "image" && a.dataUrl && !a.description))) {
        try {
          const signal = AbortSignal.timeout(180_000);
          history = await Promise.all(
            history.map(async (m) => (m.attachments?.some((a) => a.kind === "image") ? { ...m, attachments: await describeAttachments(m.attachments, describer, signal) } : m)),
          );
          const byId = new Map(history.map((m) => [m.id, m]));
          updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.attachments && byId.get(m.id)?.attachments ? { ...m, attachments: byId.get(m.id)!.attachments } : m)) }));
        } catch (e) {
          setServerError(e instanceof Error ? e.message : String(e));
        }
      }
      const prepared = await prepare(1);
      let { payload, sendSettings, visual, chars } = prepared;
      if (opts.readAhead) {
        const { payload: messages, fixed: ours, sendSettings: using } = prepared;
        // A reply that started meanwhile reads it itself.
        if (!aborts.current.size)
          readAhead(settings.model, JSON.stringify([messages[0], chatTools(using), using.think]), async (onShare, signal) => {
            const read = (text: typeof messages, extra: object) =>
              streamChat(
                text,
                { ...using, webSearch: false, autoSearch: false, research: false },
                { onDelta: () => {}, onFinish: () => {}, onProgress: (p) => p.total > 0 && onShare(Math.min(1, p.done / p.total)) },
                signal,
                // The tools as the message will send them; one token, since the reading is what is wanted.
                { tools: chatTools(using), max_tokens: 1, ...extra },
              );
            // The app's own words first, which the desktop app keeps on disk for the next time the model is loaded.
            await read([{ role: "system", content: ours }, { role: "user", content: "Hi" }], { keep_read: true });
            await read(messages, {});
          });
        return { reply: "", history, aborted: false, toolCalls: [] };
      }

      const controller = beginStream(convId);
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        updateConversation(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === target.id ? fn(m) : m)),
        }));
      const given = passages.found.map((f) => f.source.path ?? f.source.name);
      patch((m) => ({ ...m, finish: null, cut: undefined, ...(prev ? {} : { search: undefined, reasoning: undefined, knowledge: given.length ? given : undefined }) }));

      let first = 0;
      let chunks = 0;
      // Our own model (not an external provider): its answers tell the wait line the GPU is on (lib/chat/wait-status.ts).
      const servedBy = models.find((m) => m.id === settings.model)?.provider?.label;
      // The same for a model on this computer: it is loaded.
      const answeredNow = () => {
        if (!servedBy) markModelActive();
        else if (isLocalLabel(servedBy)) markModelActive(Date.now(), servedBy);
      };
      let reply = prev?.content ?? "";
      let toolCalls: ToolCall[] = [];
      // Messages that joined this reply's search on the server (steering): shown just above the reply, which answers them.
      const joined: ChatMessage[] = [];
      const steers = !prev && !conversations.find((c) => c.id === convId)?.shared;
      const pricing = models.find((m) => m.id === settings.model)?.pricing;
      const finishStats = (usage: Usage | null) => {
        const ms = first ? performance.now() - first : 0;
        // A continued reply adds to the stats of the part before it; the user's own keys are priced (lib/chat/chat-usage.ts).
        patch((m) => ({ ...m, stats: addReplyStats(prev?.stats, usage, { chunks, ms, model: settings.model, pricing }) ?? m.stats }));
      };

      try {
        // What is sent is cut to fit by an estimate of tokens per character; text far denser than that (a chat export)
        // can still overflow. Then build it again with less, by the overshoot the server reported: documents, and the
        // older turns, which go as a summary instead (lib/chat/fit.ts). The chat goes on rather than stopping there.
        for (let attempt = 0, docScale = 1; ; attempt++) {
          // The reply runs on the server to the end whatever happens to this tab; any tab can
          // follow it by this id until then (lib/server/replies.ts).
          const replyId = createId();
          followed.current.add(replyId);
          patch((m) => ({ ...m, replyId, replyModel: settings.model }));
          try {
            // The model is still reading this chat's instructions ahead: the wait line goes on from there.
            if (runsHere(settings.model)) await readAheadEnded(settings.model, controller.signal, (share) => patch((m) => ({ ...m, reading: { done: share, total: 1 } })));
            await streamChat(
              payload,
              sendSettings,
              {
                onReasoning: (delta) => {
                  if (!first) {
                    first = performance.now();
                    answeredNow();
                  }
                  patch((m) => ({ ...m, reasoning: (m.reasoning ?? "") + delta }));
                },
                onDelta: (delta) => {
                  if (!first) {
                    first = performance.now();
                    answeredNow();
                  }
                  chunks += 1;
                  reply += delta;
                  patch((m) => ({ ...m, content: m.content + delta }));
                },
                onSearch: (search) => {
                  patch((m) => ({ ...m, search }));
                  if (!steers) return;
                  if (search.status !== "searching" && search.status !== "reading") {
                    searching.current.delete(convId);
                    return;
                  }
                  const join = (q: QueuedMessage) => {
                    const msg: ChatMessage = { id: createId(), role: "user", content: q.text, createdAt: Date.now(), steer: true };
                    joined.push(msg);
                    updateConversation(convId, (c) => {
                      const i = c.messages.findIndex((m) => m.id === target.id);
                      return i < 0 ? c : { ...c, messages: [...c.messages.slice(0, i), msg, ...c.messages.slice(i)] };
                    });
                  };
                  searching.current.set(convId, { replyId, model: settings.model, join });
                  void steerSearch(convId);
                },
                // A model on this computer reading the chat: the wait line says how far it is.
                onProgress: (reading) => patch((m) => ({ ...m, reading })),
                // A lost connection or a rate limit: the reply says so while it waits (lib/chat/api-client.ts).
                onRetry: (note) => patch((m) => ({ ...m, retry: note ?? undefined })),
                // The connection dropped mid-reply: it is read again from its start on the server.
                onRestart: () => {
                  reply = prev?.content ?? "";
                  chunks = 0;
                  first = 0;
                  patch((m) => ({ ...m, content: reply, reasoning: prev?.reasoning, search: prev?.search }));
                },
                onFinish: (reason, usage, calls) => {
                  // Search results are added on the server, so its count says nothing about this text then.
                  if (usage && sendSettings.webSearch === false && !sendSettings.autoSearch && !sendSettings.research) learnDensity(settings.model, chars, usage.prompt_tokens);
                  answeredNow();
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
            const over = !first && !controller.signal.aborted ? contextOverflow(e) : null;
            if (!over) throw e;
            if (attempt >= MAX_OVERFLOWS) {
              const say = translator("chat");
              throw new Error(say("errors.tooLong"));
            }
            learnOverflow(settings.model, chars, listed, e);
            docScale *= shrinkFor(over);
            ({ payload, sendSettings, visual, chars } = await prepare(docScale, attempt + 1));
          }
        }
        // A quiz whose questions came without answers: ask for an answer key (lib/visuals/quiz.ts)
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
          // Marked as stopped (not still being written, for shared chats too). Stopped mid-search: don't leave
          // "Searching…" / "reading pages…" behind.
          patch((m) => ({
            ...m,
            finish: m.finish ?? "stopped",
            ...(m.search && (m.search.status === "searching" || m.search.status === "reading") ? { search: { ...m.search, status: "stopped" as const } } : {}),
          }));
        } else {
          // The error shows in the reply. Whether the server is offline is decided by
          // asking it again: a failed request (e.g. a 500 for a bad prompt) is not an outage.
          void refreshModels();
          patch((m) => brokenOff(m, e));
        }
      } finally {
        // Done here, so no other tab needs to follow it (an open one finishes on its own).
        patch((m) => ({ ...m, replyId: undefined, replyModel: undefined, retry: undefined, reading: undefined }));
        searching.current.delete(convId);
        endStream(convId, controller);
      }
      const base = prev ? history.slice(0, -1) : history;
      const final: ChatMessage = { ...target, content: reply, ...(toolCalls.length ? { toolCalls } : {}) };
      return { reply, history: [...base, ...joined, final], aborted: controller.signal.aborted, toolCalls };
    },
    [chatSettings, memories, setMemories, models, setServerError, projects, codeSessions, knowledge.bases, conversations, updateConversation, refreshModels, meName, accountName, helper, beginStream, endStream, steerSearch],
  );

  /**
   * `complete`, then the code tool: while the reply ends with Python to run, runs it in
   * the browser, adds the output as a message, and lets GTR answer with it.
   */
  const respond = useCallback(
    async (convId: string, history: ChatMessage[], opts: { title?: string; resume?: boolean; branches?: Branches; model?: string } = {}) => {
      const settings = replyWith(chatSettings, opts.model);
      replyingRef.current.add(convId);
      setReplyingIds((s) => toggleId(s, convId, true));
      try {
        // A message that plainly asks to use the screen, with a model that can't see: switch first, since such a model
        // often says it can't instead of reaching for the screen (lib/desktop/screen.ts asksForScreen).
        const conv = conversationsRef.current.find((c) => c.id === convId);
        const last = history[history.length - 1];
        const to =
          !opts.resume && last?.role === "user" && toolsOf(settings, conv, models).screen && !models.find((m) => m.id === settings.model)?.vision && asksForScreen(last.content)
            ? screenModel(models, settings.model)
            : null;
        if (to) {
          screenSwitch.current = { convId, model: to.id, turn: { history, opts } };
          return "";
        }
        return await respondTurn(convId, history, opts);
      } finally {
        replyingRef.current.delete(convId);
        setReplyingIds((s) => toggleId(s, convId, false));
        // A text-only model tried to use the screen: switch to the model that sees, then ask again (the effect below).
        const sw = screenSwitch.current;
        if (sw?.convId === convId) {
          screenSwitch.current = null;
          setSettings((s) => ({ ...s, model: sw.model }));
          setScreenRedo(sw);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- respondTurn is defined right below and only uses these
    [complete, chatSettings, models, updateConversation],
  );

  // Once the switch to a model that sees has landed, the reply is asked again with it; the first one stays as a version.
  useEffect(() => {
    if (!screenRedo || settings.model !== screenRedo.model || replyingRef.current.has(screenRedo.convId)) return;
    const conv = conversationsRef.current.find((c) => c.id === screenRedo.convId);
    setScreenRedo(null);
    let turn = screenRedo.turn;
    if (!turn) {
      const lastUser = conv && !conv.shared ? conv.messages.findLastIndex((m) => m.role === "user" && !m.codeRun) : -1;
      if (!conv || lastUser < 0) return;
      const head: ChatMessage = { id: createId(), role: "assistant", content: "", createdAt: Date.now() };
      turn = { history: conv.messages.slice(0, lastUser + 1), opts: { branches: forkBranches(conv.messages, lastUser + 1, head) } };
    }
    void respond(screenRedo.convId, turn.history, turn.opts);
  }, [screenRedo, settings.model, respond]);

  const respondTurn = useCallback(
    async (convId: string, history: ChatMessage[], opts: { title?: string; resume?: boolean; branches?: Branches; model?: string } = {}) => {
      const settings = replyWith(chatSettings, opts.model);
      const { model } = opts;
      let result = await complete(convId, history, opts);
      const conv = conversations.find((c) => c.id === convId);
      // Messages queued while the turn works join it before the next tool round (lib/chat/steer.ts). Not in shared
      // chats, where the queue also waits for other people's replies.
      const takeSteers = (): ChatMessage[] => {
        const taken = conv?.shared ? [] : steerable(queueRef.current, convId);
        if (!taken.length) return [];
        const ids = new Set(taken.map((q) => q.id));
        queueRef.current = queueRef.current.filter((q) => !ids.has(q.id));
        setQueue((q) => q.filter((x) => !ids.has(x.id)));
        return taken.map((q) => ({ id: createId(), role: "user", content: q.text, createdAt: Date.now(), steer: true }));
      };
      const set = toolsOf(settings, conv, models, mcpToolsRef.current, mediaKinds(models));
      // The tools this chat offers, as the model saw them: calls are repaired against them (lib/tools/repair.ts).
      const offered = () =>
        chatTools({
          ...settings,
          codeTool: settings.codeTool && pythonRuns(),
          computerAccess: set.computer,
          browserTools: set.browser,
          memoryTools: set.memory,
          skillsTool: set.skills,
          mcpTools: set.mcp as McpToolInfo[],
          mediaTools: [...set.media],
          screenTools: set.screen,
          codeHandoff: set.code,
          outputTool: result.history.some((m) => m.codeRun?.outputId),
          managedPolicy: currentPolicy(),
        }) as ToolSchema[];
      /** Runs one tool call and adds its result to the chat. Returns the result message, and whether it was stopped. */
      const runCall = async (call: ToolCall): Promise<{ done: ChatMessage; stopped: boolean }> => {
        const fixed = repairToolCall(call, offered());
        const name = fixed.name;
        const args = fixed.ok ? fixed.args : {};
        const run: ChatMessage = {
          id: createId(),
          role: "user",
          content: "",
          codeRun: { code: name === "run_python" ? String(args.code ?? "") : describeToolCall(name, args), output: "", ok: true, running: true, toolCallId: call.id, tool: name === "run_python" ? undefined : name },
          createdAt: Date.now(),
        };
        updateConversation(convId, (c) => ({ ...c, messages: [...c.messages, run], updatedAt: Date.now() }));
        const controller = beginStream(convId);
        let out: { output: string; ok: boolean; image?: string; outputId?: string; media?: { kind: MediaKind; id: string }; app?: McpAppCall };
        // Each tool's own limit on what the model reads at once; longer results are saved whole (read_output).
        const kept = async (r: { output: string; ok: boolean; image?: string }, max: number) => ({ ...r, ...(await keepWhole(r.output, createId, max)) });
        // Screen control needs a model that sees (lib/chat/image-describe.ts screenModel): a text-only model's screen call
        // switches the chat to one, and the turn ends here to be asked again with it (respond, above).
        const switchTo = fixed.ok && isScreenTool(name) && !models.find((m) => m.id === settings.model)?.vision ? screenModel(models, settings.model) : null;
        if (!fixed.ok) out = { output: fixed.error, ok: false };
        else if (switchTo) {
          screenSwitch.current = { convId, model: switchTo.id };
          out = { output: `Using your screen needs a model that can see: switched to ${describerName(switchTo)}.`, ok: true };
        } else if (name === "run_python") {
          const r = await runPython(String(args.code ?? ""), controller.signal);
          out = await kept(r, PYTHON_OUTPUT_CHARS);
        } else if (isOutputTool(name)) out = await runOutputTool(args);
        else if (isWebTool(name)) out = await kept(await runWebTool(name, args, controller.signal), FETCH_OUTPUT_CHARS);
        else if (isSkillTool(name))
          out = await loadChatSkill(String(args.name ?? ""), typeof args.file === "string" ? args.file : undefined).then(
            (output) => ({ output, ok: true }),
            (e: unknown) => ({ output: e instanceof Error ? e.message : String(e), ok: false }),
          );
        else if (isMemoryTool(name)) {
          const r = runMemoryTool(name, args, memoriesRef.current, { newId: createId, projectId: conv?.projectId });
          if (r.memories) setMemories(r.memories);
          out = r;
        } else if (isComputerTool(name)) {
          const onAbort = () => void stopComputerTool(call.id);
          controller.signal.addEventListener("abort", onAbort, { once: true });
          out = await kept(await runComputerTool(name, args, { callId: call.id }), COMPUTER_OUTPUT_CHARS);
          controller.signal.removeEventListener("abort", onAbort);
        } else if (isUserBrowserTool(name)) {
          // The extension asks the user about each new site itself (docs/product/browser-extension.md#what-it-asks-and-refuses).
          out = await kept(await runBrowserTool(name, args, controller.signal), BROWSER_OUTPUT_CHARS);
        } else if (isMcpTool(name)) {
          // The desktop app asks before a call that may change something; Stop ends a running call there.
          const onAbort = () => void stopComputerTool(call.id);
          controller.signal.addEventListener("abort", onAbort, { once: true });
          const { app, ...ran } = await runMcpTool(name, args, call.id);
          out = { ...(await kept(ran, COMPUTER_OUTPUT_CHARS)), ...(app ? { app } : {}) };
          controller.signal.removeEventListener("abort", onAbort);
        } else if (isMediaTool(name)) {
          // The user's own provider makes it (app/api/media, capped per day); the file stays in this browser, never in the saved chat.
          out = await generateMedia(name, args, { connection: parseExternalId(settings.model)?.connectionId ?? null, signal: controller.signal }).then(
            async (made) => {
              const id = createId();
              await putFullText(id, `data:${made.mime};base64,${made.data}`);
              return { output: madeNote(name, made, "It is shown to the user in the chat."), ok: true, media: { kind: mediaKindOf(name), id } };
            },
            (e: unknown) => ({ output: e instanceof Error ? e.message : String(e), ok: false }),
          );
        } else if (isHandoffTool(name)) {
          // The user picks the project and confirms in the app's dialog; a stopped reply closes it (docs/product/web.md#continue-in-code).
          const shown = conversationsRef.current.find((c) => c.id === convId);
          out = handoffResult(
            await requestHandoff(
              { id: call.id, goal: String(args.task ?? ""), chat: { title: shown?.title ?? "", messages: (shown?.messages ?? []).filter((m) => m.id !== run.id) }, projectHint: typeof args.project === "string" ? args.project : undefined, via: "tool" },
              controller.signal,
            ),
          );
        } else out = { output: `${name} isn't available.`, ok: false };
        // A screenshot for a model that can't see: described once by one of our vision models (lib/chat/image-describe.ts).
        let imageDescription: string | undefined;
        const describer = out.image ? imageDescriber(models, settings.model) : null;
        if (out.image && describer && !controller.signal.aborted) {
          imageDescription = await describeImage(out.image, describer, controller.signal).catch((e: unknown) => {
            if (!controller.signal.aborted) out = { ...out, ok: false, output: `${out.output}\n${e instanceof Error ? e.message : String(e)}` };
            return undefined;
          });
        }
        endStream(convId, controller);
        const done: ChatMessage = {
          ...run,
          codeRun: {
            ...run.codeRun!,
            output: out.output,
            ok: out.ok,
            running: false,
            ...(out.image ? { image: out.image } : {}),
            ...(imageDescription ? { imageDescription } : {}),
            ...(out.outputId ? { outputId: out.outputId } : {}),
            ...(out.media ? { media: out.media } : {}),
            ...(out.app ? { app: out.app } : {}),
          },
        };
        updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === run.id ? done : m)) }));
        return { done, stopped: controller.signal.aborted || !!switchTo };
      };
      // Web, memory, skill, computer and Python tools (lib/tools/chat-tools.ts); the desktop app asks before each computer call.
      // Python calls share the rounds but have their own, smaller limit.
      let pythonRounds = 0;
      for (let round = 0; round < toolRounds(settings.toolRounds) && !result.aborted; round++) {
        const calls = result.toolCalls;
        const python = calls.some((c) => resolveToolName(c.name, ["run_python"]));
        if (!calls.length || (python && pythonRounds >= MAX_CODE_ROUNDS)) break;
        if (python) pythonRounds++;
        let next = result.history;
        let stopped = false;
        for (const call of calls) {
          const r = await runCall(call);
          next = [...next, r.done];
          if (r.stopped) {
            stopped = true;
            break;
          }
        }
        if (stopped) return result.reply;
        const steers = takeSteers();
        result = await complete(convId, [...next, ...steers], { noSearch: !steers.length, model });
      }
      // A python block at the end of the reply instead of a tool call (models without tool calling).
      for (; settings.codeTool && pythonRuns() && !toolOff(currentPolicy(), "run_python") && !result.toolCalls.length && pythonRounds < MAX_CODE_ROUNDS && !result.aborted; pythonRounds++) {
        const code = codeToRun(result.reply);
        if (!code) break;
        const run: ChatMessage = {
          id: createId(),
          role: "user",
          content: "",
          codeRun: { code, output: "", ok: true, running: true },
          createdAt: Date.now(),
        };
        updateConversation(convId, (c) => ({ ...c, messages: [...c.messages, run], updatedAt: Date.now() }));
        const controller = beginStream(convId);
        const ran = await runPython(code, controller.signal);
        const out = { ...ran, ...(await keepWhole(ran.output, createId, PYTHON_OUTPUT_CHARS)) };
        endStream(convId, controller);
        const done: ChatMessage = {
          ...run,
          codeRun: { ...run.codeRun!, output: out.output, ok: out.ok, running: false, ...(out.outputId ? { outputId: out.outputId } : {}) },
        };
        updateConversation(convId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === run.id ? done : m)) }));
        // Stopped, or Python is unavailable (nothing for GTR to read back).
        if (controller.signal.aborted || out.unavailable) break;
        const steers = takeSteers();
        result = await complete(convId, [...result.history, done, ...steers], { noSearch: !steers.length, model });
      }
      // The rounds ran out while the model still wanted tools: every call gets a "not run" result, then one
      // more reply with tools off, so it answers with what it has instead of stopping mid-way.
      if (result.toolCalls.length && !result.aborted) {
        const notes: ChatMessage[] = result.toolCalls.map((call) => {
          const name = repairToolCall(call, offered()).name;
          return {
            id: createId(),
            role: "user",
            content: "",
            codeRun: { code: "Not run", output: TOOL_LIMIT_NOTE, ok: true, toolCallId: call.id, tool: name },
            createdAt: Date.now(),
          };
        });
        updateConversation(convId, (c) => ({ ...c, messages: [...c.messages, ...notes], updatedAt: Date.now() }));
        result = await complete(convId, [...result.history, ...notes], { noSearch: true, noTools: true, model });
      }
      const last = result.history.at(-1);
      if (!result.aborted && last) summarizeAhead(convId, last);
      return result.reply;
    },
    [complete, chatSettings, models, conversations, updateConversation, beginStream, endStream, memoriesRef, setMemories, summarizeAhead],
  );

  /** Has the chosen model read what a message in the open chat starts with (hooks/use-read-ahead.ts). */
  const readChatAhead = useCallback(async () => {
    if (activeId && !aborts.current.size) await complete(activeId, [{ id: "read-ahead", role: "user", content: "Hi" }], { readAhead: true });
  }, [activeId, complete]);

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
      // Counts only (docs/product/analytics.md#app-events): which kind of model, never which one or what was said.
      if (!active.messages.length) {
        const chosen = models.find((m) => m.id === settings.model);
        track("chat_started", { provider: chosen && isLocalModel(chosen) ? "local" : isExternalModel(settings.model) ? "own" : "hosted" });
      }
      if (settings.research || settings.webSearch) track("web_search", { mode: settings.research ? "research" : "on" });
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
    [active, respond, helper, settings.memory, settings.model, settings.research, settings.webSearch, models, updateConversation, memoriesRef, setMemories],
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

  /**
   * Asks for a new reply to the last message; the old reply stays as a version (‹ 1/2 ›). With `model`, that model
   * writes this one reply (tool rounds included) and the chat's own model stays picked.
   */
  const regenerate = useCallback(async (model?: string) => {
    // Shared chats have one version of everything: the others can't see local versions.
    if (!active || isStreaming || active.shared || replyingRef.current.has(active.id)) return;
    const lastUser = active.messages.findLastIndex((m) => m.role === "user" && !m.codeRun);
    if (lastUser < 0) return;
    const head: ChatMessage = { id: createId(), role: "assistant", content: "", createdAt: Date.now() };
    const branches = forkBranches(active.messages, lastUser + 1, head);
    await respond(active.id, active.messages.slice(0, lastUser + 1), { branches, model });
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

  /** The knowledge bases a chat searches (docs/product/web.md#knowledge-bases). */
  const setChatKnowledge = useCallback((id: string, ids: string[]) => updateConversation(id, (c) => ({ ...c, knowledge: ids.length ? ids : undefined })), [updateConversation]);

  const togglePin = useCallback(
    (id: string) => updateConversation(id, (c) => ({ ...c, pinned: !c.pinned })),
    [updateConversation],
  );

  const setPinned = useCallback(
    (id: string, pinned: boolean) => updateConversation(id, (c) => (!!c.pinned === pinned ? c : { ...c, pinned })),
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
            noStore: !!active?.private,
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
            // The edit is the user's own text and code, not a reply.
            verbatim: true,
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
        return error ?? (controller.signal.aborted ? null : tc("noEdit"));
      }
      updateConversation(convId, (c) =>
        c.canvas ? { ...c, canvas: withVersion({ ...c.canvas, content: original }, range ? applyEdit(original, range, edit) : edit) } : c,
      );
      return null;
    },
    [active, isStreaming, settings, updateConversation, beginStream, endStream, tc],
  );

  /** Realtime voice (docs/product/web.md#realtime-voice): a spoken turn kept in the chat as text, without a request. */
  const addSpoken = useCallback(
    (role: "user" | "assistant", text: string) => {
      if (!activeId || !text.trim()) return;
      updateConversation(activeId, (c) => ({ ...c, messages: [...c.messages, { id: createId(), role, content: text.trim() }], updatedAt: Date.now() }));
    },
    [activeId, updateConversation],
  );

  return {
    readChatAhead,
    addSpoken,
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
    /** Code sessions synced to the account (docs/product/sync.md#code-sessions), for projects' linked folders. */
    codeSessions,
    /** Sharing projects with other accounts: share, stop sharing or leave. */
    projectShares,
    knowledge,
    setChatKnowledge,
    saveProject,
    updateProject,
    deleteProject,
    clearMemories,
    models,
    serverError,
    refreshModels,
    isStreaming,
    /** Every chat text is streaming into, and every one with a turn running. */
    streamingIds,
    replyingIds,
    /** A turn is running (or someone else's reply in a shared chat): new messages are queued. */
    busy,
    queue: queue.filter((q) => q.convId === activeId),
    sendNow,
    unqueue,
    send,
    sync,
    accountSync,
    schedules,
    regenerate,
    switchBranch,
    editMessage,
    continueReply,
    renameChat,
    togglePin,
    setPinned,
    moveChat,
    importChats,
    stop,
    newChat,
    deleteChat,
    clearAll,
  };
}
