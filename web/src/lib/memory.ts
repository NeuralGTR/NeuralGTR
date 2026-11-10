/** Memory across chats: short facts about the user, kept in this browser and given to GTR. */

import type { Memory } from "@/types/chat";

export const MAX_MEMORIES = 50;

/**
 * Messages that may hold something worth remembering (the user talking about
 * themselves or asking to be remembered). Only these trigger the extra model call.
 */
export const MEMORY_HINT =
  /\b(remember|don't forget|my name|call me|i am|i'm|i work|i live|i'm from|i am from|i study|i prefer|i like|i love|i hate|i don't like|i have (?:a|an|two|three)|my (?:wife|husband|partner|son|daughter|kids?|dog|cat|job|company|birthday|favorite|favourite)|i use|i'm (?:a|an) |years old|forget that)\b/i;

export function memoryPrompt(message: string, known: string[]): string {
  return `Read the user's message and list lasting facts about the user worth remembering in future conversations: name, job, location, family, preferences, ongoing projects, and anything they ask you to remember. Skip one-off requests, questions, and facts about other things. Skip facts already known.

Already known:
${known.length ? known.map((k) => `- ${k}`).join("\n") : "(nothing)"}

User's message:
"""${message.slice(0, 2000)}"""

Write each new fact on its own line starting with "- ", in the third person ("The user ..."), in the user's language. If there is nothing new, write only NONE.`;
}

/** New facts from the model's answer (deduplicated against what is known). */
export function parseMemories(output: string, known: string[]): string[] {
  const seen = new Set(known.map((k) => k.toLowerCase()));
  const out: string[] = [];
  for (const line of output.replace(/<think>[\s\S]*?<\/think>/g, "").split("\n")) {
    const m = line.match(/^\s*[-*•]\s+(.{6,200})$/);
    if (!m) continue;
    const fact = m[1].trim().replace(/\s+/g, " ");
    if (/^none\b/i.test(fact) || seen.has(fact.toLowerCase())) continue;
    seen.add(fact.toLowerCase());
    out.push(fact);
  }
  return out.slice(0, 5);
}

/** The system-prompt block that gives GTR its memories. */
export function memoryBlock(memories: Memory[]): string {
  if (!memories.length) return "";
  return `What you know about the user from earlier conversations (use it when relevant; don't list it unprompted):\n${memories.map((m) => `- ${m.text}`).join("\n")}`;
}
