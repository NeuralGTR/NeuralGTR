/**
 * The structured checkpoint a long chat's summary (lib/chat/context.ts) and a Code session's compaction
 * (lib/agent/compaction.ts) both keep (docs/product/web.md#context, docs/product/desktop.md#compaction): what the
 * user wants, their requirements, what was decided, the files and sources that matter, what is done and what is
 * open. One format and one prompt for both, so a model learns it once.
 *
 * Any model writes it, so reading it is forgiving: `## Objective`, `**Objective:**`, `Objective:` and a few
 * other names for each section all count, with or without bullets. A reply with no recognisable sections is
 * kept as free-form notes (the old summary), never thrown away. Pure, so it is tested.
 */

export type CheckpointKind = "chat" | "code";

export type SectionKey = "objective" | "requirements" | "decisions" | "sources" | "done" | "open";

export type Checkpoint = Partial<Record<SectionKey, string[]>>;

interface Section {
  key: SectionKey;
  title: string;
  /** What goes in it, per kind (said to the model). */
  hint: Record<CheckpointKind, string>;
  /** Other headings models use for it, lower case. */
  aliases: string[];
}

export const SECTIONS: readonly Section[] = [
  {
    key: "objective",
    title: "Objective",
    hint: { chat: "what the user wants from this chat, in one or two lines", code: "the task the user gave, in one or two lines" },
    aliases: ["objective", "goal", "goals", "task", "what the user wants", "user goal"],
  },
  {
    key: "requirements",
    title: "Requirements",
    hint: {
      chat: "their stated preferences, constraints and instructions, with exact names, numbers and dates",
      code: "what the user asked for and ruled out, constraints and instructions, in their words",
    },
    aliases: ["requirements", "preferences", "constraints", "instructions", "requirements and preferences", "preferences and constraints"],
  },
  {
    key: "decisions",
    title: "Decisions",
    hint: { chat: "what was decided or agreed, and why", code: "design choices made and why, approaches tried and dropped" },
    aliases: ["decisions", "decided", "agreed", "key decisions", "decisions made"],
  },
  {
    key: "sources",
    title: "Files and sources",
    hint: {
      chat: "files, links and sources that matter, and what each one is for",
      code: "at most 15 files that matter, each with a few words on why (path first)",
    },
    aliases: ["files and sources", "files", "sources", "links", "files and links", "relevant files", "key files", "references", "key context"],
  },
  {
    key: "done",
    title: "Done",
    hint: { chat: "answers already given and work already finished", code: "work finished so far, with the results of checks and tests" },
    aliases: ["done", "completed", "finished", "what is done", "progress", "work done"],
  },
  {
    key: "open",
    title: "Open",
    hint: {
      chat: "open questions, what the user still wants, and what to do next",
      code: "what is in progress or blocked, open questions, and the next move",
    },
    aliases: ["open", "open questions", "next", "next step", "next steps", "next move", "in progress", "blocked", "todo", "to do", "remaining", "pending"],
  },
];

/** Most words per kind: a chat's sits in every request, a Code session's replaces hours of work. */
export const CHECKPOINT_WORDS: Record<CheckpointKind, number> = { chat: 300, code: 700 };

const MAX_ITEMS = 20;
const MAX_FILES = 15;
/** A free-form reply kept as is is cut here (the old summary was about 250 words). */
const FREE_FORM_CHARS = 6000;

const byAlias = new Map<string, SectionKey>(SECTIONS.flatMap((s) => s.aliases.map((a) => [a, s.key] as const)));

/**
 * A heading line: `## Decisions`, `**Decisions:**`, `Decisions:`, `__Open__`, `1. Done`, `- **Done:** x`, with
 * text after the colon kept as the first item. Only names in the alias list count, so "Note: ..." stays a
 * line of text, and a bare word needs a marker (`#`, bold, a number) or a colon to be a heading.
 */
function headingOf(line: string): { key: SectionKey; rest: string } | null {
  let s = line.trim();
  const bulletBold = /^[-*•+]\s+(\*\*|__)/.test(s);
  if (bulletBold) s = s.replace(/^[-*•+]\s+/, "");
  const marked = /^(#{1,6}\s*|\*\*|__|\d+[.)]\s+)/.test(s);
  s = s.replace(/^#{1,6}\s*/, "").replace(/^\d+[.)]\s+/, "");
  const colon = s.indexOf(":");
  if (!marked && colon < 0) return null;
  const name = (colon < 0 ? s : s.slice(0, colon)).replace(/\*\*|__/g, "");
  const key = byAlias.get(name.toLowerCase().replace(/\s*&\s*/g, " and ").replace(/\s+/g, " ").trim());
  if (!key) return null;
  const rest = colon < 0 ? "" : s.slice(colon + 1).replace(/^\s*(\*\*|__)/, "").trim();
  return { key, rest };
}

const EMPTY = /^(none|n\/a|nothing( yet)?|-|—|\(none\)|not yet)\.?$/i;

/** One item, without its bullet. */
const item = (line: string) =>
  line
    .replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .trim();

/** Strips what reasoning models put around the answer: `<think>` blocks and a fenced block around it all. */
export function stripWrapping(text: string): string {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^[\s\S]*<\/think>/, "").trim();
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fenced) t = fenced[1].trim();
  return t;
}

/** The sections a model's reply has, or null when it has fewer than two (then it is free-form notes). */
export function parseCheckpoint(text: string): Checkpoint | null {
  const out: Checkpoint = {};
  let current: SectionKey | null = null;
  let found = 0;
  for (const raw of stripWrapping(text).split("\n")) {
    const h = headingOf(raw);
    if (h) {
      current = h.key;
      if (!out[current]) {
        out[current] = [];
        found += 1;
      }
      if (h.rest && !EMPTY.test(h.rest)) out[current]!.push(item(h.rest));
      continue;
    }
    const line = item(raw);
    if (!line || !current || EMPTY.test(line)) continue;
    out[current]!.push(line);
  }
  if (found < 2) return null;
  for (const s of SECTIONS) {
    const list = out[s.key];
    if (!list) continue;
    const kept = [...new Set(list)].slice(0, s.key === "sources" ? MAX_FILES : MAX_ITEMS);
    if (kept.length) out[s.key] = kept;
    else delete out[s.key];
  }
  return out;
}

/** The checkpoint in its one written form: `## Title` and `- item` lines, empty sections left out. */
export function formatCheckpoint(c: Checkpoint): string {
  return SECTIONS.filter((s) => c[s.key]?.length)
    .map((s) => `## ${s.title}\n${c[s.key]!.map((x) => `- ${x}`).join("\n")}`)
    .join("\n\n");
}

/**
 * What is kept of a model's checkpoint reply: the sections in the one written form, or, when the model
 * wrote no sections (a small or unfamiliar model), its text as free-form notes. Null when there is nothing.
 */
export function cleanCheckpoint(reply: string | null | undefined): string | null {
  if (!reply) return null;
  const parsed = parseCheckpoint(reply);
  if (parsed) return formatCheckpoint(parsed) || null;
  const text = stripWrapping(reply)
    .replace(/^(updated )?(summary|checkpoint):\s*/i, "")
    .trim();
  return text ? text.slice(0, FREE_FORM_CHARS) : null;
}

/**
 * The prompt that folds a new part of a chat or session into the checkpoint. With an earlier checkpoint the
 * model updates it (keeps what still holds, moves finished items to Done) instead of starting over.
 */
export function checkpointPrompt(previous: string, transcript: string, kind: CheckpointKind): string {
  const what = kind === "chat" ? "a conversation" : "a coding session (an agent working in a project folder for the user)";
  const sections = SECTIONS.map((s) => `## ${s.title}\n- ${s.hint[kind]}`).join("\n\n");
  return [
    `You keep a checkpoint of an earlier part of ${what}, so the assistant can carry on without the full text.`,
    [
      "Keep every fact, name, number, path, decision, preference and instruction that still matters; drop small talk and anything finished that no longer matters.",
      previous
        ? "Update the checkpoint so far with the new part: keep what still holds, change what changed, move finished items to Done. Don't start over."
        : "",
      `Write these sections as short bullet points, leaving out a section with nothing in it, at most about ${CHECKPOINT_WORDS[kind]} words in all:`,
    ]
      .filter(Boolean)
      .join(" "),
    sections,
    previous ? `Checkpoint so far:\n${previous.trim()}` : "",
    `New part of the ${kind === "chat" ? "conversation" : "session"}:\n${transcript}`,
    "Updated checkpoint:",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** How the checkpoint is given to the model in place of the turns it covers. */
export function checkpointBlock(text: string, kind: CheckpointKind): string {
  return kind === "chat"
    ? `Summary of the earlier part of this conversation (the full text no longer fits):\n${text.trim()}`
    : `Checkpoint of this session's earlier work (the full transcript no longer fits; written by the app from it):\n${text.trim()}`;
}
