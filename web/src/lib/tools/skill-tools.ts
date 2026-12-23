/**
 * Skills in chats (docs/product/web.md#skills): the same idea as NeuralGTR Code's skills
 * (docs/product/code.md#skills-and-slash-commands), instructions for a kind of task that the model loads
 * when a request fits, or that the user runs with `/name`. A chat gets:
 *
 * - the built-in chat skills below (summarize, translate, ...);
 * - your own skills: in NeuralGTR Desktop the `SKILL.md` folders in ~/.neuralgtr/skills (shared with Code),
 *   in a browser the ones saved in Settings → Skills (this browser's storage, lib/tools/skill-store.ts).
 *
 * Project skills stay in Code. Turning a skill off (Settings → Skills, or Code's Skills tab) applies to both.
 * The model sees names and descriptions and calls the `skill` tool, standard OpenAI tool calling, so it works
 * with any model; `/name` puts the instructions in the request directly.
 */

import type { BuiltInSkill, SkillInfo, SlashCommand } from "@/lib/agent/commands";
import { skillsOff } from "@/lib/agent/skill-settings";
import { BROWSER_SKILL_BODY } from "@/lib/browser/tools";
import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { selectKey } from "@/lib/i18n/core";

import { browserSkills } from "./skill-store";

const skill = (name: string, description: string, body: string): BuiltInSkill => ({ name, description, source: "built-in", body });

export const CHAT_SKILLS: BuiltInSkill[] = [
  skill(
    "summarize",
    "Summarize a text, page or file",
    "Summarize what the task gives (pasted text, an attached file, a link, or the conversation so far with nothing given). Start with the main point in one or two sentences, then the key points as a short list, keeping names, numbers and dates exact. Match the length to the source: a few lines for a short text, more for a long one. Don't add opinions or facts that aren't in the source.",
  ),
  skill(
    "translate",
    "Translate text into another language",
    "Translate the text in the task. The target language is the one the task names; with none named, translate into English, or from English into the language the user usually writes in. Keep the meaning, tone and formatting (lists, code, names) and translate idioms by meaning, not word for word. Give only the translation unless the task asks for notes.",
  ),
  skill(
    "proofread",
    "Fix spelling, grammar and clarity",
    "Proofread the text in the task: fix spelling, grammar and punctuation, and make unclear sentences clear, keeping the author's voice, meaning and formatting. Give the corrected text first, then a short list of the notable changes. Don't rewrite what's already fine.",
  ),
  skill(
    "explain-simply",
    "Explain something in plain words",
    "Explain what the task asks about in plain words for someone new to it: start with a one-sentence answer, then build up with a familiar example or comparison, and define any term you can't avoid. Keep it accurate; simpler is not looser. End with one thing to look into next if they want more.",
  ),
  skill(
    "brainstorm",
    "Come up with many options or ideas",
    "Brainstorm for the task: give a varied list of ideas (at least ten unless the task says otherwise), from safe to bold, each with one line on why it could work. Group them if that helps, then point out the two or three strongest and why. Ask with a short question first only if the goal is unclear.",
  ),
  skill("browser", "Do something in your own browser (the NeuralGTR extension)", BROWSER_SKILL_BODY),
];

/** Every skill a chat can use (built-in chat skills, replaced by your own of the same name), minus the ones turned off. */
export async function chatSkills(): Promise<SkillInfo[]> {
  const own: SkillInfo[] = desktopBridge()
    ? await desktopCall<{ skills: SkillInfo[] }>("code:custom", {}).then((r) => r.skills.filter((s) => s.source === "user"), () => [])
    : browserSkills().map(({ name, description }) => ({ name, description, source: "user" as const }));
  const names = new Set(own.map((s) => s.name));
  const off = skillsOff();
  const built = CHAT_SKILLS.filter((b) => !names.has(b.name)).map(({ name, description, source }) => ({ name, description, source }));
  return [...built, ...own].filter((s) => !off.has(s.name));
}

/** The name `composer.skillHint` picks a built-in skill's hint by. */
export const skillHintName = (s: SkillInfo) => (s.source === "built-in" ? selectKey(s.name) : "");

/** A skill as the message field's / menu shows it. */
export const skillCommand = (s: SkillInfo, hint: string): SlashCommand => ({
  name: s.name,
  description: s.description,
  hint,
  kind: "skill",
  source: s.source,
});

/** A skill's instructions (and, in the desktop app, a file from its folder). Throws for an unknown or turned-off skill. */
export async function loadChatSkill(name: string, file?: string): Promise<string> {
  const list = await chatSkills();
  const found = list.find((s) => s.name === name);
  if (!found) throw new Error(`No skill named ${name}. Skills: ${list.map((s) => s.name).join(", ") || "none"}.`);
  if (found.source === "built-in") {
    if (file) throw new Error(`The built-in skill ${name} has no files.`);
    return CHAT_SKILLS.find((b) => b.name === name)!.body;
  }
  if (desktopBridge()) {
    const r = await desktopCall<{ output: string; ok?: boolean }>("code:skill-load", { name, file });
    return r.output;
  }
  if (file) throw new Error(`Skills saved in the browser have no files.`);
  return browserSkills().find((s) => s.name === name)!.body;
}

export const SKILL_TOOL = {
  type: "function",
  function: {
    name: "skill",
    description:
      "Load a skill: instructions for a kind of task. Call it when the user's request fits one of the skills listed in the system prompt, then follow what it returns.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The skill's name, from the list" },
        file: { type: "string", description: "Optional: a file in the skill's folder that its instructions name" },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
} as const;

export const isSkillTool = (name: string) => name === "skill";

/** The system-prompt lines naming the skills. */
export function skillsPrompt(list: SkillInfo[]): string {
  if (!list.length) return "";
  return [
    "Skills: instructions for some kinds of task. When a request fits one, call the skill tool with its name first and follow what it returns.",
    ...list.map((s) => `- ${s.name}: ${s.description || "(no description)"}`),
  ].join("\n");
}

/** What a typed `/name args` asks for, when `name` is a chat skill. */
export function parseSkillCommand(text: string, list: SkillInfo[]): { name: string; args: string } | null {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m || !list.some((s) => s.name === m[1].toLowerCase())) return null;
  return { name: m[1].toLowerCase(), args: (m[2] ?? "").trim() };
}

/** The system-prompt part for a message that ran a skill with /name. */
export function ranSkillPrompt(name: string, instructions: string): string {
  return `The user ran the skill "${name}" (their message starts with /${name}; the rest is the task). Follow its instructions:\n\n${instructions.trim()}`;
}
