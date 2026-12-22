/**
 * `ngtr launch <tool>` (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models): how each coding tool
 * we know is pointed at the desktop app's local API, as pure data so it can be tested as a table. cli/launch.ts is the
 * driver: it finds the API and its key, picks the model, finds the tool and starts it with this plan.
 *
 * Every plan is environment variables and command-line arguments of that one run: no tool's settings file is read,
 * written or merged, so there is nothing to undo and the user's own setup is never touched. A tool that takes its
 * model for one run only from a file it is given by name (`files`) gets one of ours, in a temporary folder the driver
 * deletes when the tool ends; it adds to the user's setup, never stands in for it. A tool that could only be pointed
 * here by changing its own settings, or by giving it another home folder (without the user's sign-in, history and
 * settings), is left out (docs/product/local-models.md#tools-left-out). The key goes only into the child's environment
 * (never a file, never an argument, which other users can see in the process list): files and arguments name its
 * variable; a plan that needs it inside a variable's value carries it there, and `masked` hides it in anything printed.
 *
 * Each tool's variables are the ones its own documentation gives (the first five checked 2026-12-18, the rest 2026-12-22):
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
 * - Copilot CLI: COPILOT_PROVIDERS_CONFIG, a providers.json used instead of the user's, `apiKeyCommand` so it holds no
 *   key, `--model <provider>/<id>`; COPILOT_OFFLINE (docs.github.com, copilot-cli-reference, authenticate-copilot-cli).
 * - Droid: `--settings <file>`, merged over the user's for this process, with a `customModels` entry; `${VAR}` in
 *   `apiKey` (docs.factory.ai, droid-cli reference and settings, model-independence/byok).
 * - Kimi Code: the KIMI_MODEL_* variables, a provider kept in memory (kimi.com/code/docs, environment variables).
 * - Pi: `-e <file>`, an extension for this run that registers the provider, `$VAR` for the key
 *   (pi-coding-agent's docs/extensions.md and custom-provider.md).
 * - oh-my-pi: the same, its key given as the variable's bare name (oh-my-pi's docs/extensions.md and models.md).
 * - Poolside: POOLSIDE_STANDALONE_BASE_URL, _MODEL, _CONTEXT_LENGTH and POOLSIDE_API_KEY (docs.poolside.ai/cli).
 * - OpenClaw: `agent exec --config-override <json>`, merged over the user's config for one task and never saved, with
 *   the key as an env SecretRef (docs.openclaw.ai/cli/agent, /gateway/secrets). Its chat and Gateway take no such flag.
 * - DeepSeek Harness: `--patch <file>`, a config layer over the profile's own (0.3; @deepseek-ai/dsh src/args.ts,
 *   docs/user/guide/providers.md). JSON is YAML, so the file is written as JSON.
 * - VS Code: started as it is, with nothing of ours in its environment (every terminal in it would inherit the key);
 *   the NeuralGTR extension lists the models in Chat (docs/product/vscode.md#local-models-in-vs-codes-chat).
 */

import path from "node:path";

import type { Tool, ToolId } from "@/lib/models/launch-tools";
import { answerRoom, type LocalApiModel } from "@/lib/models/local-api";

export type LaunchModel = LocalApiModel;

export interface LaunchInput {
  /** The local API's origin, `http://127.0.0.1:11800`. */
  origin: string;
  key: string;
  model: LaunchModel;
  /** Arguments for the tool, after `--`; for `env` the command and its arguments. */
  extra: string[];
  /** `opencode --version`, when it could be read: 2.x takes another config format. */
  opencodeVersion?: string | null;
  /** The folder this run's `files` go in, made and deleted by the driver. */
  dir: string;
}

export interface Plan {
  file: string;
  args: string[];
  /** Set for the run; null unsets a variable the user's environment has, so it can't send the tool elsewhere. */
  env: Record<string, string | null>;
  /** Files of ours the arguments or variables name, written for this run only. They never hold the key. */
  files?: { path: string; text: string }[];
}

/** The provider id the tools that name one are given; the key's variable for those that read it from one. */
const PROVIDER = "neuralgtr";
export const KEY_VAR = "NEURALGTR_API_KEY";

/** Claude Code's other ways to reach a model, each of which would win over the base URL. */
const CLAUDE_ELSEWHERE = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ANTHROPIC_API_KEY"];

/** A TOML basic string, as Codex parses a `-c` value. */
const toml = (s: string) => JSON.stringify(s);

const file = (dir: string, name: string, text: string) => ({ path: path.join(dir, name), text });
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/**
 * Prints the key for Copilot CLI, which runs it with the user's shell before each request. On Windows that is
 * PowerShell or cmd, and cmd expands the variable from either.
 */
const printKey = (windows: boolean) => (windows ? `cmd /d /c echo %${KEY_VAR}%` : `printenv ${KEY_VAR}`);

/** The extension that gives Pi, or oh-my-pi, the provider: the same call, but they name the key's variable differently. */
const piExtension = (provider: unknown) => `export default function (pi) {\n  pi.registerProvider(${JSON.stringify(PROVIDER)}, ${JSON.stringify(provider, null, 2).replace(/\n/g, "\n  ")});\n}\n`;

const opencodeMajor = (v: string | null | undefined) => Number(/(\d+)\.\d+/.exec(v ?? "")?.[1] ?? 1);

export function plan(tool: Tool, input: LaunchInput, windows = process.platform === "win32"): Plan {
  const { origin, key, model, extra, dir } = input;
  const v1 = `${origin}/v1`;
  const ctx = model.context && model.context > 0 ? model.context : null;
  const output = ctx ? answerRoom(ctx) : null;
  const modalities = model.vision ? ["text", "image"] : ["text"];
  /** The model as Pi, oh-my-pi and OpenClaw take one. */
  const entry = { id: model.id, name: model.id, reasoning: false, input: modalities, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ...(ctx ? { contextWindow: ctx, maxTokens: output } : {}) };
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
      const limits = ctx ? { name: model.id, limit: { context: ctx, output } } : { name: model.id };
      const ref = `${PROVIDER}/${model.id}`;
      if (opencodeMajor(input.opencodeVersion) >= 2) {
        const config = { $schema: "https://opencode.ai/config.json", model: ref, providers: { [PROVIDER]: { name: "NeuralGTR", package: "@opencode/ai/providers/openai-compatible", env: [KEY_VAR], settings: { baseURL: v1 }, models: { [model.id]: limits } } } };
        // Version 2's shared service doesn't read this run's config; --standalone runs its own.
        return { file: tool.command, args: extra.length ? extra : ["--standalone"], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config), [KEY_VAR]: key } };
      }
      const config = { $schema: "https://opencode.ai/config.json", model: ref, provider: { [PROVIDER]: { npm: "@ai-sdk/openai-compatible", name: "NeuralGTR", options: { baseURL: v1, apiKey: key }, models: { [model.id]: limits } } } };
      // An agent of the user's own may name its model; --model wins over it.
      return { file: tool.command, args: extra.length ? extra : ["--model", ref], env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
    }
    case "aider":
      return { file: tool.command, args: ["--model", `openai/${model.id}`, ...extra], env: { OPENAI_API_BASE: v1, OPENAI_API_KEY: key } };
    case "qwen":
      return { file: tool.command, args: extra, env: { OPENAI_BASE_URL: v1, OPENAI_API_KEY: key, OPENAI_MODEL: model.id } };
    case "copilot": {
      const f = file(
        dir,
        "copilot-providers.json",
        json({
          providers: [{ name: PROVIDER, type: "openai", baseUrl: v1, wireApi: "completions", apiKeyCommand: printKey(windows) }],
          models: [{ id: model.id, provider: PROVIDER, ...(ctx && output ? { maxContextWindowTokens: ctx, maxPromptTokens: ctx - output, maxOutputTokens: output } : {}) }],
        }),
      );
      // Offline: no GitHub sign-in needed and no telemetry; the model's requests still go to the provider above.
      return { file: tool.command, args: ["--model", `${PROVIDER}/${model.id}`, ...extra], env: { COPILOT_PROVIDERS_CONFIG: f.path, COPILOT_OFFLINE: "true", [KEY_VAR]: key }, files: [f] };
    }
    case "droid": {
      const id = `custom:${PROVIDER}`;
      const custom = { model: model.id, id, displayName: `${model.id} (NeuralGTR)`, baseUrl: v1, apiKey: `\${${KEY_VAR}}`, provider: "generic-chat-completion-api", ...(ctx && output ? { maxContextLimit: ctx - output, maxOutputTokens: output } : {}) };
      const f = file(dir, "droid-settings.json", json({ model: id, customModels: [custom] }));
      // `droid exec` takes the flag after its own name.
      const exec = extra[0] === "exec";
      return { file: tool.command, args: [...(exec ? ["exec"] : []), "--settings", f.path, ...(exec ? extra.slice(1) : extra)], env: { [KEY_VAR]: key }, files: [f] };
    }
    case "kimi":
      return {
        file: tool.command,
        args: extra,
        env: {
          KIMI_MODEL_NAME: model.id,
          KIMI_MODEL_API_KEY: key,
          KIMI_MODEL_PROVIDER_TYPE: "openai",
          KIMI_MODEL_BASE_URL: v1,
          // Its default says the model reads images.
          KIMI_MODEL_CAPABILITIES: model.vision ? "image_in,thinking" : "thinking",
          ...(ctx ? { KIMI_MODEL_MAX_CONTEXT_SIZE: String(ctx) } : {}),
        },
      };
    case "pi": {
      const f = file(dir, "neuralgtr-pi.ts", piExtension({ name: "NeuralGTR", baseUrl: v1, apiKey: `$${KEY_VAR}`, api: "openai-completions", models: [{ type: "chat", ...entry }] }));
      return { file: tool.command, args: ["-e", f.path, "--provider", PROVIDER, "--model", model.id, ...extra], env: { [KEY_VAR]: key }, files: [f] };
    }
    case "omp": {
      const f = file(dir, "neuralgtr-omp.ts", piExtension({ baseUrl: v1, apiKey: KEY_VAR, models: [{ api: "openai-completions", ...entry }] }));
      return { file: tool.command, args: ["-e", f.path, "--model", `${PROVIDER}/${model.id}`, ...extra], env: { [KEY_VAR]: key }, files: [f] };
    }
    case "poolside":
      return { file: tool.command, args: ["--model", model.id, ...extra], env: { POOLSIDE_STANDALONE_BASE_URL: v1, POOLSIDE_API_KEY: key, POOLSIDE_STANDALONE_MODEL: model.id, ...(ctx ? { POOLSIDE_STANDALONE_CONTEXT_LENGTH: String(ctx) } : {}) } };
    case "openclaw": {
      const provider = { baseUrl: v1, api: "openai-completions", apiKey: { source: "env", provider: "default", id: KEY_VAR }, models: [entry] };
      return { file: tool.command, args: ["agent", "exec", "--config-override", JSON.stringify({ models: { providers: { [PROVIDER]: provider } } }), "--model", `${PROVIDER}/${model.id}`, ...extra], env: { [KEY_VAR]: key } };
    }
    case "dsh": {
      const provider = { displayName: "NeuralGTR", apiKeyEnv: KEY_VAR, api: "openai-completions", baseURL: v1, models: [{ id: model.id, input: modalities, ...(ctx ? { contextWindow: ctx, maxTokens: output } : {}) }] };
      const f = file(dir, "dsh.patch.yml", json([{ id: "llm-pi-ai", config: { providers: { [PROVIDER]: provider } } }, { id: "agent-default-model", config: { provider: PROVIDER, model: model.id } }]));
      // Its flag goes between the profile and the profile's own arguments; the Web UI unless another is named.
      const named = extra.length > 0 && !extra[0].startsWith("-");
      return { file: tool.command, args: [named ? extra[0] : "web", "--patch", f.path, ...(named ? extra.slice(1) : extra)], env: { [KEY_VAR]: key }, files: [f] };
    }
    case "vscode":
      return { file: tool.command, args: extra.length ? extra : ["."], env: {} };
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

/**
 * Is this installed version one that wouldn't read what the plan sets, by its `--version`? It would then go on with
 * the user's own provider while ngtr says it runs on this computer, so it isn't started. The Python kimi-cli
 * ("kimi, version 1.x") has the same command as Kimi Code; DeepSeek Harness before 0.3 lets its saved settings win
 * over `--patch`.
 */
export function tooOld(id: ToolId, version: string | null): boolean {
  if (!version) return false;
  if (id === "kimi") return /\bkimi, version\b/i.test(version);
  if (id !== "dsh") return false;
  const v = /(\d+)\.(\d+)\.\d+/.exec(version);
  return !!v && Number(v[1]) === 0 && Number(v[2]) < 3;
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

/** `--dry-run`'s lines: this run's files, the variables, then the command, as a POSIX shell would take them, the key masked. */
export function describe(p: Plan, key: string): string {
  const files = (p.files ?? []).flatMap((f) => [`mkdir -p ${shellWord(path.dirname(f.path))}`, `cat > ${shellWord(f.path)} <<'NGTR_EOF'`, f.text.trimEnd(), "NGTR_EOF"]);
  const lines = files.concat(Object.entries(p.env).map(([k, v]) => (v === null ? `unset ${k}` : `export ${k}=${shellWord(v)}`)));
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
