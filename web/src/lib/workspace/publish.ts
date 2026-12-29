/** From one state to the next as the fewest events (protocol.ts), told by identity: what didn't change is the same object. */

import { isLongMessage, quoteParts } from "@/lib/chat/side-question";
import { linkCitations, sourcesForReply, stripCitations } from "@/lib/search/citations";
import { sourceNotes, sourceSites } from "@/lib/search/source-notes";
import type { Attachment, ChatMessage, Conversation, Project, SearchSource } from "@/types/chat";

import type { SyncedCodeSession } from "@/lib/sync/code-sessions";

import type { AttachmentView, CodeSessionView, ChatEventBody, ChatInfo, ChatState, MessageView, PartEvent, PartName, ProjectView, SourcesView } from "./protocol";

const PARTS: Record<PartName, true> = {
  settings: true,
  look: true,
  shortcuts: true,
  themes: true,
  models: true,
  modelNames: true,
  serverError: true,
  projects: true,
  codeSessions: true,
  ago: true,
  memories: true,
  knowledge: true,
  schedules: true,
  account: true,
  local: true,
  localDownload: true,
  localSetup: true,
  welcome: true,
  localImport: true,
  localApi: true,
  connectors: true,
  computers: true,
  handoff: true,
  side: true,
  voice: true,
  wait: true,
  code: true,
  connectorDirectory: true,
  makerTiles: true,
  rows: true,
  queue: true,
  canvas: true,
  meter: true,
  typing: true,
  zone: true,
  notice: true,
  streaming: true,
  replying: true,
};

/** One view per source object, so an unchanged source gives the same view and no event. */
function once<S extends object, V>(make: (s: S) => V): (s: S) => V {
  const made = new WeakMap<S, V>();
  return (s) => {
    let v = made.get(s);
    if (v === undefined) made.set(s, (v = make(s)));
    return v;
  };
}

export const attachmentView = once((a: Attachment): AttachmentView => {
  const { text, ...rest } = a;
  return { ...rest, chars: text.length };
});

/** How replies that searched the web are shown: with their [n] numbers (Settings → Tools → Citation numbers), and whether this one is still written. */
export interface Shown {
  citations: boolean;
  writing: boolean;
}

/** The sources under a finished reply, and what to check it against, as `SourceList` shows them (components/chat/search-sources.tsx). */
function sourcesUnder(m: ChatMessage, sources: SearchSource[], checks: boolean): SourcesView {
  const list = sourcesForReply(m.content, sources);
  return { list: list.map(({ n, cited }) => ({ n, cited })), sites: sourceSites(list), ...(checks ? sourceNotes(m.content, sources) : {}) };
}

const viewWith = ({ citations, writing }: Shown) => once((m: ChatMessage): MessageView => {
  const { attachments, branches, ...rest } = m;
  const sources = (m.role === "assistant" && m.content && m.search?.sources) || [];
  const linked = citations && sources.length ? linkCitations(m.content, sources) : m.content;
  const mine = m.role === "user" && !m.codeRun;
  const parts = mine && m.content.includes(">") ? quoteParts(m.content) : [];
  return {
    ...rest,
    ...(sources.length && !citations ? { content: stripCitations(m.content, sources) } : {}),
    ...(linked === m.content ? {} : { shown: linked }),
    ...(sources.length && !writing ? { under: sourcesUnder(m, sources, citations) } : {}),
    ...(parts.some((p) => p.quote) ? { quoted: parts } : {}),
    ...(mine && isLongMessage(m.content) ? { long: true as const } : {}),
    ...(attachments ? { attachments: attachments.map(attachmentView) } : {}),
    ...(branches ? { versions: { index: branches.index, count: branches.tails.length } } : {}),
  };
});

const views = new Map<string, (m: ChatMessage) => MessageView>();
/** A message as shown. */
export function messageView(m: ChatMessage, shown: Shown): MessageView {
  const key = `${shown.citations} ${shown.writing}`;
  let view = views.get(key);
  if (!view) views.set(key, (view = viewWith(shown)));
  return view(m);
}

export const codeSessionView = once((s: SyncedCodeSession): CodeSessionView => ({
  id: s.id,
  title: s.title,
  updatedAt: s.updatedAt,
  computer: s.computer.id,
  computerName: s.computer.name,
  folder: s.project,
}));

export const projectView = once((p: Project): ProjectView => ({ ...p, files: p.files.map(attachmentView) }));

/** The start of what was said last, on one line, never ending in half an emoji. */
export function lastText(c: Pick<Conversation, "messages">): string {
  const said = c.messages.findLast((m) => m.content.trim())?.content ?? "";
  return said.trimStart().slice(0, 2000).replace(/\s+/g, " ").trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, "");
}

export const chatInfo = once((c: Conversation): ChatInfo => ({
  id: c.id,
  title: c.title,
  updatedAt: c.updatedAt,
  ...(c.projectId && c.messages.length ? { last: lastText(c) } : {}),
  ...(c.messages.length ? {} : { empty: true }),
  ...(c.pinned ? { pinned: true } : {}),
  ...(c.private ? { private: true } : {}),
  ...(c.projectId ? { projectId: c.projectId } : {}),
  ...(c.knowledge ? { knowledge: c.knowledge } : {}),
  ...(c.shared ? { shared: c.shared } : {}),
}));

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Only text at the end of the reply or the thinking, which is what a streaming reply is. */
function added(a: MessageView, b: MessageView): { field: "content" | "reasoning"; add: string } | null {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof MessageView>;
  let found: { field: "content" | "reasoning"; add: string } | null = null;
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if ((k !== "content" && k !== "reasoning") || found) return null;
    const [from, to] = [a[k] ?? "", b[k]];
    if (to === undefined || !to.startsWith(from)) return null;
    // Half an emoji can't cross on its own: the whole message goes, and again once the other half is there.
    if (/[\uD800-\uDBFF]$/.test(from) || /[\uD800-\uDBFF]$/.test(to)) return null;
    found = { field: k, add: to.slice(from.length) };
  }
  return found;
}

export function chatEvents(a: ChatState, b: ChatState): ChatEventBody[] {
  const out: ChatEventBody[] = [];
  for (const [id, chat] of Object.entries(b.chats)) if (!same(a.chats[id], chat)) out.push({ type: "chat", chat });
  if (a.open !== b.open || b.messages.length < a.messages.length || a.messages.some((m, i) => m.id !== b.messages[i].id)) {
    out.push({ type: "messages", open: b.open, messages: b.messages });
  } else if (a.messages !== b.messages) {
    b.messages.forEach((message, at) => {
      const was = a.messages[at];
      if (was === message) return;
      const text = was && added(was, message);
      if (text) out.push({ type: "text", at, ...text });
      else if (!same(was, message)) out.push({ type: "message", at, message });
    });
  }
  // After the messages: a client never shows a chat it was told is gone.
  for (const id of Object.keys(a.chats)) if (!(id in b.chats)) out.push({ type: "chat.gone", id });
  for (const name of Object.keys(PARTS) as PartName[]) if (!same(a[name], b[name])) out.push({ type: "part", name, value: b[name] } as PartEvent);
  return out;
}
