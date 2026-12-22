/**
 * Slash commands and skills in NeuralGTR Code (docs/product/code.md#skills-and-slash-commands).
 *
 * - **Skills** are instructions for a kind of task. The app ships some (`BUILT_IN_SKILLS`: init, review,
 *   test, ...); projects and users add their own as `SKILL.md` folders, read by the desktop app. They are all
 *   the same thing: one list, a project's or user's skill of the same name replaces the built-in, and any can
 *   be turned off. The agent sees them by name and description and loads one with the `skill` tool; `/name`
 *   runs one directly.
 * - **App commands** act in the app (a new session, a mode, importing a skill).
 * - **Custom commands** are Markdown prompts from `.neuralgtr/commands/`.
 *
 * Everything that reaches the model is plain text, so it works with any model.
 */

import { BROWSER_SKILL_BODY } from "@/lib/browser/tools";

import type { AgentItem } from "./loop";
import type { Mode } from "./tools";
import { selectKey, translator } from "@/lib/i18n/core";

/** `mcp`: offered by one of the project's MCP servers, named `<server>:<skill>` (docs/product/code.md#skills-from-mcp-servers). */
export type SkillSource = "built-in" | "project" | "user" | "mcp";
/** `plugin`: a turned-on plugin's command, named `<plugin>:<command>` (docs/product/code.md#plugins). */
export type CommandSource = "project" | "user" | "plugin";

export interface SkillInfo {
  name: string;
  description: string;
  source: SkillSource;
}

/** What the desktop app lists for a project (its skills and commands; built-ins are added here). */
export type CustomList = { skills: SkillInfo[]; commands: (Omit<SkillInfo, "source"> & { source: CommandSource })[] };

export interface BuiltInSkill extends SkillInfo {
  source: "built-in";
  body: string;
}

const skill = (name: string, description: string, body: string): BuiltInSkill => ({ name, description, source: "built-in", body });

export const BUILT_IN_SKILLS: BuiltInSkill[] = [
  skill(
    "init",
    "Write or improve the project's AGENTS.md",
    "Create (or improve) the AGENTS.md file at the project root: instructions for coding agents working here. Explore the project first: what it is, the layout, how to install, run, test, lint and build it (the exact commands), code style and conventions, and anything a newcomer would get wrong. Keep it short and specific to this project, as a Markdown file with clear sections. If an AGENTS.md exists, keep what's still true and fill the gaps.",
  ),
  skill(
    "review",
    "Review changes (uncommitted, a commit, a branch or a PR) and report findings",
    [
      "Review the changes the task names. Don't change any files: only report.",
      "",
      "1. Find the changes. Nothing named: the uncommitted ones (git_status, git_diff, and git_diff with staged). A commit: git_diff with ref set to its id. A branch: git_diff with ref `<base>...<branch>` (the base is the branch it came from, usually main; git_log shows it). A pull request: run `gh pr diff <number>` with run_command (it needs the network and the GitHub CLI; if that fails, say so and ask for the branch instead). Start with stat: true to see which files changed.",
      "2. Read every changed file in full, not only the diff, and what calls the changed code (grep), so you judge each change in its context.",
      "3. Look for bugs (wrong logic, off-by-one, a case that isn't handled, a failure that's swallowed), security problems (injection, secrets, missing checks), races, missing or broken tests, changes that don't match their description, and anything that goes against AGENTS.md. Run the project's tests or type checker when it has them and they're quick.",
      "4. Before you report a finding, check it against the code: say how it fails (the input or state, and what goes wrong). Drop what you can't show.",
      "",
      "Report the findings most serious first, each with path:line, what's wrong, how it fails and how to fix it. Then, briefly, what you checked and didn't. With nothing found, say so plainly.",
    ].join("\n"),
  ),
  skill(
    "test",
    "Run the tests and fix what fails",
    "Find how this project runs its tests (AGENTS.md, package.json, pyproject.toml, Makefile, ...), run them (only the ones named in the task, if it names some), and fix what fails. Fix the code rather than weakening a test, unless the test is wrong; say which. Run them again until they pass, then report what you changed.",
  ),
  skill(
    "fix",
    "Find and fix a bug",
    "Find and fix the bug described in the task. Reproduce it or find its cause in the code first, make the smallest fix that solves it, and check it (tests, or a command that shows it works). With no bug described, run the project's checks (tests, type checker, linter), find what's broken, and fix it.",
  ),
  skill(
    "explain",
    "Explain how part of the code works",
    "Explain what the task asks about (with nothing named: how the project is put together, its parts, how they fit and where to start reading). Read the code first, refer to files as path:line, and keep it clear and short. Don't change any files.",
  ),
  skill(
    "commit",
    "Commit the changes with a good message",
    "Commit the current changes: check git_status and git_diff, then call git_commit with the message the task gives (or one based on it), or else a short message that describes the change in the style of the project's recent commits (git_log). Don't push.",
  ),
  skill(
    "pr",
    "Push the branch and open a pull request",
    [
      "Open a pull request for the work on this branch.",
      "",
      "1. git_status and git_branch: if you're on the default branch (main or master), make a new branch named for the change with git_branch first. If there are uncommitted changes, commit them with git_commit (in the style of git_log) only when the task says to or they're clearly this work; otherwise ask.",
      "2. Read what the branch changes against its base (git_log, and git_diff with ref `<base>...HEAD`, stat first), so the title and description match it.",
      "3. Push with run_command: `git push -u origin <branch>` (it needs the network; if it fails, show the error and stop).",
      "4. Open it with run_command: `gh pr create --base <base> --title \"<title>\" --body \"<description>\"`: a short title in the project's style, and a description of what changed and why and how it was checked, nothing else. Follow the project's pull request template if it has one (.github/pull_request_template.md). Without the GitHub CLI, or for another host, give the address from the push's output (or the remote's compare page) instead.",
      "",
      "Report the pull request's address. Don't merge it.",
    ].join("\n"),
  ),
  skill(
    "fix-ci",
    "Read the failing CI checks of this branch or a PR and fix them",
    [
      "Find out why the continuous integration checks fail and fix them.",
      "",
      "1. Find the failures with run_command and the GitHub CLI (it needs the network): `gh pr checks <number>` for a pull request named in the task, else `gh pr checks` for this branch's, or `gh run list --branch <branch> --limit 5`. Then read the failed job's log with `gh run view <run-id> --log-failed`. Without gh, or for another host, ask the user for the failing log.",
      "2. Reproduce each failure locally with the same command the CI job runs (the workflow file under .github/workflows/ shows it), so you fix the real cause.",
      "3. Fix the code, not the check: never skip, disable or loosen a test, linter or CI step to make it pass, unless the check itself is wrong (say so).",
      "4. Run the failing commands again until they pass, then the project's other checks.",
      "",
      "Report what failed, why, and what you changed. Don't commit or push unless the task says to.",
    ].join("\n"),
  ),
  skill(
    "resolve-conflicts",
    "Resolve merge or rebase conflicts",
    [
      "Resolve the conflicts of the merge, rebase or cherry-pick in progress.",
      "",
      "1. git_status names the operation and the files with conflicts. For each, read the whole file and see what each side meant: git_log and git_diff with ref on both branches show why each side changed.",
      "2. Edit each file to keep the intent of both sides, and remove every <<<<<<<, ======= and >>>>>>> marker. Ask the user with ask_user when the two sides really disagree on what the code should do.",
      "3. Run the project's tests or build, then `git add` the resolved files and finish with the command git_status names (`git rebase --continue`, `git commit`, ...) with run_command.",
      "",
      "Never abort the operation, or take one side wholesale (`checkout --ours/--theirs`) for a file with real changes on both sides, without asking. Report each file and how you resolved it.",
    ].join("\n"),
  ),
  skill(
    "create-skill",
    "Write a new skill for this project",
    [
      "Write a new skill for this project from the task's description. A skill is a folder `.neuralgtr/skills/<name>/` with a `SKILL.md`:",
      "",
      "```markdown",
      "---",
      "name: <name, lowercase with dashes>",
      'description: "<one sentence: what it does and when to use it>"',
      "---",
      "",
      "<the instructions: numbered steps, the exact commands, what to check, what to avoid>",
      "```",
      "",
      "Look at the project first so the steps and commands fit it. Keep it short and concrete. Put long reference material or templates in extra files in the same folder and name them in SKILL.md. If the task doesn't say what the skill is for, ask with ask_user. When done, say the skill's name: it shows in the / menu right away.",
    ].join("\n"),
  ),
  skill("browser", "Do something in your own browser (the NeuralGTR extension)", BROWSER_SKILL_BODY),
];

export type CommandAction =
  | { kind: "send"; text: string; mode?: Mode }
  /** Goal mode: work toward this across turns (lib/agent/goal.ts); with no objective, say what it does. */
  | { kind: "goal"; objective: string }
  | { kind: "mode"; mode: Mode }
  | { kind: "new" }
  /** Folds the session so far into a checkpoint (lib/agent/compaction.ts). */
  | { kind: "compact" }
  | { kind: "skills" }
  | { kind: "import-skill" }
  | { kind: "export-skill"; name: string }
  /** A skill: its instructions go in the message (from the app for a built-in, else from the desktop app). */
  | { kind: "skill"; name: string; args: string }
  /** A custom command: its prompt comes from the desktop app first. */
  | { kind: "custom"; name: string; args: string }
  /** A side question (docs/product/code.md#side-questions-in-code): answered in a panel, not added to the session. */
  | { kind: "side"; question: string };

export interface SlashCommand {
  name: string;
  description: string;
  hint?: string;
  kind: "app" | "command" | "skill";
  source?: SkillSource | CommandSource;
}

/** An app command: its menu words are `code.slash.app` and `code.slash.appHint`. */
interface AppCommand extends Omit<SlashCommand, "description" | "hint"> {
  run: (args: string) => CommandAction;
}

const APP_COMMANDS: AppCommand[] = [
  { name: "plan", kind: "app", run: (a) => (a ? { kind: "send", text: a, mode: "plan" } : { kind: "mode", mode: "plan" }) },
  { name: "goal", kind: "app", run: (a) => ({ kind: "goal", objective: a }) },
  { name: "ask", kind: "app", run: () => ({ kind: "mode", mode: "ask" }) },
  { name: "auto-edit", kind: "app", run: () => ({ kind: "mode", mode: "auto-edit" }) },
  { name: "full-auto", kind: "app", run: () => ({ kind: "mode", mode: "full-auto" }) },
  { name: "new", kind: "app", run: () => ({ kind: "new" }) },
  { name: "compact", kind: "app", run: () => ({ kind: "compact" }) },
  { name: "btw", kind: "app", run: (a) => ({ kind: "side", question: a }) },
  { name: "skills", kind: "app", run: () => ({ kind: "skills" }) },
  { name: "import-skill", kind: "app", run: () => ({ kind: "import-skill" }) },
  {
    name: "export-skill",
    kind: "app",
    run: (a) => (a ? { kind: "export-skill", name: a.split(/\s+/)[0].replace(/^\//, "") } : { kind: "skills" }),
  },
];

/**
 * All skills for a project: the built-ins, replaced by a project's or user's skill of the same name, then the
 * others; minus the ones turned off.
 */
export function allSkills(custom: CustomList | null, off: ReadonlySet<string> = new Set()): SkillInfo[] {
  const own = custom?.skills ?? [];
  const names = new Set(own.map((s) => s.name));
  const built = BUILT_IN_SKILLS.filter((b) => !names.has(b.name)).map(({ name, description, source }) => ({ name, description, source }));
  return [...built, ...own].filter((s) => !off.has(s.name));
}

/** Whether a session loaded a skill an MCP server offers, also through a subagent or a script. */
export const loadedMcpSkill = (items: readonly AgentItem[]): boolean =>
  items.some((it) => it.kind === "tool" && ((it.name === "skill" && it.status === "done" && String(it.args.name ?? "").includes(":")) || loadedMcpSkill(it.sub ?? [])));

/** The built-in skill a name loads, unless a project or user skill replaces it. */
export const builtInSkill = (name: string, custom: CustomList | null) =>
  custom?.skills.some((s) => s.name === name) ? undefined : BUILT_IN_SKILLS.find((b) => b.name === name);

/** Every command for the menu: skills first (what people use most), then app commands, then custom commands. */
export function slashCommands(custom: CustomList | null, opts: { off?: ReadonlySet<string> } = {}): SlashCommand[] {
  const t = translator("code");
  const out: SlashCommand[] = allSkills(custom, opts.off).map((s) => ({
    name: s.name,
    description: s.description,
    hint: t("slash.skillHint", { name: s.source === "built-in" ? selectKey(s.name) : "" }) || undefined,
    kind: "skill" as const,
    source: s.source,
  }));
  const taken = new Set(out.map((c) => c.name));
  for (const c of APP_COMMANDS)
    if (!taken.has(c.name)) {
      taken.add(c.name);
      out.push({ name: c.name, description: t("slash.app", { name: selectKey(c.name) }), hint: t("slash.appHint", { name: selectKey(c.name) }) || undefined, kind: "app" });
    }
  for (const c of custom?.commands ?? [])
    if (!taken.has(c.name)) {
      taken.add(c.name);
      out.push({ name: c.name, description: c.description, hint: t("slash.commandHint"), kind: "command", source: c.source });
    }
  return out;
}

/** The commands matching what's typed so far (`/te` → test, ...): name prefix first, then names and descriptions containing it. */
export function matchCommands(draft: string, all: SlashCommand[]): SlashCommand[] {
  const m = /^\/([\w:-]*)$/.exec(draft);
  if (!m) return [];
  const q = m[1].toLowerCase();
  const starts = all.filter((c) => c.name.toLowerCase().startsWith(q));
  const rest = q ? all.filter((c) => !c.name.toLowerCase().startsWith(q) && (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))) : [];
  return [...starts, ...rest];
}

/** What a typed `/command args` does, or null when it isn't one (plain text, or an unknown name, is sent as typed). */
export function parseCommand(text: string, custom: CustomList | null, off: ReadonlySet<string> = new Set()): CommandAction | null {
  const m = /^\/([\w:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const name = m[1].toLowerCase();
  const args = (m[2] ?? "").trim();
  // A server's skill is loaded by the agent with its tool, so the user is asked about it and the session remembers it.
  const served = allSkills(custom, off).find((s) => s.source === "mcp" && s.name.toLowerCase() === name);
  if (served) return { kind: "send", text: `Load the skill "${served.name}" with the skill tool and use it.${args ? `\n\nTask: ${args}` : ""}` };
  if (allSkills(custom, off).some((s) => s.name === name)) return { kind: "skill", name, args };
  const app = APP_COMMANDS.find((c) => c.name === name);
  if (app) return app.run(args);
  if (custom?.commands.some((c) => c.name === name)) return { kind: "custom", name, args };
  return null;
}

/** The message a skill run with `/name args` sends: its instructions, then the task. */
export function skillMessage(name: string, instructions: string, args: string): string {
  const body = instructions.replace(/^Skill "[^"]+"\. Follow these instructions:\s*/, "").trim();
  return `Use the skill "${name}". Its instructions:\n\n${body}${args ? `\n\nTask: ${args}` : ""}`;
}
