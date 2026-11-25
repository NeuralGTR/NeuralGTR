/**
 * Slash commands in NeuralGTR Code's composer (docs/product/desktop.md#skills-and-slash-commands): built-in
 * ones, the project's and user's own (Markdown prompts in `.neuralgtr/commands/`, read by the desktop app),
 * and one per skill (`/name` asks the agent to use that skill). Typing `/` opens the menu; a command either
 * acts in the app (a new session, a mode) or becomes the message the agent gets. Every one is plain text in
 * the end, so they work with any model.
 */

import type { Mode } from "./tools";

export interface SkillInfo {
  name: string;
  description: string;
  source: "project" | "user";
}

export type CustomList = { skills: SkillInfo[]; commands: SkillInfo[] };

export type CommandAction =
  | { kind: "send"; text: string; mode?: Mode }
  | { kind: "mode"; mode: Mode }
  | { kind: "new" }
  /** A custom command: its prompt comes from the desktop app first. */
  | { kind: "custom"; name: string; args: string };

export interface SlashCommand {
  name: string;
  description: string;
  /** What to type after it, shown in the menu. */
  hint?: string;
  kind: "built-in" | "command" | "skill";
  source?: "project" | "user";
}

interface BuiltIn extends SlashCommand {
  run: (args: string) => CommandAction;
}

const send = (text: string, mode?: Mode): CommandAction => ({ kind: "send", text, ...(mode ? { mode } : {}) });

const BUILT_INS: BuiltIn[] = [
  {
    name: "init",
    description: "Write an AGENTS.md for this project",
    kind: "built-in",
    run: (a) =>
      send(
        "Create (or improve) the AGENTS.md file at the project root: instructions for coding agents working here. Explore the project first: what it is, the layout, how to install, run, test, lint and build it (the exact commands), code style and conventions, and anything a newcomer would get wrong. Keep it short and specific to this project, as a Markdown file with clear sections. If an AGENTS.md exists, keep what's still true and fill the gaps." +
          (a ? `\n\nAlso: ${a}` : ""),
      ),
  },
  {
    name: "review",
    description: "Review the uncommitted changes",
    hint: "what to focus on",
    kind: "built-in",
    run: (a) =>
      send(
        "Review the uncommitted changes in this project (git_status, git_diff, and read the files around them). Look for bugs, missing edge cases, broken tests, security problems and anything that goes against AGENTS.md. Report the findings most serious first, each with path:line, what's wrong and how to fix it. Don't change any files." +
          (a ? `\n\nFocus on: ${a}` : ""),
      ),
  },
  {
    name: "test",
    description: "Run the tests and fix what fails",
    hint: "which tests",
    kind: "built-in",
    run: (a) =>
      send(
        `Find how this project runs its tests (AGENTS.md, package.json, pyproject.toml, Makefile, ...), run ${a ? `these tests: ${a}` : "them"}, and fix what fails. Fix the code rather than weakening a test, unless the test is wrong; say which. Run them again until they pass, then report what you changed.`,
      ),
  },
  {
    name: "commit",
    description: "Commit the changes with a good message",
    hint: "message or notes",
    kind: "built-in",
    run: (a) =>
      send(
        `Commit the current changes: check git_status and git_diff, then call git_commit with ${a ? `this message (or one based on it): ${a}` : "a short message that describes the change, in the style of the project's recent commits (git_log)"}. Don't push.`,
      ),
  },
  {
    name: "explain",
    description: "Explain how something in the code works",
    hint: "file, function or feature",
    kind: "built-in",
    run: (a) =>
      send(
        `Explain ${a || "how this project is put together: its parts, how they fit and where to start reading"}. Read the code first, refer to files as path:line, and keep it clear and short. Don't change any files.`,
      ),
  },
  {
    name: "fix",
    description: "Find and fix a bug",
    hint: "the bug or error",
    kind: "built-in",
    run: (a) =>
      send(
        a
          ? `Find and fix this bug: ${a}\n\nReproduce it or find its cause in the code first, make the smallest fix that solves it, and check it (tests, or a command that shows it works).`
          : "Run the project's checks (tests, type checker, linter), find what's broken, and fix it.",
      ),
  },
  { name: "plan", description: "Plan first: read only, then propose a plan", hint: "the task", kind: "built-in", run: (a) => (a ? send(a, "plan") : { kind: "mode", mode: "plan" }) },
  { name: "ask", description: "Ask before edits and commands", kind: "built-in", run: () => ({ kind: "mode", mode: "ask" }) },
  { name: "auto-edit", description: "Edit freely, ask before commands", kind: "built-in", run: () => ({ kind: "mode", mode: "auto-edit" }) },
  { name: "full-auto", description: "Edit and run commands in the sandbox without asking", kind: "built-in", run: () => ({ kind: "mode", mode: "full-auto" }) },
  { name: "new", description: "Start a new session", kind: "built-in", run: () => ({ kind: "new" }) },
];

/** Every command for the menu: built-ins, then custom commands, then skills (a name already taken is skipped). */
export function slashCommands(custom: CustomList | null, opts: { sandbox?: boolean } = {}): SlashCommand[] {
  const out: SlashCommand[] = BUILT_INS.filter((c) => opts.sandbox !== false || c.name !== "full-auto").map(
    ({ name, description, hint, kind }) => ({ name, description, hint, kind }),
  );
  const taken = new Set(out.map((c) => c.name));
  for (const c of custom?.commands ?? [])
    if (!taken.has(c.name)) {
      taken.add(c.name);
      out.push({ name: c.name, description: c.description, hint: "arguments", kind: "command", source: c.source });
    }
  for (const s of custom?.skills ?? [])
    if (!taken.has(s.name)) {
      taken.add(s.name);
      out.push({ name: s.name, description: s.description, hint: "the task", kind: "skill", source: s.source });
    }
  return out;
}

/** The commands matching what's typed so far (`/te` → test, ...): name prefix first, then names and descriptions containing it. */
export function matchCommands(draft: string, all: SlashCommand[]): SlashCommand[] {
  const m = /^\/([\w-]*)$/.exec(draft);
  if (!m) return [];
  const q = m[1].toLowerCase();
  const starts = all.filter((c) => c.name.startsWith(q));
  const rest = q ? all.filter((c) => !c.name.startsWith(q) && (c.name.includes(q) || c.description.toLowerCase().includes(q))) : [];
  return [...starts, ...rest];
}

/** What a typed `/command args` does, or null when it isn't one (plain text, or an unknown name, is sent as typed). */
export function parseCommand(text: string, custom: CustomList | null): CommandAction | null {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const name = m[1].toLowerCase();
  const args = (m[2] ?? "").trim();
  const built = BUILT_INS.find((c) => c.name === name);
  if (built) return built.run(args);
  if (custom?.commands.some((c) => c.name === name)) return { kind: "custom", name, args };
  if (custom?.skills.some((s) => s.name === name))
    return send(`Use the skill "${name}": load it with the skill tool first, then follow it.${args ? `\n\nTask: ${args}` : ""}`);
  return null;
}

/** A custom command's prompt with what the user typed after it (`$ARGUMENTS`, or added at the end). */
export function fillCommand(body: string, args: string): string {
  if (body.includes("$ARGUMENTS")) return body.replaceAll("$ARGUMENTS", args).trim();
  return args ? `${body}\n\n${args}` : body;
}
