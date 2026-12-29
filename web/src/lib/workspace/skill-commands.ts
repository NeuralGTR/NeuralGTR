/**
 * Settings → Skills for the native app (commands.ts; docs/product/web.md#skills). What needs one of the app's own dialogs
 * (importing, exporting, catalogs) and saving are the main process's calls (`code:skill-*`, `code:catalog-*`).
 */

import { BUILT_IN_SKILLS, type SkillInfo } from "@/lib/agent/commands";
import { getSkill } from "@/lib/agent/sessions";
import { setSkillOff, skillsOff } from "@/lib/agent/skill-settings";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { CHAT_SKILLS } from "@/lib/tools/skill-tools";

import type { Command } from "./commands";
import { bool, oneOf, text } from "./fields";
import type { SkillsAll } from "./protocol";

const FROM = ["own", "chat", "code"] as const;
const told = (list: readonly SkillInfo[]) => list.map(({ name, description }) => ({ name, description }));

export const skillCommands: Record<string, Command> = {
  /** Every skill there is outside a project, and the names of those turned off. */
  "skills.all": async (): Promise<SkillsAll> => {
    const { skills } = await desktopCall<{ skills: SkillInfo[] }>("code:custom", {});
    return { own: told(skills.filter((s) => s.source === "user")), chat: told(CHAT_SKILLS), code: told(BUILT_IN_SKILLS), off: [...skillsOff()].sort() };
  },
  /** One as it is written, for the form. */
  "skills.text": async (a) => {
    const name = text(a.name, "name", 200);
    const from = oneOf(a.from, FROM, "from");
    const found = from === "own" ? await getSkill(undefined, name) : (from === "chat" ? CHAT_SKILLS : BUILT_IN_SKILLS).find((s) => s.name === name);
    if (!found) throw new Error("Not a valid command: name");
    return { name: found.name, description: found.description, body: found.body };
  },
  /** In chats and in Code. */
  "skills.on": (a) => setSkillOff(text(a.name, "name", 200), !bool(a.on, "on")),
};
