export type Role = "system" | "user" | "assistant";

/** A file the user attached, already converted to text in the browser. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: "text" | "pdf";
  text: string;
  truncated: boolean;
}

/** How a reply was generated; shown under assistant messages. */
export interface ReplyStats {
  /** Completion tokens (exact when the server reports usage, else streamed chunks). */
  tokens: number;
  /** Milliseconds from the first token to the last. */
  ms: number;
}

/** A web page the search layer found and gave the model; cited as [n]. */
export interface SearchSource {
  n: number;
  title: string;
  url: string;
  snippet: string;
}

/** Web search progress and results for one assistant reply. */
export interface SearchInfo {
  status: "searching" | "reading" | "done" | "failed";
  queries?: string[];
  sources?: SearchSource[];
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  attachments?: Attachment[];
  /** Assistant only: why generation ended ("length" = hit max tokens, can continue). */
  finish?: FinishReason;
  stats?: ReplyStats;
  /** Assistant only: the web search behind this reply, if search was on. */
  search?: SearchInfo;
  /** Unix ms when the message was created. */
  createdAt?: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
  pinned?: boolean;
}

export interface ChatSettings {
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  /** Search the web (SearXNG + our search layer) before answering. */
  webSearch: boolean;
}

export type FinishReason = "stop" | "length" | null;
