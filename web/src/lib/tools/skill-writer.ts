/**
 * Writing a skill with AI (docs/product/web.md#skills): the user describes what the skill is for, the model
 * writes it as a SKILL.md, and the editor fills in its name, description and instructions for the user to check
 * and save. Works with any model (plain text out, forgiving parsing); nothing is saved until the user saves.
 */

import { parseSkillMarkdown, skillSlug, type StoredSkill } from "./skill-store";

export type SkillWhere = "chat" | "code";

const CLIP = 8000;
const STOP = /^(a|an|the|of|for|my|me|to|with|and|or|in|on|i|please|help|make|write|that|which|some)$/i;

/** The prompt: what the user asked for, and the skill so far when they are improving one. */
export function skillWriterPrompt(request: string, where: SkillWhere, current?: Partial<StoredSkill>): string {
  const has = !!(current && (current.body?.trim() || current.description?.trim()));
  const used =
    where === "code"
      ? "a coding agent working in a software project (it can read and edit files, run commands and tests, use git)"
      : "a chat assistant (it can search the web, read pages, run Python and remember things when those tools are on)";
  return [
    `You are writing a reusable skill for ${used}. Do NOT do the task yourself. Write the instructions the assistant will follow later, every time a user asks for this kind of task.`,
    "",
    "Reply with only the skill as a SKILL.md file: front matter with name and description between --- lines, then the instructions. For example, for \"help me write cover letters\":",
    "",
    EXAMPLE,
    "",
    "Rules: the name is lowercase words with dashes. The description is one sentence saying what it does and when to use it. The instructions are numbered steps addressed to the assistant: what to ask the user when something needed is missing, what to do, and what the finished result looks like. Under 300 words. Nothing outside the file.",
    "",
    has
      ? [
          "Improve this skill as the user asks, keeping what still fits:",
          "---",
          `name: ${current?.name ?? ""}`,
          `description: ${current?.description ?? ""}`,
          "---",
          (current?.body ?? "").slice(0, CLIP),
          "",
          `What the user wants changed: ${request.slice(0, 2000)}`,
        ].join("\n")
      : `The skill the user wants: ${request.slice(0, 2000)}`,
    "",
    "Now write the SKILL.md, starting with ---.",
  ].join("\n");
}

const EXAMPLE = [
  "---",
  "name: cover-letter",
  'description: "Write a cover letter for a job from the posting and the user\'s background."',
  "---",
  "",
  "1. If the user hasn't given the job posting and their background (CV or a few lines), ask for them.",
  "2. Pick the three requirements in the posting the user matches best.",
  "3. Write a letter under 350 words: why this company, one short story per requirement, a plain closing.",
  "4. Match the posting's tone. No clichés like \"I am writing to apply\".",
  "5. End by offering to make it shorter, more formal, or tailored to a named person.",
].join("\n");

/** The model's reply as a skill, or null when nothing usable came back. Tolerates code fences, <think> and missing front matter. */
export function parseWrittenSkill(output: string, fallbackName = "new-skill", request = ""): StoredSkill | null {
  let text = output.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fence = /```(?:markdown|md|yaml)?\s*\n([\s\S]*?)\n```/i.exec(text);
  if (fence && fence[1].includes("---")) text = fence[1].trim();
  const start = text.indexOf("---");
  if (start > 0 && /^---\r?\n[\w-]+:/m.test(text.slice(start))) text = text.slice(start);
  const s = parseSkillMarkdown(text, fallbackName);
  if (s.body.length < 20) return null;
  // A reply without front matter still gives instructions; name and describe it from what the user asked.
  const asked = request.replace(/\s+/g, " ").trim();
  const name = s.name && s.name !== skillSlug(fallbackName) ? s.name : skillSlug(asked.split(" ").filter((w) => !STOP.test(w)).slice(0, 4).join(" ")) || s.name || fallbackName;
  const description = s.description.replace(/\s+/g, " ").trim() || asked.replace(/^./, (c) => c.toUpperCase()).replace(/([^.!?])$/, "$1.");
  return { ...s, name, description: description.slice(0, 400) };
}
