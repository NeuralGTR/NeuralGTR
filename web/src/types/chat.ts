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

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  attachments?: Attachment[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface ChatSettings {
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
}

export type FinishReason = "stop" | "length" | null;
