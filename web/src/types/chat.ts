import type { McpToolInfo } from "@/lib/agent/tools";
import type { ReadProgress } from "@/lib/chat/sse";
import type { ProjectColorId, ProjectIconId } from "@/lib/chat/project-look";
import type { ManagedPolicy } from "@/lib/managed-policy";
import type { MediaKind } from "@/lib/media/media";
import type { ModelOptions } from "@/lib/models/model-options";
import type { ModelPreset } from "@/lib/models/presets";
import type { McpAppCall } from "@/lib/tools/mcp-tools";

export type Role = "system" | "user" | "assistant";

/** A file the user attached, converted in the browser: text for documents, a small JPEG for images. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: "text" | "pdf" | "image" | "video";
  /** Document text ("" for images and videos). */
  text: string;
  /** `text` is only the opening part of the document. */
  truncated: boolean;
  /** The whole text was kept in the browser it was attached in (lib/chat/file-store.ts) and is searched there. */
  full?: boolean;
  /** Images only: the picture as a `data:image/jpeg` URL, scaled down to at most 1024 px. */
  dataUrl?: string;
  /** Images only: what a vision model saw in it, sent instead of the picture to a model that can't see (lib/chat/image-describe.ts). */
  description?: string;
  /** Images only: the name of the model that wrote `description`. */
  describedBy?: string;
  /** Videos only: length in seconds. The video itself stays in this browser (lib/chat/file-store.ts), never in the saved chat. */
  duration?: number;
  /** Folder uploads: the path inside the folder. */
  path?: string;
}

/** Python that GTR wrote and the browser ran (the code tool). */
export interface CodeRun {
  code: string;
  output: string;
  ok: boolean;
  /** Still running in the browser. */
  running?: boolean;
  /** Set when the model called the tool (sent back as a `tool` message); unset for the plain-code fallback. */
  toolCallId?: string;
  /** A tool call other than Python (web, memory or computer access, docs/product/web.md#tools); `code` is its one-line summary. */
  tool?: string;
  /** take_screenshot, screen_screenshot: the screen as a data URL, sent to the model as an image after the tool result. */
  image?: string;
  /** For a model that can't see: the screenshot described by one of our vision models (lib/chat/image-describe.ts), sent instead. */
  imageDescription?: string;
  /** generate_image / generate_video: what was made, kept in this browser under `id` as a data URL (lib/chat/file-store.ts). */
  media?: { kind: MediaKind; id: string };
  /** An MCP server's page for this result (docs/product/code.md#mcp-apps), shown open; never sent to the model. */
  app?: McpAppCall;
  /** The output was long: `output` is its head and tail, the whole of it is kept in this browser under this id (lib/tools/tool-output.ts). */
  outputId?: string;
}

/** A function call the model made (OpenAI format, arguments as a JSON string). */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** What a memory is about; picks what is always given to GTR and how Settings groups it (lib/chat/memory.ts). */
export type MemoryCategory = "identity" | "preference" | "work" | "project" | "relationship" | "other";

/**
 * A fact GTR remembers about the user across chats (stored in this browser only).
 * Fields after `createdAt` are optional so memories saved before they existed still load.
 */
export interface Memory {
  id: string;
  text: string;
  createdAt: number;
  /** Last time the text changed (GTR updated it, or you edited it). */
  updatedAt?: number;
  category?: MemoryCategory;
  /** Always given to GTR, never changed or forgotten by GTR, never evicted. */
  pinned?: boolean;
  /** "manual": you added or edited it. "auto": GTR picked it up from a chat. */
  source?: "auto" | "manual";
  /** Only used in this project's chats; unset = every chat. */
  projectId?: string;
  /** Last time it was given to GTR, and how many replies it has been given to. */
  lastUsedAt?: number;
  uses?: number;
}

/** A change GTR made to its memory after a reply, shown under that reply. */
export interface MemoryChange {
  kind: "added" | "updated" | "forgot";
  text: string;
}

/** How a reply was generated; shown under assistant messages. */
export interface ReplyStats {
  /** Completion tokens (exact when the server reports usage, else streamed chunks). */
  tokens: number;
  /** Milliseconds from the first token to the last. */
  ms: number;
  /** Prompt tokens the server reported for this reply: how much context it read (the context meter). */
  prompt?: number;
  /** The model that wrote it (docs/product/web.md#usage-and-cost). */
  model?: string;
  /** Prompt tokens of every request behind this reply (a continued reply's parts added up), for its cost. */
  input?: number;
  /** The server reported no usage, so `tokens` counts streamed chunks and `input` is missing. */
  estimated?: boolean;
  /** US dollars at the provider's list price when the reply was written: the user's own keys only. */
  cost?: number;
}

/** A web page the search layer found and gave the model; cited as [n]. */
export interface SearchSource {
  n: number;
  title: string;
  url: string;
  snippet: string;
  /** Publication date (YYYY-MM-DD) when the search engine or the URL gives one. */
  published?: string;
  /** The numbers in the text the model saw for this source, for checking the reply's figures (lib/search/verify.ts). */
  figures?: string[];
  /** The capitalised words (names) in that text, lowercased, for checking the reply's names. */
  names?: string[];
}

/** Web search progress and results for one assistant reply. */
export interface SearchInfo {
  status: "searching" | "reading" | "done" | "failed" | "stopped";
  /** Deep research (several search rounds); `round` is the current one. */
  research?: boolean;
  round?: number;
  /** The pages the user linked in the message were read (no search). */
  links?: boolean;
  /** The search words went to the NeuralGTR service: the desktop app's search, unless the user chose another engine. */
  service?: boolean;
  queries?: string[];
  sources?: SearchSource[];
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  attachments?: Attachment[];
  /** Assistant only: why generation ended ("length" = hit max tokens, can continue; "stopped" = you pressed Stop). */
  finish?: FinishReason;
  /** Assistant only: what broke the reply off after it had started, in words for the user. It can continue. */
  cut?: string;
  stats?: ReplyStats;
  /** Assistant only: the web search behind this reply, if search was on. */
  search?: SearchInfo;
  /** Assistant only: the documents of your knowledge bases it was given passages from. */
  knowledge?: string[];
  /** Assistant only: the model's reasoning when Think was on. */
  reasoning?: string;
  /** Assistant only: what GTR saved, updated or forgot after this reply ("Memory updated"). */
  memory?: MemoryChange[];
  /** User role, sent by the app: the result of running the code in the reply before it. */
  codeRun?: CodeRun;
  /**
   * Assistant only: set while the reply is being written on the server (lib/server/replies.ts),
   * so a tab opened meanwhile, or this one after a reload, follows it there instead of showing it cut off.
   */
  replyId?: string;
  /** Assistant only, with `replyId`: the model writing the reply, so a tab that follows it can count and price it. */
  replyModel?: string;
  /** Assistant only, while waiting to try again (a lost connection, a rate limit): what the reply shows instead of the dots' line. Never saved. */
  retry?: string;
  /** Assistant only, before the first words: how much of the chat a model on this computer has read. Never saved. */
  reading?: ReadProgress;
  /** Assistant only: tools the model called in this turn. */
  toolCalls?: ToolCall[];
  /** Unix ms when the message was created. */
  createdAt?: number;
  /** First message of an edited or regenerated tail: every version of the tail from here (lib/chat/branches.ts). */
  branches?: Branches;
  /** Sent while a reply was working and added to it between tool rounds or into its search (docs/product/web.md#message-queue). */
  steer?: boolean;
  /** Asked by a schedule on the server, not typed now (docs/product/web.md#scheduled-chats). */
  scheduled?: boolean;
  /** Shared chats only (docs/product/sharing.md): who wrote it (unset while it is still only in this browser). */
  author?: { id: string | null; name: string };
  /** Shared chats only: its place in the chat on the server, and when it last changed there. */
  seq?: number;
  updatedAt?: number;
}

/** The versions of a conversation tail; `tails[index]` is the one shown (kept current on switch). */
export interface Branches {
  tails: ChatMessage[][];
  index: number;
}

/** A document or code file beside the chat that the user and GTR edit in place (lib/chat/canvas.ts). */
export interface Canvas {
  title: string;
  /** "markdown" for documents, else the code's language (python, html, ...). */
  language: string;
  content: string;
  /** Earlier contents, oldest first (Undo goes back one). */
  versions: string[];
  /** Shown beside the chat; GTR sees the canvas only while it is open. */
  open: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
  pinned?: boolean;
  /** The chat's canvas, if one was opened. */
  canvas?: Canvas;
  /** Set once GTR or the user has named the chat; until then GTR tries after each of the first replies. */
  named?: boolean;
  /** The project this chat belongs to (its instructions and files apply). */
  projectId?: string;
  /** Knowledge bases this chat searches, by id, on top of its project's. */
  knowledge?: string[];
  /**
   * Private (incognito) chat: never saved, not in the history, doesn't use or add to
   * memory, and gone once you leave it.
   */
  private?: boolean;
  /** A shared or group chat (docs/product/sharing.md): its id on the server and your role in it. */
  shared?: SharedInfo;
  /** Long chats: a summary of the turns that no longer fit the model's context (lib/chat/context.ts). */
  summary?: ChatSummary;
}

/** A running summary of a chat's older turns, up to and including message `upTo`. */
export interface ChatSummary {
  text: string;
  upTo: string;
}

/** What this browser knows about a shared chat (the server has the rest). */
export interface SharedInfo {
  id: string;
  role: "owner" | "member";
  /** People in the chat, the owner included. */
  members: number;
  ownerName: string;
  linkOn: boolean;
}

/** One document of a knowledge base. Its text never changes under its id: reading a link again makes a new one. */
export interface KnowledgeSource {
  id: string;
  name: string;
  kind: "file" | "link";
  /** Folder uploads: the path inside the folder. */
  path?: string;
  /** Links: the page's address. */
  url?: string;
  /** Characters of text kept. */
  chars: number;
  /** The document was longer than one source holds (lib/knowledge/knowledge.ts), so its end is missing. */
  cut?: boolean;
  addedAt: number;
}

/** A named collection of documents that chats and projects search (docs/product/web.md#knowledge-bases). The texts are in lib/knowledge/store.ts. */
export interface KnowledgeBase {
  id: string;
  name: string;
  sources: KnowledgeSource[];
  createdAt: number;
  /** Kept in the account too, encrypted (docs/product/sync.md#knowledge-bases). Off: only on this device. */
  sync?: boolean;
}

/**
 * A Code project (a folder on one computer) a project is linked to (docs/product/web.md#projects): its sessions are
 * listed on the project's page, and their turns get the project's instructions and memories.
 */
export interface ProjectCodeLink {
  /** The computer's id in the account (desktop `code:info`), and its name when linked. */
  computer: string;
  computerName: string;
  /** The Code project's id on that computer, and its name (never its path). */
  project: string;
  name: string;
}

/** A project shared with other accounts (docs/product/sharing.md#shared-projects), as this browser knows it. */
export interface ProjectShare {
  id: string;
  role: "owner" | "member";
  ownerName: string;
  /** Everyone in it, the owner included. */
  members: number;
  /** The server's stamp of the copy this browser last took or sent. */
  syncedAt?: number;
  /** Changed here and not sent yet (lib/sharing/projects.ts `markChanged`). */
  dirty?: boolean;
}

/** A workspace: instructions, files, memories and chats that belong together, in chats and in Code. */
export interface Project {
  id: string;
  name: string;
  /** One line under the name on the project's page. */
  description?: string;
  /** Its tile: an icon id and a colour id from lib/chat/project-look.ts; a grey folder when unset. */
  icon?: ProjectIconId;
  color?: ProjectColorId;
  /** Added to the system prompt of the project's chats. */
  instructions: string;
  /** Documents GTR reads in every chat of the project (long ones by matching excerpts). */
  files: Attachment[];
  /** Knowledge bases every chat of the project searches, by id. */
  knowledge?: string[];
  /** Code projects linked to it, one per computer at most. */
  code?: ProjectCodeLink[];
  /** Set while it is shared with other accounts; its name, description, instructions and files then live on the server. */
  shared?: ProjectShare;
  createdAt: number;
  /** Last change to what members share (name, description, instructions, files). */
  updatedAt?: number;
}

/** Dollar limits on what the user's own keys spend; unset or 0 is no limit. */
export interface SpendLimits {
  chat?: number;
  day?: number;
}

export interface ChatSettings {
  model: string;
  /** A private chat: a local model is asked to keep none of it (`store: false`). */
  noStore?: boolean;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  /** Always search the web (SearXNG + our search layer) before answering (the composer's Search button). */
  webSearch: boolean;
  /** When `webSearch` is off, let GTR decide per message whether to search. */
  autoSearch: boolean;
  /** Let the model reason before answering (the composer's Think button; Qwen3.5-based models). */
  think: boolean;
  /** Let GTR run Python in the browser (Pyodide) for exact math and data work. */
  codeTool: boolean;
  /**
   * NeuralGTR Desktop only: let the model run terminal commands and read, list and write files on this computer
   * (docs/product/code.md#computer-access). On by default; the app asks before every call. Never in shared chats.
   */
  computerAccess: boolean;
  /**
   * NeuralGTR Desktop only: offer the tools of your MCP servers (Settings → Code) in chats
   * (docs/product/code.md#mcp-servers-in-chats). On by default; a tool that may change something is asked about
   * on every call unless the user ticked "Don't ask again" for it. Never in shared chats.
   */
  mcpInChats: boolean;
  /** The set of defaults these were saved with (lib/chat/conversation-store.ts `currentDefaults`). */
  defaults?: number;
  /** Per request, set by use-chat (never saved): the MCP tools to offer (lib/tools/mcp-tools.ts). */
  mcpTools?: McpToolInfo[];
  /** Per request, set by use-chat (never saved): offer the memory tools (remember, forget, recall; docs/product/memory.md#memory-tools). */
  memoryTools?: boolean;
  /**
   * Per request, set by use-chat (never saved): offer `recall` too, when some memories were left out of the prompt.
   * When they all fit there is nothing for it to find, and a model asked "what's my name" would look up what it was given.
   */
  memoryRecall?: boolean;
  /** Per request, set by use-chat (never saved): offer the user's browser (the extension is connected; lib/browser/client.ts). */
  browserTools?: boolean;
  /** Per request, set by use-chat (never saved): what the user's providers can make (generate_image / generate_video, lib/media/media.ts). */
  mediaTools?: MediaKind[];
  /** Per request, set by use-chat (never saved): offer the skill tool (there are skills to list). */
  skillsTool?: boolean;
  /** Per request, set by use-chat (never saved): offer read_output (a tool result in this chat was cut and saved). */
  outputTool?: boolean;
  /** Per request, set by use-chat (never saved): a team's managed policy, whose turned-off tools aren't offered (desktop app). */
  managedPolicy?: ManagedPolicy | null;
  /** Per request, set by use-chat (never saved): no tools at all (the last answer after the tool rounds ran out). */
  noTools?: boolean;
  /** Skills in chats (docs/product/web.md#skills): list them to the model and run them with /name. */
  skills: boolean;
  /** Which key sends a message, in chats and Code ("enter", or "mod-enter" for Cmd/Ctrl+Enter); the other adds a line. */
  sendKey?: "enter" | "mod-enter";
  /** Rounds of tool calls per message (Settings → Tools; lib/tools/chat-tools.ts toolRounds). */
  toolRounds?: number;
  /** Read the pages of links pasted into a message before answering. */
  readLinks: boolean;
  /**
   * Show [n] citation numbers in search replies (and in copied text) and the warnings under them about figures not
   * found in the cited sources. Off by default: replies read and copy clean; the Sources list always shows.
   */
  citations?: boolean;
  /** Tell GTR it can answer with tables, charts, diagrams, quizzes and flashcards (docs/product/web.md#visual-answers). */
  visuals: boolean;
  /** Remember facts about the user across chats. */
  memory: boolean;
  /**
   * Where memories are kept when signed in: "account" (the default) syncs them, encrypted; "device" keeps each device's
   * own and takes them out of the account. Synced itself, so the choice is the account's (docs/product/sync.md#memories).
   */
  memorySync?: "account" | "device";
  /** When a message refers to an earlier chat ("like we discussed"), find it in the history and give GTR the relevant part. */
  chatRecall: boolean;
  /** Deep research: several rounds of searching and a long, cited report (the composer's Research button). */
  research: boolean;
  /** Voice mode speaks with the natural Kokoro voice (in-browser); off uses the system voice. */
  naturalVoice: boolean;
  /** The language voice input expects ("auto" detects it every turn; a fixed one is about 0.8 s faster per turn). */
  voiceLanguage: string;
  /**
   * Voice mode talks to OpenAI's realtime model (speech to speech) when the chat's model is on an OpenAI connection
   * (docs/product/web.md#realtime-voice); off, or with any other model, it transcribes, asks the model and reads aloud.
   */
  realtimeVoice: boolean;
  /** The realtime model's voice. */
  realtimeVoiceName: string;
  /** The realtime model and the transcription model on the OpenAI connection ("" = today's defaults, lib/voice/realtime-request.ts). */
  realtimeModel: string;
  realtimeTranscribeModel: string;
  /** Where the user is, as they typed it or Detect found it ("" = unset; GTR then goes by the time zone). */
  location: string;
  /** First-run feature tips next to their controls (docs/product/web.md#tips; Settings -> General -> Show tips). */
  tips: boolean;
  /** The model for titles, memory and chat summaries ("" = the chat's own model). */
  helperModel: string;
  /** Per-model options by model id (lib/models/model-options.ts). */
  modelOptions: Record<string, ModelOptions>;
  /** Saved models with their own name, instructions, options and knowledge (lib/models/presets.ts). */
  presets?: ModelPreset[];
  /** The picked preset's id; it applies while `model` is still its model. */
  preset?: string;
  /** External model ids typed by hand in the picker (`ext:<connection>:<model>`), for models a provider doesn't list. */
  customModels: string[];
  /**
   * Spending limits for the user's own keys, in US dollars at list price (docs/product/web.md#spending-limits):
   * per chat and per day. A reply on a priced model isn't sent once one is reached.
   */
  spendLimits?: SpendLimits;
  /** Tips already closed, by id (lib/feature-tips.ts); they never show again. */
  tipsSeen: string[];
  /**
   * False once the person turned analytics off in Settings (docs/product/analytics.md#turning-it-off). Synced, so their
   * other signed-in devices turn it off too; it never turns a browser back on by itself.
   */
  analytics?: boolean;
}

/** "stopped" is set by the app when you stop a reply; providers only send "stop" and "length". */
export type FinishReason = "stop" | "length" | "stopped" | null;
