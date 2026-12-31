/**
 * The coding tools `ngtr launch` can start on this computer's local models (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models),
 * as `ngtr` and the desktop app's **Use your models in other apps** (app/crates/ngtr-app/src/local_api_settings.rs) list them.
 * What each is, in words, is `localModels.launchTools.about`; how each is started is desktop/cli/launch-tools.ts.
 */

export type ToolId = "claude" | "codex" | "opencode" | "aider" | "qwen" | "copilot" | "droid" | "kimi" | "pi" | "omp" | "poolside" | "openclaw" | "dsh" | "vscode" | "env";

export interface Tool {
  id: ToolId;
  name: string;
  /** The program it starts; empty for `env`, which runs the command given after `--`. */
  command: string;
  /** Where its own installer puts it when that isn't on PATH yet, from the home folder (or a full path). */
  alsoAt: string[];
  /** How to get it, a command or a page; shown when it isn't found. */
  install: string;
  /** The path it sends its requests to: a model is offered to it only when the API says the model answers it. */
  needs: "/v1/messages" | "/v1/responses" | "/v1/chat/completions";
  /** It runs one task given after `--`, and has nothing to do without it. */
  oneTask?: true;
  /** The model is picked inside it, from all of them, so `ngtr launch` doesn't ask. */
  picksModel?: true;
}

export const TOOLS: readonly Tool[] = [
  { id: "claude", name: "Claude Code", command: "claude", alsoAt: [".local/bin/claude", ".claude/local/claude"], install: "https://code.claude.com/docs/en/quickstart", needs: "/v1/messages" },
  { id: "codex", name: "Codex CLI", command: "codex", alsoAt: [], install: "npm install -g @openai/codex", needs: "/v1/responses" },
  { id: "opencode", name: "opencode", command: "opencode", alsoAt: [".opencode/bin/opencode"], install: "https://opencode.ai", needs: "/v1/chat/completions" },
  { id: "aider", name: "Aider", command: "aider", alsoAt: [".local/bin/aider"], install: "https://aider.chat/docs/install.html", needs: "/v1/chat/completions" },
  { id: "qwen", name: "Qwen Code", command: "qwen", alsoAt: [], install: "npm install -g @qwen-code/qwen-code", needs: "/v1/chat/completions" },
  { id: "copilot", name: "Copilot CLI", command: "copilot", alsoAt: [".local/bin/copilot"], install: "npm install -g @github/copilot", needs: "/v1/chat/completions" },
  { id: "droid", name: "Droid", command: "droid", alsoAt: [".local/bin/droid"], install: "https://docs.factory.ai", needs: "/v1/chat/completions" },
  { id: "kimi", name: "Kimi Code", command: "kimi", alsoAt: [".kimi-code/bin/kimi"], install: "https://www.kimi.com/code", needs: "/v1/chat/completions" },
  { id: "pi", name: "Pi", command: "pi", alsoAt: [".local/bin/pi"], install: "npm install -g @earendil-works/pi-coding-agent", needs: "/v1/chat/completions" },
  { id: "omp", name: "oh-my-pi", command: "omp", alsoAt: [".local/bin/omp", ".bun/bin/omp"], install: "https://omp.sh", needs: "/v1/chat/completions" },
  { id: "poolside", name: "Poolside", command: "pool", alsoAt: [".local/bin/pool"], install: "https://docs.poolside.ai", needs: "/v1/chat/completions" },
  { id: "openclaw", name: "OpenClaw", command: "openclaw", alsoAt: [], install: "npm install -g openclaw", needs: "/v1/chat/completions", oneTask: true },
  { id: "dsh", name: "DeepSeek Harness", command: "dsh", alsoAt: [], install: "npm install -g @deepseek-ai/dsh", needs: "/v1/chat/completions" },
  { id: "vscode", name: "VS Code", command: "code", alsoAt: ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"], install: "https://code.visualstudio.com", needs: "/v1/chat/completions", picksModel: true },
  { id: "env", name: "Any command", command: "", alsoAt: [], install: "", needs: "/v1/chat/completions" },
];

export const toolOf = (id: string): Tool | null => TOOLS.find((t) => t.id === id.toLowerCase()) ?? null;

/** Those Settings lists. `env` runs a command of the user's own: it has no name to look for there (`ngtr launch --list` shows it). */
export const LISTED_TOOLS = TOOLS.filter((t) => t.id !== "env");
/** Names and commands, not words: the same in every language. */
export const INSTALL_NGTR = "npm install -g @neuralgtr/ngtr";
export const LAUNCH_PICKER = "ngtr launch";

/** What to type to start it; a tool that runs one task needs that task. */
export const launchCommandOf = (tool: Tool, task: string) => `ngtr launch ${tool.id}${tool.oneTask ? ` -- "${task}"` : ""}`;
