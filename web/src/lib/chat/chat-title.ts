import { plainDashes } from "@/lib/chat/dashes";
import { anyPhrase } from "@/lib/text-languages";

/** Chat naming: GTR writes a short title for a chat from its first exchange. */

const CLIP = 1200;

/**
 * Framed as labeling a chat for the sidebar, not as a conversation to continue: chat-tuned
 * models asked to "write a title" for an exchange tend to answer the question instead.
 */
export function titlePrompt(user: string, reply: string): string {
  return [
    "Below is the start of a chat between a user and an assistant. Do NOT reply to the user. Your only job is to label the chat for a sidebar list.",
    "",
    "---",
    `User: ${user.slice(0, CLIP)}`,
    `Assistant: ${reply.slice(0, CLIP)}`,
    "---",
    "",
    'Write a 2 to 6 word label for this chat in the user\'s language, like a file name: e.g. "Japan trip in April", "Fixing a JavaScript TypeError", "Einwohnerzahl von Berlin". Reply with the label only.',
  ].join("\n");
}

/** Small talk has nothing to name yet; the chat is named on a later message (each language in lib/text-languages.ts). */
const SMALL_TALK = anyPhrase(
  {
    en: "hi|hey|hello|greetings?|thanks|thank you|how can i help|good (morning|evening|night)",
    es: "hola|saludos?|gracias|buenos días|buenas (tardes|noches)|en qué puedo ayudar(te|le)?",
    pt: "olá|oi|saudações|obrigad[oa]|bom dia|boa (tarde|noite)|como posso ajudar",
    fr: "salut|bonjour|bonsoir|merci|comment puis-je (vous|t')aider",
    de: "hallo|grüße|danke|guten (morgen|tag|abend)|wie kann ich (dir|ihnen)? ?helfen",
    it: "ciao|saluti|grazie|buongiorno|buonasera|come posso aiutar(ti|la)",
  },
  { at: "start" },
);

/** Cleans the model's output into a title, or null when it is not usable (then the chat keeps its name). */
export function cleanTitle(output: string, reply = ""): string | null {
  const line = output
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!line || output.includes("```")) return null;
  const t = plainDashes(line)
    .replace(/^(title|chat title|label)\s*:\s*/i, "")
    .replace(/[*_#`]/g, "")
    .replace(/^["'“‘«]+|["'”’»]+$/g, "")
    .replace(/[\s.。!！?？:;,]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  const words = t.split(" ").length;
  if (t.length < 2 || t.length > 60 || words > 10 || SMALL_TALK.test(t)) return null;
  // A sentence (a verb-led statement ending in a full stop) is an answer, not a label.
  if (words >= 5 && /[.!?。！？]$/u.test(line.trim()) && /\b(is|are|was|has|have|can|will)\b/i.test(t)) return null;
  // The model continued the conversation instead of naming it.
  if (words > 2 && reply.trim().toLowerCase().startsWith(t.toLowerCase())) return null;
  return t;
}
