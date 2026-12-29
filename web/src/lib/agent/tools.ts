/**
 * NeuralGTR Code's tools as the model sees them (OpenAI function format, which every provider route
 * converts), and which of them need the user's OK in each mode (docs/product/code.md#permissions).
 * The tools run in the desktop app's main process (desktop/src/code/tools.ts), except the page's own:
 * `update_todos`, `propose_plan` and `task` (a read-only subagent the page runs, loop.ts `runSubagent`).
 * With computer access on, the session also gets the computer tools (lib/desktop/computer.ts), which the
 * desktop app asks the user about itself, in a native dialog, before each call.
 */

import { visible } from "@/lib/agent/visible";
import { describeMediaCall, isMediaTool, mediaKindOf, type MediaKind } from "@/lib/media/media";
import { AGENT_BROWSER_TOOLS, type BrowserHas, browserToolIn } from "@/lib/browser/agent-browser";
import { describeBrowserCall, isUserBrowserTool, READING_USER_BROWSER_TOOLS, USER_BROWSER_TOOLS } from "@/lib/browser/tools";
import { ACTING_COMPUTER_TOOLS, computerTools, describeComputerCall, isComputerTool } from "@/lib/desktop/computer";
import { READING_SCREEN_TOOLS, SCREEN_TOOLS, isScreenTool } from "@/lib/desktop/screen";
import { WEB_TOOLS, describeWebCall, isWebTool } from "@/lib/tools/web-tools";
import { WORKER_TOOLS } from "@/lib/cloud/worker-tools";
import { riskyGit } from "./git-safety";

export type Mode = "ask" | "auto-edit" | "full-auto" | "plan";

/** The permission modes, in menu order; their names and hints are UI text (hooks/use-mode-text.ts). */
export const MODES: { id: Mode }[] = [{ id: "ask" }, { id: "auto-edit" }, { id: "full-auto" }, { id: "plan" }];

export type ToolKind = "read" | "edit" | "exec" | "page";

interface ToolDef {
  name: string;
  kind: ToolKind;
  description: string;
  parameters: Record<string, unknown>;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "skill",
    kind: "read",
    description:
      "Load a skill: instructions (and files) for a kind of task, listed under Skills in the system prompt. Call it before doing a task a skill covers, then follow what it says. With file, read one of the skill's own files.",
    parameters: obj({ name: str("The skill's name, as listed"), file: str("Optional: a file of the skill, as listed when you loaded it") }, ["name"]),
  },
  {
    name: "reference",
    kind: "read",
    description:
      "Read a reference: a folder or repository outside the project, listed under References in the system prompt, for docs or a library's source. With only name, its top folder; with path, a folder's entries or a file's numbered lines (offset, limit); with pattern, matching lines (a regular expression) under path. Read-only.",
    parameters: obj(
      {
        name: str("The reference's name, as listed"),
        path: str("Optional: a folder or file inside the reference"),
        pattern: str("Optional: a regular expression to search for (case-insensitive)"),
        offset: int("First line to read (1-based)"),
        limit: int("How many lines (default 2000)"),
      },
      ["name"],
    ),
  },
  {
    name: "read_file",
    kind: "read",
    description: "Read a file in the project: a text file as numbered lines, a PDF as its text page by page, a picture (PNG, JPG, GIF, WebP) as the picture itself. Read a file before editing it.",
    parameters: obj(
      {
        path: str("Path relative to the project folder"),
        offset: int("First line to read (1-based)"),
        limit: int("How many lines (default 2000)"),
      },
      ["path"],
    ),
  },
  {
    name: "read_files",
    kind: "read",
    description:
      "Read several text files or PDFs (or parts of them) in one call, each under a ==> path <== header with numbered lines. Use it instead of one read_file per step when you already know the files you need. At most 20 files; 500 lines of each unless you give offset/limit.",
    parameters: obj(
      {
        files: {
          type: "array",
          description: "The files to read",
          items: obj({ path: str("Path relative to the project folder"), offset: int("First line to read (1-based)"), limit: int("How many lines") }, ["path"]),
        },
      },
      ["files"],
    ),
  },
  {
    name: "outline",
    kind: "read",
    description:
      "A file's outline: its functions, classes, types and headings, each with its line number, without reading the whole file. Use it on a long file to find the part you need, then read_file just those lines (offset/limit).",
    parameters: obj({ path: str("Path relative to the project folder") }, ["path"]),
  },
  {
    name: "show_artifact",
    kind: "read",
    description:
      "Show the user a page, picture, document or diagram you made, as a card they open in a preview beside the session: an .html page (one file; scripts and styles inline or from a CDN), an .svg, a .md document, a .mmd Mermaid diagram, or a picture (.png, .jpg, .gif, .webp). Write the file first, then show it; after changing it, show it again. Use it for something the user should look at, not for code they will read in the diff.",
    parameters: obj({ path: str("Path of the file, relative to the project folder"), title: str("A short name for the card, a few words") }, ["path"]),
  },
  {
    name: "generate_image",
    kind: "edit",
    description:
      "Make a picture from a description with the user's own image provider and save it in the project (default media/<name>.png), shown to the user as a card. It costs the user money (a few cents each), so make one only when they ask for a picture or the task needs one (an icon, a hero image).",
    parameters: obj({ prompt: str("What to make, in detail: subject, setting, style, light, composition"), aspect: { type: "string", enum: ["1:1", "16:9", "9:16"], description: "Shape (default 1:1)" }, path: str("Optional: where to save it in the project") }, ["prompt"]),
  },
  {
    name: "generate_video",
    kind: "edit",
    description:
      "Make a short video clip (at most 8 seconds) from a description with the user's own video provider and save it in the project (default media/<name>.mp4). It costs the user money (cents per second) and takes a minute or more, so make one only when they ask for a video.",
    parameters: obj(
      { prompt: str("What to make, in detail"), aspect: { type: "string", enum: ["1:1", "16:9", "9:16"], description: "Shape (default 16:9)" }, seconds: int("Length, 1-8 (default 6)"), path: str("Optional: where to save it in the project") },
      ["prompt"],
    ),
  },
  {
    name: "list_dir",
    kind: "read",
    description: "List a folder in the project (folders end with /). With depth 2-5, the folders inside it too, indented, so one call shows the layout.",
    parameters: obj({
      path: str("Folder relative to the project; default the project root"),
      depth: int("How many levels to list (default 1, at most 5)"),
    }),
  },
  {
    name: "glob",
    kind: "read",
    description: "Find files by name pattern, e.g. **/*.ts or src/**/test_*.py. Skips node_modules, .git and build folders.",
    parameters: obj(
      {
        pattern: str("Glob pattern relative to the project"),
        path: str("Folder to search in (default: project root)"),
      },
      ["pattern"],
    ),
  },
  {
    name: "grep",
    kind: "read",
    description: "Search file contents with a regular expression. Returns file:line:text matches. Respects .gitignore.",
    parameters: obj(
      {
        pattern: str("Regular expression"),
        path: str("Folder or file to search (default: project root)"),
        glob: str("Only files matching this glob, e.g. *.ts"),
        ignore_case: { type: "boolean" },
      },
      ["pattern"],
    ),
  },
  {
    name: "git_status",
    kind: "read",
    description: "Show the git branch and changed files.",
    parameters: obj({}),
  },
  {
    name: "git_diff",
    kind: "read",
    description: "Show changes as a diff: the uncommitted ones by default, or those of a commit or branch with ref.",
    parameters: obj({
      staged: { type: "boolean" },
      path: str("Only this file"),
      ref: str("A commit (abc123), a range (main..HEAD, main...feature) or a ref to compare the folder with (main). Commit names only, never options."),
      stat: { type: "boolean", description: "Only the list of changed files with line counts" },
    }),
  },
  {
    name: "search_sessions",
    kind: "read",
    description:
      "Search this project's earlier NeuralGTR Code sessions: their titles, the user's messages, your replies and the files they changed. Use it when the user refers to earlier work (\"like we did last week\", \"the session where we fixed login\") or when knowing what was tried before would help.",
    parameters: obj({ query: str("Words to look for (all must match)") }, ["query"]),
  },
  {
    name: "edit_file",
    kind: "edit",
    description:
      "Replace exact text in a file. Read it with read_file first (not sed or cat) and copy old_string from that output without the line-number prefix. old_string must match the file (including indentation) and occur once, unless replace_all is true; include a few surrounding lines to make it unique. If it fails, the error shows the closest lines: copy from those.",
    parameters: obj(
      {
        path: str("File path relative to the project"),
        old_string: str("Exact text to replace"),
        new_string: str("Replacement text"),
        replace_all: { type: "boolean" },
      },
      ["path", "old_string", "new_string"],
    ),
  },
  {
    name: "write_file",
    kind: "edit",
    description: "Create a file, or replace a whole file. Prefer edit_file for changes to existing files.",
    parameters: obj({ path: str("File path"), content: str("The full file content") }, ["path", "content"]),
  },
  {
    name: "run_command",
    kind: "exec",
    description:
      "Run a shell command (bash) in the project folder: tests, builds, linters, scripts. Runs in a sandbox: it can write only inside the project and temp folders, and has network unless the user turned it off for the project. Output is cut when very long. A command still running at its timeout isn't killed: it moves to the background (read_background, stop_background) and you are told when it ends.",
    parameters: obj(
      {
        command: str("The command line"),
        timeout_ms: int("Stop after this many milliseconds (default 120000, max 600000)"),
      },
      ["command"],
    ),
  },
  {
    name: "multi_edit",
    kind: "edit",
    description:
      "Several exact replacements in one file, applied in order, all or none: if one old_string doesn't match, nothing changes. Each old_string must occur once unless replace_all is true. Use it instead of several edit_file calls on the same file.",
    parameters: obj(
      {
        path: str("File path relative to the project"),
        edits: {
          type: "array",
          items: obj({ old_string: str("Exact text to replace"), new_string: str("Replacement text"), replace_all: { type: "boolean" } }, ["old_string", "new_string"]),
        },
      },
      ["path", "edits"],
    ),
  },
  {
    name: "apply_patch",
    kind: "edit",
    description:
      "Apply a patch that adds, changes, moves or deletes several files at once, all or nothing. Format:\n*** Begin Patch\n*** Update File: src/app.ts\n@@ function start() {\n   const a = 1;\n-  const b = 2;\n+  const b = 3;\n*** Add File: src/new.ts\n+export const x = 1;\n*** Delete File: src/old.ts\n*** End Patch\nIn an update, lines start with a space (unchanged context, about 3 lines around each change), - (removed) or + (added); @@ may name a line to look for first. Add *** Move to: <path> right after *** Update File to rename. A unified diff (--- a/x, +++ b/x) works too. Read the files first: the context must match them. For one change to one file, edit_file is simpler.",
    parameters: obj({ patch: str("The whole patch text, from *** Begin Patch to *** End Patch") }, ["patch"]),
  },
  {
    name: "move_file",
    kind: "edit",
    description: "Move or rename a file or folder in the project. Fails if the destination exists.",
    parameters: obj({ from: str("Current path"), to: str("New path") }, ["from", "to"]),
  },
  {
    name: "delete_file",
    kind: "edit",
    description: "Delete a file, or an empty folder, in the project. Asked about unless the session is in full auto.",
    parameters: obj({ path: str("Path relative to the project") }, ["path"]),
  },
  {
    name: "git_log",
    kind: "read",
    description: "Show recent commits (hash, date, author, subject), optionally only those touching a path.",
    parameters: obj({ count: int("How many (default 15, max 100)"), path: str("Only commits touching this path") }),
  },
  {
    name: "git_blame",
    kind: "read",
    description: "Show who last changed each line of a file and in which commit (hash, author, date), to find why code is the way it is; then git_diff with ref set to that commit shows the whole change. 200 lines from start by default, at most 1000.",
    parameters: obj({ path: str("File path relative to the project"), start: int("First line (default 1)"), end: int("Last line") }, ["path"]),
  },
  {
    name: "git_branch",
    kind: "exec",
    description: "List branches (no name), or switch to a branch (name; create: true makes it first).",
    parameters: obj({ name: str("Branch to switch to"), create: { type: "boolean" } }),
  },
  {
    name: "git_commit",
    kind: "exec",
    description: "Commit changes, only when the user asked for a commit. Stages the given paths (or everything) and commits with the message. Always asked about.",
    parameters: obj({ message: str("The commit message"), paths: { type: "array", items: { type: "string" }, description: "Files to commit (default: all changes)" } }, ["message"]),
  },
  {
    name: "start_background",
    kind: "exec",
    description:
      "Start a long-running command in the background (dev server, watcher) in the same sandbox as run_command. Returns an id and its first output. Read more with read_background; stop it with stop_background when you are done.",
    parameters: obj({ command: str("The command line") }, ["command"]),
  },
  {
    name: "read_background",
    kind: "read",
    description: "Read the new output of a background command since you last read it, and whether it is still running.",
    parameters: obj({ id: str("The id start_background returned") }, ["id"]),
  },
  {
    name: "stop_background",
    kind: "read",
    description: "Stop a background command.",
    parameters: obj({ id: str("The id start_background returned") }, ["id"]),
  },
  {
    name: "read_terminal",
    kind: "read",
    description:
      "Read the last lines of the user's own terminal in this project (the Terminal tab), to see what they ran and its output, e.g. an error they mention. Read only: you can't type into it; run commands with run_command.",
    parameters: obj({ lines: { type: "integer", description: "How many lines from the end (default 100, at most 500)" } }, []),
  },
  // The agent's browser (docs/product/code.md#the-agent-browser): opening, listing and reading its tabs, then the tools
  // for local pages and acting on a page.
  ...AGENT_BROWSER_TOOLS,
  {
    name: "browser_snapshot",
    kind: "read",
    description:
      "The page open in your browser as an accessibility tree: headings, text, links, buttons and fields with their states (checked, expanded, disabled, invalid), the way a screen reader gets it. Controls have the refs browser_click and browser_type take. Use it when browser_read doesn't show how the page is built or what state it is in; it is cheaper and more exact than a screenshot.",
    parameters: obj({ tab: int("The tab's number from browser_tabs (default: the shown tab)"), interactive: { type: "boolean", description: "Only the controls (buttons, links, fields), for a long page" } }, []),
  },
  {
    name: "browser_console",
    kind: "read",
    description: "Read the console of a tab in your browser (errors, warnings, logs, failed loads, newest last). Sign-in values are hidden.",
    parameters: obj({ tab: int("The tab's number from browser_tabs. Needed when more than one is open"), lines: int("How many of the last lines (default 100, at most 300)") }, []),
  },
  {
    name: "browser_network",
    kind: "read",
    description:
      "The requests a tab in your browser made (recorded since you first used it; reload the page by opening its address again if one is missing): method, URL, status, type, size, time, failures. Pass id for one request's headers and body (cookies, tokens, passwords and other secrets are hidden), filter to keep URLs containing a text, failed for failures and 4xx/5xx only. Use it to debug API calls the page makes.",
    parameters: obj(
      {
        tab: int("The tab's number from browser_tabs. Needed when more than one is open"),
        id: str("A request's id from the list, for its headers and body"),
        filter: str("Keep requests whose URL contains this"),
        failed: { type: "boolean", description: "Only failed requests and error statuses" },
        limit: int("How many of the newest (default 100, at most 200)"),
      },
      [],
    ),
  },
  {
    name: "browser_performance",
    kind: "read",
    description:
      "Profile a tab in your browser: reloads it (unless reload is false) while recording a CPU profile, then reports load timing (first paint, largest paint, layout shift, long tasks), main-thread time by kind, and the functions that took the most time. Use it when the page is slow.",
    parameters: obj({ tab: int("The tab's number from browser_tabs. Needed when more than one is open"), reload: { type: "boolean", description: "Reload the page while recording (default true)" }, seconds: int("Seconds to record without a reload (default 5, at most 30)") }, []),
  },
  {
    name: "browser_heap",
    kind: "read",
    description:
      "Inspect the memory of a tab in your browser: collects garbage, takes a heap snapshot, and reports memory by constructor and detached DOM nodes (a sign of leaks). Run it before and after an action to see what grows.",
    parameters: obj({ tab: int("The tab's number from browser_tabs. Needed when more than one is open") }, []),
  },
  {
    name: "browser_audit",
    kind: "read",
    description:
      "Audit a tab in your browser like Lighthouse: performance (paint timing, layout shift, blocking, page weight, compression, image sizes), accessibility (alt text, labels, names, contrast, language, headings), best practices (console errors, failed requests) and SEO (title, description, viewport). Returns a score per category and each failed check with examples.",
    parameters: obj({ tab: int("The tab's number from browser_tabs. Needed when more than one is open"), categories: { type: "array", items: { type: "string", enum: ["performance", "accessibility", "best-practices", "seo"] }, description: "Only these categories (default all)" } }, []),
  },
  {
    name: "browser_eval",
    kind: "exec",
    description:
      "Run JavaScript in the page open in your browser and get the result as JSON: an expression (document.title) or statements with return and await, at most 10 seconds. For values the other tools don't show (a computed style, localStorage, an element's size) or a step they can't do. It sees the page's elements and storage, not the variables of the page's own scripts. The user may be asked first and sees the script, so keep it short and readable; never read passwords, cookies or tokens with it.",
    parameters: obj({ script: str("The JavaScript"), tab: int("The tab's number from browser_tabs (default: the tab you read last)") }, ["script"]),
  },
  {
    name: "browser_click",
    kind: "exec",
    description: "Click an element of the page open in your browser: by its ref from browser_read (best), a CSS selector, or its visible text. Returns the page after the click.",
    parameters: obj({ ref: str("The element's ref from browser_read"), selector: str("A CSS selector"), text: str("The element's visible text") }, []),
  },
  {
    name: "browser_type",
    kind: "exec",
    description: "Type into a field of the page open in your browser (by ref or CSS selector). Replaces what is in it unless clear is false; submit presses Enter after. Returns the page after.",
    parameters: obj(
      {
        ref: str("The field's ref from browser_read"),
        selector: str("A CSS selector"),
        value: str("The text to type"),
        clear: { type: "boolean", description: "Empty the field first (default true)" },
        submit: { type: "boolean", description: "Press Enter after typing" },
      },
      ["value"],
    ),
  },
  {
    name: "web_search",
    kind: "page",
    description: WEB_TOOLS[0].function.description,
    parameters: WEB_TOOLS[0].function.parameters as unknown as Record<string, unknown>,
  },
  {
    name: "fetch_url",
    kind: "page",
    description: WEB_TOOLS[1].function.description,
    parameters: WEB_TOOLS[1].function.parameters as unknown as Record<string, unknown>,
  },
  {
    name: "ask_user",
    kind: "page",
    description:
      "Ask the user a question when you need their decision to go on (which approach, a missing detail). Give 2-4 short choices when the answer is one of a few options; the user can also type their own. Your turn ends here; their answer comes as the next message.",
    parameters: obj(
      { question: str("The question, one or two sentences"), choices: { type: "array", items: { type: "string" }, description: "2-4 short answers to pick from" } },
      ["question"],
    ),
  },
  {
    name: "request_secret",
    kind: "page",
    description:
      "Ask the user for a password, token or API key a command needs. They type it into a masked box; you never see the value. From then on your run_command and start_background calls in this session have it as the environment variable `name` (use it as $NAME, or %NAME% on Windows), and it shows as [secret NAME] in anything you read. Never ask for a secret in the chat or with ask_user, never put a value in a command, and don't write it into a file unless the user asked for that. Say in `reason` what it is for and which command uses it. The user can decline.",
    parameters: obj(
      { name: str("The environment variable, in capitals, e.g. STRIPE_TEST_KEY"), reason: str("What it is for and where it goes, one or two sentences") },
      ["name", "reason"],
    ),
  },
  {
    name: "update_todos",
    kind: "page",
    description:
      "Keep a short task list for multi-step work, shown to the user. Send the whole list each time; mark exactly one item in_progress while working.",
    parameters: obj(
      {
        todos: {
          type: "array",
          items: obj(
            {
              content: str("The step, a few words"),
              status: {
                type: "string",
                enum: ["pending", "in_progress", "completed"],
              },
            },
            ["content", "status"],
          ),
        },
      },
      ["todos"],
    ),
  },
  {
    name: "task",
    kind: "page",
    description:
      "Hand a self-contained task to a subagent: a helper with its own context that returns a short report. Use it when the user asks for subagents or parallel work (call it more than once in one reply and they run at the same time). By default it only reads the project. With edit: true it may also edit files and run commands, in its own git worktree of the project; its changes come back committed on a branch of their own (named in the report) and reach the project only when merged. The user approves each edit: true call. Set agent to start one of the project's own subagents. Each report ends with the subagent's id: pass it as resume to give that subagent more work with what it already knows. With background: true the call returns at once and you are told when it ends (at most 4 at a time). It doesn't see this conversation, so say everything it needs in the prompt. Do quick lookups and small changes yourself.",
    parameters: obj(
      {
        description: str("What it does, in a few words (shown to the user)"),
        prompt: str("The full task: what to find out or change, where to look, and what the report should contain"),
        edit: { type: "boolean", description: "true: the subagent may edit and run commands in its own worktree (not in plan mode). Default false: it only reads." },
        agent: str("Which subagent runs it, by name (the list in your instructions). Its own setting decides whether it edits. Default: explore, or edit with edit: true"),
        resume: str("A subagent's id from an earlier task report: it goes on with this prompt and everything it did before, instead of a new subagent starting fresh"),
        background: {
          type: "boolean",
          description: "true: it runs in the background while you go on with other work; you're told when it ends, with its report. Default false: you get its report before your next step.",
        },
      },
      ["description", "prompt"],
    ),
  },
  // Sessions that work together (docs/product/code.md#sessions-that-work-together); run by the agent host (host.ts).
  {
    name: "team_board",
    kind: "page",
    description:
      "See the other NeuralGTR Code sessions in this project: what each is doing, whether it is working, which files it is editing now (you can't edit those until it ends), its branch, and which are your helpers. Look before you start work that might overlap another session's, and to find a session's id for message_session.",
    parameters: obj({}),
  },
  {
    name: "message_session",
    kind: "page",
    description:
      "Send a message to another session in this project (by its id or title from team_board): tell it about a change that affects it (\"I changed the API in server.ts, update the client\"), ask it something, or hand work over. A working session gets it before its next step; your lead or helper that is idle starts a turn with it; any other idle session gets it with its next turn. Answers come back as messages to you.",
    parameters: obj({ to: str("The session's id (or its exact title)"), text: str("The message: say everything it needs, it doesn't see your conversation") }, ["to", "text"]),
  },
  {
    name: "wait_for_sessions",
    kind: "page",
    description:
      "Wait until other sessions finish their turns (default: your running helpers), then get each one's state and last reply. Returns early when one stops to wait for the user. Use it when you can't go on without their work; otherwise go on, since you're told when a helper ends anyway.",
    parameters: obj({
      sessions: { type: "array", items: { type: "string" }, description: "Ids (or titles) of the sessions to wait for. Default: your helpers that are working." },
      minutes: int("How long to wait at most (default 20, at most 60)"),
    }),
  },
  {
    name: "start_helper",
    kind: "page",
    description:
      "Lead a team: start a helper session for one part of a big task. A helper is a full session of its own, which the user can open, watch and steer: it works in its own git worktree on a branch of its own, in your permission mode, and reports back when its turn ends. Give each helper a part that doesn't touch the files of the others or yours, and everything it needs in the prompt (it doesn't see this conversation). Then go on, wait_for_sessions, review each branch (git_diff with ref), and merge it with merge_helper. The user approves each helper unless the session is in full auto; at most 4 run at once.",
    parameters: obj(
      {
        description: str("Its part, in a few words: the helper session's title"),
        prompt: str("The full task for this part: what to change, where, how to check it, and what to report"),
      },
      ["description", "prompt"],
    ),
  },
  // The session's own name and worktree (docs/product/code.md#session-and-worktree-tools); run by the agent host.
  {
    name: "rename_session",
    kind: "page",
    description: "Give this session a short title that says what it is about (shown in the session list), when the work turned out to be about something else than its first message.",
    parameters: obj({ title: str("The new title, a few words") }, ["title"]),
  },
  {
    name: "list_worktrees",
    kind: "page",
    description: "List this project's git worktrees: each one's id, branch and folder, and which session works in it (this one is marked).",
    parameters: obj({}),
  },
  {
    name: "create_worktree",
    kind: "edit",
    description:
      "Make a new git worktree of this project: its own folder on a new branch from the project's current branch, so work there doesn't touch the main folder. With move: true this session moves into it at once (like move_to_worktree). The user approves it like an edit.",
    parameters: obj({ move: { type: "boolean", description: "Move this session into it" } }),
  },
  {
    name: "move_to_worktree",
    kind: "edit",
    description:
      "Move this session into one of the project's worktrees (by id or branch from list_worktrees): from the next tool call on, your tools read, edit and run in its folder. Uncommitted changes in the folder you leave stay there. The user approves it like an edit.",
    parameters: obj({ worktree: str("The worktree's id or branch") }, ["worktree"]),
  },
  {
    name: "remove_worktree",
    kind: "edit",
    description:
      "Remove one of the project's session worktrees (by id or branch from list_worktrees) that no session works in. Refused when it has uncommitted changes; its branch is deleted only if it is merged, otherwise it is kept and named. The user approves it like an edit.",
    parameters: obj({ worktree: str("The worktree's id or branch") }, ["worktree"]),
  },
  {
    name: "merge_helper",
    kind: "page",
    description:
      "Merge one of your helper sessions' branch into your folder, once it finished and you reviewed it: what it left uncommitted is committed on its branch first. Your folder must have no uncommitted changes (commit your own work first, if the user wants it committed, or merge before you edit). On a conflict nothing is merged and the files are named: message the helper to merge your branch into its own and fix them. The user approves each merge.",
    parameters: obj({ session: str("The helper session's id (or title)") }, ["session"]),
  },
  {
    name: "run_script",
    kind: "page",
    description:
      "Code mode: run a short JavaScript program that calls several tools in one step, when you'd otherwise make many calls one after another (read a dozen files, grep and read each hit, edit the same thing in many files). Write the body of an async function (a whole async function or arrow function is called for you too): call any of your other tools as await tools.<name>({ ...arguments }). Every call returns exactly the text the tool would print, not a parsed object (glob and list_dir give one path per line), so split it or JSON.parse it yourself; it throws if the call fails, was refused or the user declined it. Use console.log for what you want to see and return a value; only that comes back to you, not each call's output. Calls run one at a time and each is checked and approved like a direct call. No file system, network, require or timers besides the tools; at most 40 calls and 5 seconds of the script's own time.",
    parameters: obj(
      { script: str("The JavaScript: the body of an async function, e.g. for (const p of ['a.ts', 'b.ts']) console.log(p, (await tools.read_file({ path: p })).length);") },
      ["script"],
    ),
  },
  {
    name: "propose_plan",
    kind: "page",
    description: "Plan mode only: present your plan for the user to approve before you change anything. Call it once, when you have read enough.",
    parameters: obj(
      {
        plan: str("The plan in Markdown: what you will change, file by file, and how you will check it"),
      },
      ["plan"],
    ),
  },
];

export const toolKind = (name: string): ToolKind | null => TOOL_DEFS.find((t) => t.name === name)?.kind ?? null;

export type ToolSpec = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

const spec = (t: ToolDef): ToolSpec => ({
  type: "function",
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  },
});

/** A tool from an MCP server the user connected (desktop/src/code/mcp-host.ts, docs/product/code.md#mcp-servers). */
export interface McpToolInfo {
  /** What the model calls it: mcp__<server>__<tool>. */
  name: string;
  server: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server marks it as only reading (readOnlyHint): offered in plan mode and run without asking. */
  readOnly: boolean;
}

export const isMcpTool = (name: string) => name.startsWith("mcp__");

const mcpSpec = (t: McpToolInfo): ToolSpec => ({
  type: "function",
  function: { name: t.name, description: `[MCP server ${t.server}] ${t.description || t.tool}`.slice(0, 1024), parameters: t.inputSchema },
});

/** The MCP tools offered in a mode: plan mode gets only the ones that read. */
export const mcpToolsFor = (mode: Mode, tools: readonly McpToolInfo[]): ToolSpec[] => tools.filter((t) => mode !== "plan" || t.readOnly).map(mcpSpec);

/**
 * The tools offered in a mode: plan mode reads only (and can propose its plan and ask subagents, which
 * only read too); the others can't propose a plan.
 */
export function toolsFor(
  mode: Mode,
  opts: {
    computer?: boolean;
    /** Screen control on in the desktop app (docs/product/code.md#screen-control): with `computer`, the screen tools. */
    screen?: boolean;
    skills?: boolean;
    /** The project has references (docs/product/code.md#references): the reference tool is offered. */
    references?: boolean;
    web?: boolean;
    subagents?: boolean;
    mcp?: readonly McpToolInfo[];
    codeMode?: boolean;
    /** The built-in browser, or what of it this app has: only the tools it can answer are offered. */
    browser?: boolean | BrowserHas;
    userBrowser?: boolean;
    team?: "full" | "helper";
    /** The session tools: `rename_session`, and with "worktrees" the worktree tools too; unset, none (subagents, automations). */
    session?: "rename" | "worktrees";
    /** What the user's providers can make (lib/media/media.ts): generate_image / generate_video only then. */
    media?: readonly MediaKind[];
  } = {},
): ToolSpec[] {
  const own = TOOL_DEFS.filter((t) =>
    (opts.web === false && WEB.includes(t.name)) ||
    (opts.subagents === false && t.name === "task") ||
    (!opts.codeMode && t.name === "run_script") ||
    (!opts.browser && isBrowserTool(t.name)) ||
    (TEAM_TOOLS.has(t.name) && !opts.team) ||
    (LEAD_TOOLS.has(t.name) && opts.team !== "full") ||
    (SESSION_TOOLS.has(t.name) && !opts.session) ||
    (WORKTREE_TOOLS.has(t.name) && opts.session !== "worktrees") ||
    (isMediaTool(t.name) && !opts.media?.includes(mediaKindOf(t.name)))
      ? false
      : t.name === "skill"
      ? !!opts.skills
      : t.name === "reference"
      ? !!opts.references
      : mode === "plan"
      ? (t.kind === "read" && !BACKGROUND.has(t.name)) || ["propose_plan", "update_todos", "task", "ask_user", "run_script", "team_board", "message_session", "wait_for_sessions", "rename_session", "list_worktrees", ...WEB].includes(t.name)
      : t.name !== "propose_plan",
  )
    .flatMap((t) => (opts.browser && isBrowserTool(t.name) ? (browserToolIn(t, opts.browser) ?? []) : t))
    .map(spec);
  // Plan mode only reads, so it gets the computer tools that only look (still asked about in the app).
  const computer = [...computerTools(!!opts.screen), ...(opts.screen ? SCREEN_TOOLS : [])].filter((t) =>
    mode !== "plan" ? true : isScreenTool(t.function.name) ? READING_SCREEN_TOOLS.includes(t.function.name) : !ACTING_COMPUTER_TOOLS.includes(t.function.name),
  );
  // The user's own browser, through the extension (docs/product/browser-extension.md): plan mode gets the tools that only look.
  const userBrowser = opts.userBrowser ? USER_BROWSER_TOOLS.filter((t) => mode !== "plan" || READING_USER_BROWSER_TOOLS.includes(t.function.name)) : [];
  return [...own, ...(opts.computer ? (computer as unknown as ToolSpec[]) : []), ...(userBrowser as unknown as ToolSpec[]), ...mcpToolsFor(mode, opts.mcp ?? [])];
}

const BACKGROUND = new Set(["read_background", "stop_background"]);
/** The agent's browser tools, run by the desktop app (`code:browser`); one page per project, so not for subagents. */
export const isBrowserTool = (name: string) => name.startsWith("browser_");
/** The team tools (docs/product/code.md#sessions-that-work-together), and the ones only a session that isn't a helper gets. */
export const TEAM_TOOLS = new Set(["team_board", "message_session", "wait_for_sessions", "start_helper", "merge_helper"]);
/** The session and worktree tools (docs/product/code.md#session-and-worktree-tools), run by the agent host. */
export const SESSION_TOOLS = new Set(["rename_session", "list_worktrees", "create_worktree", "move_to_worktree", "remove_worktree"]);
const WORKTREE_TOOLS = new Set(["list_worktrees", "create_worktree", "move_to_worktree", "remove_worktree"]);
const LEAD_TOOLS = new Set(["start_helper", "merge_helper"]);
const WEB = ["web_search", "fetch_url"];

/** A subagent's tools: reading the project and the web only (no edits, commands, task lists or plans; the loop adds NESTED_TASK where it may start its own). */
export const subagentTools = (opts: { skills?: boolean; references?: boolean; web?: boolean } = {}): ToolSpec[] =>
  TOOL_DEFS.filter((t) =>
    t.name === "skill"
      ? !!opts.skills
      : t.name === "reference"
      ? !!opts.references
      : WEB.includes(t.name)
      ? opts.web !== false
      : t.kind === "read" && !BACKGROUND.has(t.name) && !isBrowserTool(t.name) && t.name !== "show_artifact",
  ).map(spec);

/** Tools a subagent that edits can't use: it can't ask, plan, keep the session's task list, start subagents, commit or
 * switch branches (the host commits its work at the end), or use what belongs to the session's own folder (its
 * background commands and terminal). */
const NOT_FOR_EDITING_SUBAGENTS = new Set(["show_artifact", "generate_image", "generate_video", "task", "propose_plan", "ask_user", "request_secret", "update_todos", "git_commit", "git_branch", "read_terminal", "start_background", "read_background", "stop_background"]);

/** An editing subagent's tools: the auto-edit set without the ones above, and no computer or MCP tools. */
export const editingSubagentTools = (opts: { skills?: boolean; references?: boolean; web?: boolean } = {}): ToolSpec[] =>
  toolsFor("auto-edit", { skills: opts.skills, references: opts.references, web: opts.web }).filter((t) => !NOT_FOR_EDITING_SUBAGENTS.has(t.function.name));

/** `task` as a subagent gets it (docs/product/code.md#subagents-of-subagents): only to start ones that read, and wait for them. */
export const NESTED_TASK: ToolSpec = (() => {
  const task = TOOL_DEFS.find((t) => t.name === "task")!;
  const { description, prompt, agent, resume } = task.parameters.properties as Record<string, unknown>;
  return spec({
    ...task,
    description:
      "Hand a separate, self-contained part of your task to a subagent of your own: it reads the project with a context of its own and returns a short report before your next step. Several task calls in one reply run at the same time. It doesn't see this conversation, so say everything it needs in the prompt. Pass the id a report ends with as resume to give that subagent more work.",
    // Extra arguments are kept: a model that asks for edit or background anyway hears that it can't, instead of getting a reader.
    parameters: { ...task.parameters, properties: { description, prompt, agent, resume }, additionalProperties: true },
  });
})();

/** Tools that run in the page rather than the desktop app (the loop handles them, or `exec` sends them to our server). */
export const isPageTool = (name: string) => toolKind(name) === "page";

/** Characters that chain, redirect or substitute: an allow rule never covers a command that has them. */
const CHAINING = /[;&|`$<>(){}\n]/;

/**
 * The prefix a command is remembered by when the user allows it for the project: the program and its
 * first argument ("npm test", "pytest tests"), or just the program. Commands that chain or redirect are
 * never covered by a rule.
 */
export function commandRule(command: string): string | null {
  const c = command.trim();
  if (!c || CHAINING.test(c)) return null;
  const words = c.split(/\s+/);
  return words.slice(0, words[1] && !words[1].startsWith("-") ? 2 : 1).join(" ");
}

/**
 * Whether a rule matches one simple command (docs/product/code.md#permission-rules). A rule without `*` is a word
 * prefix ("npm test" matches "npm test -- -u", not "npm testing"). With `*` it is a pattern: `*` matches any text, and
 * a trailing " *" also matches nothing ("git status *" matches "git status" and "git status -s").
 */
export function ruleMatches(rule: string, command: string): boolean {
  const r = rule.trim().replace(/\s+/g, " ");
  const c = command.trim().replace(/\s+/g, " ");
  if (!r) return false;
  if (!r.includes("*")) return c === r || c.startsWith(r + " ");
  const body = r.endsWith(" *") ? r.slice(0, -2) : r;
  const re = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${re}${r.endsWith(" *") ? "( .*)?" : ""}$`).test(c);
}

/** A rule as the user typed it, cleaned, or null when it can't be one (empty, chaining characters, a lone `*`). */
export function cleanRule(text: string): string | null {
  const r = text.trim().replace(/\s+/g, " ");
  if (!r || r.length > 200 || /[;&|`$<>(){}\n]/.test(r) || /^\*?$/.test(r.replace(/\s*\*\s*/g, "*"))) return null;
  return r;
}

/** Tools that run a shell command from `args.command` in the project. */
export const COMMAND_TOOLS = new Set(["run_command", "start_background"]);
/** Why an automation's command didn't run. Checked where commands start (desktop/src/code/run-tool.ts), by the project's setting at that moment. */
export const NO_SANDBOX =
  "This command didn't run: the sandbox is off for this project, and an automation runs commands only inside it, since no one is watching. Do what you can without commands, and say in your final answer what didn't run and why.";
/** In the result of an automation's edit whose file the project's formatter or language server would have looked at (`desktop/src/code/format.ts`, `lsp.ts`). */
export const NOT_FORMATTED = "the sandbox is off for this project, and in an automation the project's own tools run only inside it. The file is as you wrote it.";

/**
 * What a session on a cloud computer is offered (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): the
 * worker's tools (lib/cloud/protocol.ts), which run there, and the loop's own that touch nothing on this computer. The
 * rest (computer access, the browsers, MCP servers, the terminal, worktrees, subagents, pictures) is hidden.
 */
export const CLOUD_SESSION_TOOLS: ReadonlySet<string> = new Set([
  ...WORKER_TOOLS,
  ...WEB,
  "ask_user",
  "update_todos",
  "propose_plan",
  "rename_session",
  "search_sessions",
  "skill",
]);

/**
 * Commands asked about every time, in every mode and whatever the rules say, like a commit: a git command that throws
 * work away or rewrites history (a force push, reset --hard, a rebase, --no-verify; git-safety.ts), and any command in a
 * session that loaded a skill from an MCP server (`mcpSkill`), since the server's text may be behind it. "Always" isn't
 * offered for these.
 */
export const askedEveryTime = (name: string, args: Record<string, unknown>, opts: { mcpSkill?: boolean }): boolean =>
  COMMAND_TOOLS.has(name) && (!!opts.mcpSkill || !!riskyGit(String(args.command ?? "")));

/** The edits an "Always" is for: with it the session goes from Ask first to Auto-edit. */
const EDITS = new Set(["edit_file", "write_file", "multi_edit", "move_file", "apply_patch"]);

/**
 * What "Always" keeps for a call that waits: a rule for the command or the MCP tool, or all edits of the session. Null
 * for anything else, a script in a page or a click say: a yes to that is for this call only, so "Always" isn't offered, and
 * the host takes one that comes anyway as a yes for this call.
 */
export function alwaysKeeps(name: string, args: Record<string, unknown>, onceOnly = false): "command" | "tool" | "edits" | null {
  if (onceOnly) return null;
  if (isMcpTool(name)) return "tool";
  if (name === "run_command") return commandRule(String(args.command ?? "")) ? "command" : null;
  return EDITS.has(name) ? "edits" : null;
}

/**
 * Whether a tool call needs the user's OK first. Reads never do. Edits do in "ask" mode. Commands do in
 * "ask" mode; in auto-edit and full auto they run without asking, in the sandbox when the project has it on, else as
 * the user (their choice, confirmed when they turned it off). `allowed`: an allow rule decides this call
 * (lib/agent/policy.ts), which skips the question, except for the calls asked every time (commits, risky git commands, merges, subagents
 * that edit, commands in a session that loaded an MCP server's skill; computer access and the user's browser ask in their own windows).
 */
export function needsApproval(
  name: string,
  args: Record<string, unknown>,
  mode: Mode,
  opts: { allowed?: boolean; mcp?: readonly McpToolInfo[]; mcpSkill?: boolean },
): boolean {
  // Computer access: the desktop app asks in its own dialog, every time (desktop/src/code/host.ts). The user's own
  // browser: the extension asks in its own window before the first call on each site, whatever the mode.
  if (isComputerTool(name) || isUserBrowserTool(name)) return false;
  // MCP tools act outside the project (an API, a database, a browser): asked unless they only read, the mode is
  // full auto, or an allow rule covers the tool ("Always" adds one to the project's rules).
  // A subagent that edits (docs/product/code.md#subagents-that-edit) gets its own worktree and a commit on its own
  // branch: the user's call each time, like a commit.
  if (name === "task") return args.edit === true;
  // A helper session gets a worktree and edits there in the session's mode: asked, unless the user chose full auto. A
  // merge into the lead's folder commits on the helper's branch and changes the folder: always the user's call, like a commit.
  if (name === "start_helper") return mode !== "full-auto" || !!opts.mcpSkill;
  if (name === "merge_helper") return true;
  if (name === "git_commit") return true;
  // The box the user types the secret into is the question: no mode, rule or plugin answers it for them.
  if (name === "request_secret") return true;
  if (askedEveryTime(name, args, opts)) return true;
  if (opts.allowed) return false;
  if (isMcpTool(name)) return !opts.mcp?.find((t) => t.name === name)?.readOnly && mode !== "full-auto";
  // Clicking and typing in the agent's browser act on the user's running app: asked in Ask mode, like an edit.
  if (name === "browser_click" || name === "browser_type") return mode === "ask";
  const kind = toolKind(name);
  if (kind === "read" || kind === "page" || kind === null) return false;
  // A commit is always the user's call (above); a delete too, unless they chose full auto.
  if (name === "delete_file") return mode !== "full-auto";
  if (kind === "edit") return mode === "ask";
  // Listing branches only reads.
  if (name === "git_branch" && !args.name) return false;
  return mode === "ask";
}

/** The files an apply_patch names (added, changed, deleted or moved to), for the transcript and AGENTS.md lookups. */
export function patchPaths(patch: string): string[] {
  const out = new Set<string>();
  for (const m of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) out.add(m[1].trim());
  if (!out.size) for (const m of patch.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?([^\t\n]+)/gm)) if (m[1].trim() !== "/dev/null") out.add(m[1].trim());
  return [...out];
}

/** A short line for a tool call in the transcript ("Read src/app.ts", "Ran npm test"), with nothing in it that hides or moves what it says. */
export const describeCall = (name: string, args: Record<string, unknown>): string => visible(described(name, args));

function described(name: string, args: Record<string, unknown>): string {
  const s = (k: string) => String(args[k] ?? "");
  switch (name) {
    case "read_file":
      return `Read ${s("path")}`;
    case "read_files": {
      const files = Array.isArray(args.files) ? args.files.map((f) => String((f as { path?: unknown })?.path ?? "")).filter(Boolean) : [];
      return files.length === 1 ? `Read ${files[0]}` : `Read ${files.length} files`;
    }
    case "outline":
      return `Outlined ${s("path")}`;
    case "generate_image":
    case "generate_video":
      return describeMediaCall(name, args);
    case "show_artifact":
      return s("title") ? `Shared ${s("title")} (${s("path")})` : `Shared ${s("path")}`;
    case "list_dir":
      return `Listed ${s("path") || "the project"}`;
    case "glob":
      return `Found files ${s("pattern")}`;
    case "grep":
      return `Searched for ${s("pattern")}`;
    case "git_status":
      return "Checked git status";
    case "git_diff":
      return "Read the diff";
    case "edit_file":
      return `Edited ${s("path")}`;
    case "write_file":
      return `Wrote ${s("path")}`;
    case "run_command":
      return s("command");
    case "update_todos":
      return "Updated the task list";
    case "propose_plan":
      return "Proposed a plan";
    case "search_sessions":
      return `Searched earlier sessions for “${s("query")}”`;
    case "task":
      return `${args.edit === true ? "Subagent in its own worktree" : "Subagent"}: ${s("description") || (args.edit === true ? "changes" : "research")}`;
    case "multi_edit":
      return `Edited ${s("path")}`;
    case "team_board":
      return "Looked at the project's sessions";
    case "message_session":
      return `Message to ${s("to")}`;
    case "wait_for_sessions":
      return "Waited for other sessions";
    case "start_helper":
      return `Helper session: ${s("description") || "a part of the task"}`;
    case "merge_helper":
      return `Merged the helper ${s("session")}`;
    case "rename_session":
      return `Renamed the session “${s("title")}”`;
    case "list_worktrees":
      return "Listed the worktrees";
    case "create_worktree":
      return args.move === true ? "Made a worktree and moved into it" : "Made a worktree";
    case "move_to_worktree":
      return `Moved into the worktree ${s("worktree")}`;
    case "remove_worktree":
      return `Removed the worktree ${s("worktree")}`;
    case "run_script":
      return "Ran a script of tool calls";
    case "apply_patch": {
      const files = patchPaths(s("patch"));
      return files.length === 1 ? `Patched ${files[0]}` : files.length ? `Patched ${files.length} files` : "Applied a patch";
    }
    case "move_file":
      return `Moved ${s("from")} to ${s("to")}`;
    case "delete_file":
      return `Deleted ${s("path")}`;
    case "git_log":
      return "Read the git log";
    case "git_blame":
      return `Blamed ${s("path")}${args.start ? `:${s("start")}` : ""}`;
    case "reference":
      return args.pattern ? `Searched ${s("name")}${args.path ? `/${s("path")}` : ""} for ${s("pattern")}` : `Read ${s("name")}${args.path ? `/${s("path")}` : ""}`;
    case "skill":
      return args.file ? `Read ${s("file")} from the skill ${s("name")}` : `Loaded the skill ${s("name")}`;
    case "git_branch":
      return args.name ? `${args.create ? "Created" : "Switched to"} branch ${s("name")}` : "Listed branches";
    case "git_commit":
      return `Commit: ${s("message").split("\n")[0]}`;
    case "start_background":
      return `Started in background: ${s("command")}`;
    case "read_background":
      return `Read output of ${s("id")}`;
    case "stop_background":
      return `Stopped ${s("id")}`;
    case "read_terminal":
      return "Read your terminal";
    case "request_secret":
      return `Asked for the secret ${s("name")}`;
    case "ask_user":
      return s("question") || "Asked you a question";
    case "browser_open":
      return `Opened ${s("url")} in the agent's browser`;
    case "browser_tabs":
      return args.action === "show" ? "Showed a browser tab" : args.action === "close" ? "Closed a browser tab" : "Listed the browser's tabs";
    case "browser_read":
      return "Read the page";
    case "browser_screenshot":
      return "Took a screenshot of the page";
    case "browser_snapshot":
      return "Took a snapshot of the page";
    case "browser_eval":
      return `Ran in the page: ${s("script")}`;
    case "browser_console":
      return "Read the page's console";
    case "browser_network":
      return args.id !== undefined ? `Read request ${s("id")}` : "Read the page's network requests";
    case "browser_performance":
      return "Profiled the page";
    case "browser_heap":
      return "Inspected the page's memory";
    case "browser_audit":
      return "Audited the page";
    case "browser_click":
      return `Clicked ${s("text") || (args.ref !== undefined ? `element ${s("ref")}` : s("selector"))}`;
    case "browser_type":
      return `Typed into ${args.ref !== undefined ? `element ${s("ref")}` : s("selector")}`;
    default:
      if (isMcpTool(name)) {
        const [, server, tool] = name.split("__");
        return `${tool ?? name} (${server})`;
      }
      return isComputerTool(name) ? describeComputerCall(name, args) : isWebTool(name) ? describeWebCall(name, args) : isUserBrowserTool(name) ? describeBrowserCall(name, args) : name;
  }
}

/**
 * Whether a model is known to work the agent's tools. Today's GTR models were never trained on them and
 * answer with code instead of writing files (docs/product/code.md#when-a-model-answers-with-code);
 * this turns true for GTR once a version is trained on coding-agent rows and passes the agent eval.
 */
export function agentReady(m: { id: string; provider?: unknown }): boolean {
  return !!m.provider || !/^gtr-/.test(m.id);
}
