/**
 * Slash commands for the native app (docs/product/desktop-core.md#the-message-field): the menu's rows, and what a typed
 * `/command args` does, worked out by the web app's own code so both apps have the same commands.
 */

import { mainAgents, resolveAgents, type AgentFile } from "@/lib/agent/agents";
import { builtInSkill, parseCommand, skillMessage, slashCommands, type CommandAction, type CustomList, type SlashCommand } from "@/lib/agent/commands";

import { inPlace } from "./elsewhere.js";

const listFor = async (project: string): Promise<CustomList> => ((await inPlace("code:custom", { project }).catch(() => null)) as CustomList | null) ?? { skills: [], commands: [] };

/** `off`: the skills the user turned off, which are neither offered nor run. */
export const commandsOf = async (a: Record<string, unknown>, off: ReadonlySet<string>): Promise<SlashCommand[]> => slashCommands(await listFor(String(a.project ?? "")), { off });

/** The agents a session of a project can run as: the project's own and the user's (docs/product/code.md#custom-agents). */
export async function agentsOf(a: Record<string, unknown>): Promise<{ name: string; description: string }[]> {
  const files = (await inPlace("code:agents", { project: String(a.project ?? "") })) as AgentFile[];
  return mainAgents(resolveAgents(files).agents).map(({ name, description }) => ({ name, description }));
}

/** What the window does: `send` has the whole message, also for a skill or a command of the user's. */
export type ReadyAction = Exclude<CommandAction, { kind: "skill" | "custom" }> | { kind: "send"; text: string; run?: object };

/** Null for what isn't a command: it is sent as it was typed. */
export async function commandAction(a: Record<string, unknown>, off: ReadonlySet<string>): Promise<ReadyAction | null> {
  const project = String(a.project ?? "");
  const custom = await listFor(project);
  const action = parseCommand(String(a.text ?? ""), custom, off);
  if (action?.kind === "skill") {
    const { name, args } = action;
    const own = builtInSkill(name, custom)?.body ?? ((await inPlace("code:tool", { project, name: "skill", args: { name } })) as { output: string }).output;
    return { kind: "send", text: skillMessage(name, own, args) };
  }
  if (action?.kind === "custom") {
    const { prompt, ...run } = (await inPlace("code:command-run", { project, name: action.name, args: action.args })) as { prompt: string };
    return { kind: "send", text: prompt, run };
  }
  return action;
}
