/**
 * `ngtr launch <tool>` (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models): how each coding tool
 * we know is pointed at the desktop app's local API, as pure data so it can be tested as a table. cli/launch.ts is the
 * driver: it finds the API and its key, picks the model, finds the tool and starts it with this plan.
 *
 * Every plan is environment variables and command-line arguments of that one run: no tool's settings file is read,
 * written or merged, so there is nothing to undo and the user's own setup is never touched. The key goes only into
 * the child's environment (never a file, never an argument, which other users can see in the process list); a plan
 * that needs it inside a value carries it there, and `masked` hides it in anything printed.
 *
 * Each tool's variables are the ones its own documentation gives (checked 2026-12-18):
 * - Claude Code: ANTHROPIC_BASE_URL (without /v1), ANTHROPIC_AUTH_TOKEN (sent as a bearer token), ANTHROPIC_MODEL and
 *   the alias variables, CLAUDE_CODE_SUBAGENT_MODEL, CLAUDE_CODE_MAX_CONTEXT_TOKENS and _MAX_OUTPUT_TOKENS, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
 *   (code.claude.com/docs/en/env-vars, /llm-gateway, /model-config).
 * - Codex CLI: `-c` overrides of model_provider and model_providers.<id> (base_url, env_key, wire_api "responses", the
 *   only one it supports) and model (developers.openai.com/codex/config-reference).
 * - opencode: OPENCODE_CONFIG_CONTENT, an inline config merged over the user's; version 1 takes `provider` with
 *   `@ai-sdk/openai-compatible` and `--model`, version 2 `providers` with its own package and `--standalone`
 *   (opencode.ai/docs/config, /providers).
 * - Aider: OPENAI_API_BASE, OPENAI_API_KEY and `--model openai/<name>` (aider.chat/docs/llms/openai-compat.html).
 * - Qwen Code: OPENAI_BASE_URL, OPENAI_API_KEY, OPENAI_MODEL (qwenlm.github.io/qwen-code-docs, authentication).
 */

export type ToolId = "claude" | "codex" | "opencode" | "aider" | "qwen" | "env";

export interface Tool {
  id: ToolId;
  name: string;
  /** The program it starts; empty for `env`, which runs the command given after `--`. */
  command: string;
  /** Where its own installer puts it when that isn't on PATH yet, from the home folder. */
  alsoAt: string[];
  /** How to get it, shown when it isn't found. */
  install: string;
  /** The path it sends its requests to: a model is offered to it only when the API says the model answers it. */
  needs: "/v1/messages" | "/v1/responses" | "/v1/chat/completions";
}

export const TOOLS: readonly Tool[] = [
  { id: "claude", name: "Claude Code", command: "claude", alsoAt: [".local/bin/claude", ".claude/local/claude"], install: "https://code.claude.com/docs/en/quickstart", needs: "/v1/messages" },
  { id: "codex", name: "Codex CLI", command: "codex", alsoAt: [], install: "npm install -g @openai/codex", needs: "/v1/responses" },
  { id: "opencode", name: "opencode", command: "opencode", alsoAt: [".opencode/bin/opencode"], install: "https://opencode.ai", needs: "/v1/chat/completions" },
  { id: "aider", name: "Aider", command: "aider", alsoAt: [".local/bin/aider"], install: "https://aider.chat/docs/install.html", needs: "/v1/chat/completions" },
  { id: "qwen", name: "Qwen Code", command: "qwen", alsoAt: [], install: "npm install -g @qwen-code/qwen-code", needs: "/v1/chat/completions" },
  { id: "env", name: "Any command", command: "", alsoAt: [], install: "", needs: "/v1/chat/completions" },
];

export const toolOf = (id: string): Tool | null => TOOLS.find((t) => t.id === id.toLowerCase()) ?? null;

export interface LaunchModel {
  id: string;
  /** The context it runs with, from the API's model list, when it says. */
  context?: number;
  /** The paths it answers, from the same list; an older app's list doesn't say, and then every model is offered. */
  endpoints?: string[];
}

export interface LaunchInput {
  /** The local API's origin, `http://127.0.0.1:11800`. */
  origin: string;
  key: string;
  model: LaunchModel;
  /** Arguments for the tool, after `--`; for `env` the command and its arguments. */
  extra: string[];
  /** `opencode --version`, when it could be read: 2.x takes another config format. */
  opencodeVersion?: string | null;
}

export interface Plan {
  file: string;
  args: string[];
  /** Set for the run; null unsets a variable the user's environment has, so it can't send the tool elsewhere. */
  env: Record<string, string | null>;
}

/** The provider id the tools that name one are given; the key's variable for those that read it from one. */
const PROVIDER = "neuralgtr";
export const KEY_VAR = "NEURALGTR_API_KEY";

/** Claude Code's other ways to reach a model, each of which would win over the base URL. */
const CLAUDE_ELSEWHERE = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ANTHROPIC_API_KEY"];

/** A TOML basic string, as Codex parses a `-c` value. */
const toml = (s: string) => JSON.stringify(s);

const opencodeMajor = (v: string | null | undefined) => Number(/(\d+)\.\d+/.exec(v ?? "")?.[1] ?? 1);

export function plan(tool: Tool, input: LaunchInput): Plan {
  const { origin, key, model, extra } = input;
  const v1 = `${origin}/v1`;
  const ctx = model.context && model.context > 0 ? model.context : null;
  // Tools keep room for their longest answer inside the window: a quarter of it, at most 32K, leaves the rest for the
  // prompt (Claude Code's default would leave nothing of a 32K window and refuse every prompt).
  const output = ctx ? Math.min(32_000, Math.floor(ctx / 4)) : null;
  switch (tool.id) {
    case "claude":
      return {
        file: tool.command,
        args: extra,
        env: {
          ANTHROPIC_BASE_URL: origin,
          ANTHROPIC_AUTH_TOKEN: key,
          ANTHROPIC_MODEL: model.id,
          ANTHROPIC_DEFAULT_OPUS_MODEL: model.id,
          ANTHROPIC_DEFAULT_SONNET_MODEL: model.id,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: model.id,
          CLAUDE_CODE_SUBAGENT_MODEL: model.id,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          ...(ctx ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(ctx), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(output) } : {}),
          ...Object.fromEntries(CLAUDE_ELSEWHERE.map((k) => [k, null])),
        },
      };
    case "codex": {
      const set = [
        `model_provider=${toml(PROVIDER)}`,
        `model_providers.${PROVIDER}.name=${toml("NeuralGTR")}`,
        `model_providers.${PROVIDER}.base_url=${toml(v1)}`,
        `model_providers.${PROVIDER}.env_key=${toml(KEY_VAR)}`,
        `model_providers.${PROVIDER}.wire_api=${toml("responses")}`,
        `model=${toml(model.id)}`,
        ...(ctx ? [`model_context_window=${ctx}`] : []),
      ];
      return { file: tool.command, args: [...set.flatMap((s) => ["-c", s]), ...extra], env: { [KEY_VAR]: key } };
    }
    case "opencode": {
      const entry = ctx ? { name: model.id, limit: { context: ctx, output } } : { name: model.id };
      const ref = `${PROVIDER}/${model.id}`;
      if (opencodeMajor(input.opencodeVersion) >= 2) {
        const config = { $schema: "https://opencode.ai/config.json", model: ref, providers: { [PROVIDER]: { name: "NeuralGTR", package: "@opencode/ai/providers/openai-compatible", env: [KEY_VAR], settings: { baseURL: v1 }, models: { [model.id]: entry } } } };
        // Version 2's shared service doesn't read this run's config; --standalone runs its own.
        return { file: tool.command, args: extra.length ? extra : ["--standalone"], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config), [KEY_VAR]: key } };
      }
      const config = { $schema: "https://opencode.ai/config.json", model: ref, provider: { [PROVIDER]: { npm: "@ai-sdk/openai-compatible", name: "NeuralGTR", options: { baseURL: v1, apiKey: key }, models: { [model.id]: entry } } } };
      // An agent of the user's own may name its model; --model wins over it.
      return { file: tool.command, args: extra.length ? extra : ["--model", ref], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
    }
    case "aider":
      return { file: tool.command, args: ["--model", `openai/${model.id}`, ...extra], env: { OPENAI_API_BASE: v1, OPENAI_API_KEY: key } };
    case "qwen":
      return { file: tool.command, args: extra, env: { OPENAI_BASE_URL: v1, OPENAI_API_KEY: key, OPENAI_MODEL: model.id } };
    case "env":
      return {
        file: extra[0] ?? "",
        args: extra.slice(1),
        env: {
          OPENAI_BASE_URL: v1,
          OPENAI_API_BASE: v1,
          OPENAI_API_KEY: key,
          OPENAI_MODEL: model.id,
          ANTHROPIC_BASE_URL: origin,
          ANTHROPIC_API_KEY: key,
          ANTHROPIC_MODEL: model.id,
          [KEY_VAR]: key,
        },
      };
  }
}

/** The environment the tool runs with: the user's, with the plan's variables set and its nulls taken out. */
export function childEnv(base: NodeJS.ProcessEnv, p: Plan): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const [k, v] of Object.entries(p.env)) {
    if (v === null) delete env[k];
    else env[k] = v;
  }
  return env;
}

/** Text with the key replaced, for anything printed (`--dry-run`): the key is never shown. */
export const masked = (text: string, key: string) => (key ? text.split(key).join("<key>") : text);

const shellWord = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** `--dry-run`'s lines: the variables, then the command, as a POSIX shell would take them, the key masked. */
export function describe(p: Plan, key: string): string {
  const lines = Object.entries(p.env).map(([k, v]) => (v === null ? `unset ${k}` : `export ${k}=${shellWord(v)}`));
  lines.push([p.file, ...p.args].map(shellWord).join(" "));
  return `${masked(lines.join("\n"), key)}\n`;
}

/**
 * The program and arguments that start `file` on Windows. A `.cmd` or `.bat` (what npm installs) runs only through
 * cmd.exe, which reads the line twice for npm's shims: every argument is quoted and its special characters escaped
 * twice, as cross-spawn does, so a model id or a `-c` value reaches the tool as it was.
 */
export function windowsLaunch(file: string, args: string[], comspec: string): { file: string; args: string[]; verbatim: boolean } {
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args, verbatim: false };
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  const quote = (a: string) => `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;
  const line = [file.replace(meta, "^$1"), ...args.map((a) => quote(a).replace(meta, "^$1").replace(meta, "^$1"))].join(" ");
  return { file: comspec, args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}

/** Is this the local API's address as `ngtr launch` accepts it: http on this computer's loopback, no path. */
export function localOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const loop = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
    if (u.protocol !== "http:" || !loop || u.username || u.password || u.search || u.hash || !["", "/", "/v1", "/v1/"].includes(u.pathname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The models a tool can use: those that answer the path it sends to (an embedding model never; Codex not on MLX). */
export const usable = (tool: Tool, models: LaunchModel[]) => models.filter((m) => !m.endpoints || m.endpoints.includes(tool.needs));

/**
 * The model a tool gets: the one asked for, else the one it had last, else the first the API lists that it can use.
 * One asked for that it can't use is refused rather than started to fail on the first request.
 */
export function pickModel(tool: Tool, models: LaunchModel[], asked: string | null, last: string | null): LaunchModel | { error: "none" | "unknown" | "unfit" } {
  const fit = usable(tool, models);
  if (asked) return fit.find((m) => m.id === asked) ?? (models.some((m) => m.id === asked) ? { error: "unfit" } : { error: "unknown" });
  return fit.find((m) => m.id === last) ?? fit[0] ?? { error: "none" };
}

/** The API's `/v1/models` reply as models; anything else is an empty list. */
export function modelsFrom(body: unknown): LaunchModel[] {
  const data = body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : [];
  return data.flatMap((m) => {
    if (!m || typeof m !== "object") return [];
    const { id, context_length, endpoints } = m as { id?: unknown; context_length?: unknown; endpoints?: unknown };
    if (typeof id !== "string" || !id) return [];
    return [
      {
        id,
        ...(typeof context_length === "number" && context_length > 0 ? { context: context_length } : {}),
        ...(Array.isArray(endpoints) ? { endpoints: endpoints.filter((e): e is string => typeof e === "string") } : {}),
      },
    ];
  });
}
