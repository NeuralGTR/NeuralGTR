import { normalizeMemories } from "@/lib/chat/memory";
import { formatter, translator } from "@/lib/i18n/core";
import { cleanOptions, cleanCustomModels } from "@/lib/models/model-options";
import { cleanPresets } from "@/lib/models/presets";
import type { ChatSettings, Conversation, Memory, Project, SpendLimits } from "@/types/chat";
import { uuid } from "@/lib/secure-context";

const CONVERSATIONS_KEY = "neuralgtr.conversations.v1";
const SETTINGS_KEY = "neuralgtr.settings.v1";
const MEMORY_KEY = "neuralgtr.memory.v1";
const PROJECTS_KEY = "neuralgtr.projects.v1";

export const DEFAULT_SETTINGS: ChatSettings = {
  model: "",
  temperature: 0.7,
  maxTokens: 4096, // the usual default reply budget of chat apps and APIs
  systemPrompt: "",
  webSearch: false,
  autoSearch: true,
  think: false,
  codeTool: true,
  computerAccess: true,
  mcpInChats: true,
  defaults: 2,
  skills: true,
  readLinks: true,
  visuals: true,
  citations: false,
  memory: true,
  chatRecall: true,
  research: false,
  naturalVoice: true,
  voiceLanguage: "auto",
  realtimeVoice: false,
  realtimeVoiceName: "marin",
  realtimeModel: "",
  realtimeTranscribeModel: "",
  location: "",
  tips: true,
  tipsSeen: [],
  helperModel: "",
  modelOptions: {},
  customModels: [],
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the app keeps working without persistence.
  }
}

/**
 * Saved chats. Nothing is streaming on load, so a search still marked as running (the
 * page was closed or the reply stopped mid-search) is shown as stopped.
 */
export const loadConversations = () =>
  read<Conversation[]>(CONVERSATIONS_KEY, []).map((c) =>
    c.messages.some((m) => m.search?.status === "searching" || m.search?.status === "reading")
      ? {
          ...c,
          messages: c.messages.map((m) =>
            m.search?.status === "searching" || m.search?.status === "reading"
              ? { ...m, search: { ...m.search, status: "stopped" as const } }
              : m,
          ),
        }
      : c,
  );
/**
 * The chats a new page starts with: a blank chat is open, as in other chat apps, not the last
 * chat you had open. An existing blank chat outside any project is reused; otherwise `blank()`
 * makes one at the top. Returns the list and the id to open.
 */
export function withBlankChat(list: Conversation[], blank: () => Conversation): { list: Conversation[]; openId: string } {
  const empty = list.find((c) => c.messages.length === 0 && !c.private && !c.projectId);
  if (empty) return { list, openId: empty.id };
  const conv = blank();
  return { list: [conv, ...list], openId: conv.id };
}

/** Saves the chats, leaving out private ones: they never reach storage. */
export const saveConversations = (c: Conversation[]) => write(CONVERSATIONS_KEY, c.filter((x) => !x.private));
/**
 * Settings saved (or synced from a device) before a default changed: every save stores every field, so the changed ones
 * are left out once and take the new default; what the user picks after that is kept. 2: connectors in chats are on
 * (2026-12-21).
 */
export function currentDefaults(saved: Partial<ChatSettings>): Partial<ChatSettings> {
  if ((saved.defaults ?? 1) >= 2) return saved;
  const { mcpInChats: _was, ...rest } = saved;
  void _was;
  return { ...rest, defaults: 2 };
}

export const loadSettings = (): ChatSettings => {
  const saved = currentDefaults(read<Partial<ChatSettings>>(SETTINGS_KEY, {}));
  // 256 was the default until 2026-11-25 and every save stored it, so it moves to the new default.
  if (saved.maxTokens === 256) delete saved.maxTokens;
  return cleanSettings(saved);
};

/** Settings with every default filled in, and the parts with a shape of their own checked. */
export const cleanSettings = (saved: Partial<ChatSettings>): ChatSettings => ({
  ...DEFAULT_SETTINGS,
  ...saved,
  modelOptions: cleanOptions(saved.modelOptions),
  helperModel: typeof saved.helperModel === "string" ? saved.helperModel : "",
  customModels: cleanCustomModels(saved.customModels),
  presets: cleanPresets(saved.presets),
  spendLimits: cleanLimits(saved.spendLimits),
});

/** Saved (or imported) spending limits: positive dollar amounts only, anything else is no limit. */
function cleanLimits(v: unknown): SpendLimits | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const pick = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : undefined);
  const out: SpendLimits = { chat: pick(o.chat), day: pick(o.day) };
  return out.chat || out.day ? out : undefined;
}
export const saveSettings = (s: ChatSettings) => write(SETTINGS_KEY, s);

/** Memories, with defaults filled in for ones saved by older versions (same key: the format only gained optional fields). */
export const loadMemories = () => normalizeMemories(read<Memory[]>(MEMORY_KEY, []));
export const saveMemories = (m: Memory[]) => write(MEMORY_KEY, m);

/** The chat moved into `projectId`'s project, or out of any project when it is undefined. Its place in history is kept. */
export function moveToProject(c: Conversation, projectId?: string): Conversation {
  const { projectId: _old, ...rest } = c;
  void _old;
  return projectId ? { ...rest, projectId } : rest;
}

export const loadProjects = () => read<Project[]>(PROJECTS_KEY, []);
export const saveProjects = (p: Project[]) => write(PROJECTS_KEY, p);

export function createId(): string {
  return uuid();
}

export function titleFrom(text: string): string {
  const tr = translator("chat");
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > 40 ? `${t.slice(0, 40)}…` : t || tr("chatApp.newChat");
}

/**
 * A private chat kept as a normal one ("Save chat"): no longer private, so it is stored and
 * listed, titled from its first message until the model names it.
 */
export function savePrivate(c: Conversation, now = Date.now()): Conversation {
  const { private: _private, ...rest } = c;
  void _private;
  const first = c.messages.find((m) => m.role === "user" && !m.codeRun);
  const t = translator("chat");
  const title = first ? titleFrom(first.content || formatter().list((first.attachments ?? []).map((a) => a.name), "unit")) : t("chatApp.newChat");
  return { ...rest, title, updatedAt: now };
}
