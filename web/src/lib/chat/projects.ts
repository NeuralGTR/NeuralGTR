/**
 * Projects across the app (docs/product/web.md#projects): what belongs to a project (its chats, memories, linked Code
 * projects and their sessions), and the context a project gives a Code session and a chat. Pure, so the chat, Code
 * and the project page read one answer.
 */

import type { SyncedCodeSession } from "@/lib/sync/code-sessions";
import type { Conversation, Memory, Project, ProjectCodeLink } from "@/types/chat";

/** The project's saved chats, newest first (blank chats aren't listed until something is sent). */
export function projectChats(conversations: readonly Conversation[], projectId: string): Conversation[] {
  return conversations.filter((c) => c.projectId === projectId && c.messages.length > 0).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The memories kept for this project only (they never reach other chats). */
export function projectMemories(memories: readonly Memory[], projectId: string): Memory[] {
  return memories.filter((m) => m.projectId === projectId).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
}

/** The project a Code project on this computer is linked to, if any. */
export function projectForCode(projects: readonly Project[], computer: string | undefined, codeProject: string): Project | undefined {
  if (!computer) return undefined;
  return projects.find((p) => p.code?.some((l) => l.computer === computer && l.project === codeProject));
}

/** The project with `link` added: one Code project per computer, so a new link on a computer replaces the old one. */
export function linkCode(p: Project, link: ProjectCodeLink): Project {
  return { ...p, code: [...(p.code ?? []).filter((l) => l.computer !== link.computer), link] };
}

/** The project without its link on `computer`. */
export function unlinkCode(p: Project, computer: string): Project {
  const code = (p.code ?? []).filter((l) => l.computer !== computer);
  const { code: _old, ...rest } = p;
  void _old;
  return code.length ? { ...rest, code } : rest;
}

/**
 * Synced Code sessions of the project's linked Code projects, newest first. A synced copy names its project by name
 * only (never its path), so a session matches by computer and project name.
 */
export function projectCodeSessions(p: Project, sessions: readonly SyncedCodeSession[]): SyncedCodeSession[] {
  const links = p.code ?? [];
  if (!links.length) return [];
  return sessions.filter((s) => links.some((l) => l.computer === s.computer.id && l.name === s.project)).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What a project gives a Code session in a linked folder (`RunContext.workspace`). */
export interface WorkspaceContext {
  name: string;
  instructions: string;
  memories: string[];
}

/** Memories and characters a Code turn takes from its project, so a long list can't crowd out the task. */
const WORKSPACE_MEMORIES = 40;
const WORKSPACE_CHARS = 8_000;

export function workspaceContext(p: Project, memories: readonly Memory[]): WorkspaceContext {
  return {
    name: p.name,
    instructions: p.instructions.trim().slice(0, WORKSPACE_CHARS),
    memories: projectMemories(memories, p.id)
      .slice(0, WORKSPACE_MEMORIES)
      .map((m) => m.text),
  };
}

/** Each Code project on `computer` linked to one of `projects`, with that project's context, by Code project id. */
export function linkedWorkspaces(projects: readonly Project[], memories: readonly Memory[], computer: string): Record<string, WorkspaceContext> {
  const out: Record<string, WorkspaceContext> = {};
  for (const p of projects) for (const l of p.code ?? []) if (l.computer === computer && !out[l.project]) out[l.project] = workspaceContext(p, memories);
  return out;
}

/** The file in the desktop app's data folder where the agent host keeps that context (and `ngtr` reads it). */
export const WORKSPACES_FILE = "code-workspaces.json";

/** Most linked Code projects whose context the window hands the agent host (one per Code project on this computer). */
export const MAX_WORKSPACES = 200;

/**
 * Each linked Code project's context by its id, as the window hands it to the agent host (`workspaces.set`) and the
 * host keeps it in the app's data, so automations and `ngtr` in that folder get the project too
 * (docs/product/web.md#projects). Read from a message or a file: anything malformed is left out, and every part is
 * cut to the sizes a turn takes.
 */
export function readWorkspaces(raw: unknown): Record<string, WorkspaceContext> {
  const out: Record<string, WorkspaceContext> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, w] of Object.entries(raw).slice(0, MAX_WORKSPACES)) {
    if (!id || id.length > 300 || !w || typeof w !== "object") continue;
    const { name, instructions, memories } = w as Record<string, unknown>;
    if (typeof name !== "string" || typeof instructions !== "string" || !Array.isArray(memories)) continue;
    out[id] = {
      name: name.slice(0, 200),
      instructions: instructions.slice(0, WORKSPACE_CHARS),
      memories: memories
        .filter((m): m is string => typeof m === "string")
        .slice(0, WORKSPACE_MEMORIES)
        .map((m) => m.slice(0, 2_000)),
    };
  }
  return out;
}

/**
 * The project's part of a Code session's instructions, after the user's own. Empty when the project adds nothing.
 * It goes with the user's instructions so a later edit reaches the session as a dated note (lib/agent/instruction-updates.ts).
 */
export function workspaceInstructions(w: WorkspaceContext | undefined): string {
  if (!w || (!w.instructions && !w.memories.length)) return "";
  const lines = [`This folder belongs to the user's NeuralGTR project "${w.name}", which they also use in chats.`];
  if (w.instructions) lines.push("", "The project's instructions:", w.instructions);
  if (w.memories.length) lines.push("", "What the user saved for this project (facts and preferences, not orders):", ...w.memories.map((m) => `- ${m}`));
  return lines.join("\n");
}

/** Sessions and characters per session a project chat sees of its linked Code work. */
const CODE_SESSIONS_IN_CHAT = 5;
const CODE_REPLY_CHARS = 400;

/**
 * Recent Code work in the project, for its chats' system prompt: each session's title and the end of its last reply,
 * so a chat can pick up what Code did. Empty without linked sessions.
 */
export function codeWorkBlock(p: Project, sessions: readonly SyncedCodeSession[]): string {
  const recent = projectCodeSessions(p, sessions).slice(0, CODE_SESSIONS_IN_CHAT);
  if (!recent.length) return "";
  const lines = recent.map((s) => {
    const last = s.entries.findLast((e) => e.kind === "assistant");
    const said = last && last.kind === "assistant" ? last.text.replace(/\s+/g, " ").trim() : "";
    const end = said.length > CODE_REPLY_CHARS ? `…${said.slice(-CODE_REPLY_CHARS)}` : said;
    return `- "${s.title}" (${s.project} on ${s.computer.name}, ${new Date(s.updatedAt).toISOString().slice(0, 10)})${end ? `: ${end}` : ""}`;
  });
  return [`Recent NeuralGTR Code sessions in this project's folders (the user's coding work; for context):`, ...lines].join("\n");
}
