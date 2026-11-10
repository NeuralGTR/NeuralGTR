/** Chat naming: GTR writes a short title for a chat from its first exchange. */

const CLIP = 1200;

export function titlePrompt(user: string, reply: string): string {
  return [
    "Write a short title (2 to 6 words) that says what this conversation is about.",
    "Use the language of the conversation. Do not answer or continue the conversation. Reply with the title only: no quotes, no period, no explanation.",
    "",
    `User: ${user.slice(0, CLIP)}`,
    "",
    `Assistant: ${reply.slice(0, CLIP)}`,
  ].join("\n");
}

/** Small talk has nothing to name yet; the chat is named on a later message. */
const SMALL_TALK = /^(hi|hey|hello|greetings|thanks|thank you|how can i help|good (morning|evening|night))\b/i;

/** Cleans the model's output into a title, or null when it is not usable (then the chat keeps its name). */
export function cleanTitle(output: string, reply = ""): string | null {
  const line = output
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  const t = line
    .replace(/^(title|chat title)\s*:\s*/i, "")
    .replace(/[*_#`]/g, "")
    .replace(/^["'“‘«]+|["'”’»]+$/g, "")
    .replace(/[\s.。!！?？:;,]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  const words = t.split(" ").length;
  if (t.length < 2 || t.length > 60 || words > 10 || SMALL_TALK.test(t)) return null;
  // The model continued the conversation instead of naming it.
  if (words > 2 && reply.trim().toLowerCase().startsWith(t.toLowerCase())) return null;
  return t;
}
