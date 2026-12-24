/**
 * The Skills tab of the native app (docs/product/desktop-core.md#skills): every skill a project has with the built-in
 * ones, and what the form starts with for one of them, by the web app's own list (web/src/lib/agent/commands.ts).
 */

import { BUILT_IN_SKILLS, type CustomList, type SkillInfo } from "@/lib/agent/commands";

import { inPlace } from "./elsewhere.js";

export async function skillsOf(a: Record<string, unknown>): Promise<SkillInfo[]> {
  const custom = (await inPlace("code:custom", { project: String(a.project ?? "") })) as CustomList;
  return [...custom.skills, ...BUILT_IN_SKILLS.map(({ name, description, source }) => ({ name, description, source }))];
}

/** A built-in skill has its text here, also where one of the user's own replaces it. */
export const skillOf = async (a: Record<string, unknown>): Promise<unknown> =>
  a.source === "built-in" ? (BUILT_IN_SKILLS.find((s) => s.name === a.name) ?? null) : inPlace("code:skill-get", { project: a.project, name: a.name });
