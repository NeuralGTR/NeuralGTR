import type { Attachment, ChatMessage } from "@/types/chat";
import type { ProjectColorId, ProjectIconId } from "@/lib/chat/project-look";
import type { SharedSessionContent } from "@/lib/agent/session-share";
import { translator } from "@/lib/i18n/core";

/** Shared and group chats (docs/product/sharing.md): the shapes the routes send and the browser reads. */

export type SharedRole = "owner" | "member";

/** Who wrote a shared message: the sender, or for a reply, the person whose message GTR answered. */
export interface SharedAuthor {
  /** Null once that account was deleted. */
  id: string | null;
  name: string;
}

/** A message as stored on the server: the chat message plus who wrote it and its place in the chat. */
export type SharedMessage = ChatMessage & { author: SharedAuthor; seq: number; updatedAt: number };

export interface SharedMember {
  id: string;
  name: string;
  /** Shown to the owner only (they added people by email); empty for everyone else. */
  email: string;
  role: SharedRole;
  addedAt: number;
}

/** One row of "Shared with you" / "Shared by you". */
export interface SharedChatSummary {
  id: string;
  title: string;
  role: SharedRole;
  owner: { id: string; name: string };
  members: number;
  link: boolean;
  updatedAt: number;
  /** The shared project it is shared with (its members are the project's), if any. */
  project?: string | null;
}

/** What members of a shared project share (docs/product/sharing.md#shared-projects); memories, knowledge and Code links stay each person's. */
export interface SharedProjectData {
  name: string;
  description: string;
  icon?: ProjectIconId;
  color?: ProjectColorId;
  instructions: string;
  files: Attachment[];
}

export interface SharedProjectSummary {
  id: string;
  role: SharedRole;
  owner: { id: string; name: string };
  members: number;
  data: SharedProjectData;
  updatedAt: number;
}

export interface SharedProjectDetail extends Omit<SharedProjectSummary, "members"> {
  members: SharedMember[];
}

/** Limits on shared projects (docs/product/sharing.md#limits). */
export const SHARED_PROJECT_LIMITS = {
  members: 20,
  projectsPerOwner: 50,
  /** The project's data as JSON, files included. */
  bytes: 8 * 1024 * 1024,
};

export interface SharedChatDetail extends Omit<SharedChatSummary, "members" | "link"> {
  members: SharedMember[];
  messages: SharedMessage[];
  /** The read-only link token (owner only; null when there is no link or you are not the owner). */
  link: string | null;
  /** Anyone with the link can read the chat (everyone sees whether it is on). */
  linkOn: boolean;
}

/** What a read-only link shows: no ids, no emails. */
export interface SharedLinkView {
  title: string;
  messages: (Pick<ChatMessage, "id" | "role" | "content" | "attachments" | "search" | "codeRun" | "createdAt"> & { author: string })[];
  updatedAt: number;
}

/** A Code session shared as a link (docs/product/sharing.md#code-session-links), as its owner sees it. */
export interface SharedCodeSession {
  id: string;
  title: string;
  /** The link's token; null once an admin removed it. */
  link: string | null;
  /** The changed lines are shared, not only which files changed. */
  diffs: boolean;
  /** When the session last changed as the link shows it (the session's own time, from its computer). */
  sessionUpdatedAt: number;
  status: "active" | "removed";
  removedReason: string;
  createdAt: number;
  updatedAt: number;
}

/** What `/api/share/[token]` answers: a shared chat, or a shared Code session. */
export type LinkView = ({ kind: "chat" } & SharedLinkView) | { kind: "code"; session: SharedSessionContent };

/** Live updates on /api/shared/[id]/events. */
export type SharedEvent =
  | { type: "messages"; messages: SharedMessage[] }
  | { type: "deleted"; id: string }
  | { type: "chat"; title: string }
  | { type: "members"; members: number }
  | { type: "removed"; reason: string };

export const REPORT_REASONS = ["illegal", "harassment", "privacy", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const isReportReason = (v: unknown): v is ReportReason => REPORT_REASONS.includes(v as ReportReason);

/** A report reason in words: in the report dialog, the admin console and a removed chat's note. */
export function reportReasonLabel(reason: string): string {
  const t = translator("share");
  return isReportReason(reason) ? t("reportReason", { reason }) : reason;
}

export type ReportStatus = "open" | "resolved" | "dismissed";

/** A report as admins see it (Admin -> Reports). */
export interface Report {
  id: string;
  /** What was reported: a shared chat (or a message in it), or a Code session's link. */
  kind: "chat" | "code";
  chatId: string | null;
  chatTitle: string;
  chatStatus: "active" | "removed" | "gone";
  owner: { id: string; email: string } | null;
  messageId: string | null;
  /** What was reported, as it was when reported (kept after the chat is removed). */
  snapshot: { author: string; role: string; content: string }[];
  reporter: { id: string; email: string } | null;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  resolution: string;
  createdAt: number;
  resolvedAt: number | null;
}

export type ReportAction = "dismiss" | "remove_message" | "remove_chat";

/**
 * A computer-access, MCP or memory tool run (docs/product/web.md#tools) keeps its one-line summary but never its
 * output, screenshot or MCP app in a shared chat or link: command output, file contents, the screen and memories stay
 * with the person they came from. Web search and page results are public, so they are shared as they are.
 */
export function shareableField(key: string, value: unknown): unknown {
  const t = translator("share");
  if (key !== "codeRun" || !value || typeof value !== "object") return value;
  const tool = (value as { tool?: unknown }).tool;
  if (!tool || tool === "web_search" || tool === "fetch_url") return value;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- dropped on purpose
  const { image, app, ...rest } = value as { image?: unknown; app?: unknown };
  return { ...rest, output: t("keptOnComputer") };
}

/** The fields a shared message carries; anything else (branches, for one) stays in the browser. */
export const SHARED_MESSAGE_FIELDS = [
  "id",
  "role",
  "content",
  "attachments",
  "finish",
  "stats",
  "search",
  "reasoning",
  "codeRun",
  "toolCalls",
  "createdAt",
] as const;

/** Limits (docs/product/sharing.md#limits). */
export const SHARE_LIMITS = {
  members: 20,
  chatsPerOwner: 200,
  messagesPerChat: 5000,
  /** One message as JSON, attachments included (images are data URLs). */
  messageBytes: 4 * 1024 * 1024,
  messagesPerRequest: 100,
};
