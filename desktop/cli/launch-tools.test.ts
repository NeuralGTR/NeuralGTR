/**
 * `ngtr launch`'s plans (cli/launch-tools.ts): what each tool is started with, as one table, and the rules every plan
 * keeps: the key only in the child's environment, never in an argument or printed, and only loopback addresses.
 */

import path from "node:path";

import { describe, expect, it } from "vitest";

import { TOOLS, toolOf, type Tool } from "@/lib/models/launch-tools";
import { localOrigin, modelsFrom } from "@/lib/models/local-api";
import type { LocalJob } from "@/lib/models/local-jobs";

import { modelList } from "../src/local-api-rules";
import { childEnv, describe as describePlan, masked, pickModel, plan, tooOld, usable, windowsLaunch, type LaunchModel } from "./launch-tools";

const KEY = "ngtr-local-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ORIGIN = "http://127.0.0.1:11800";
const tool = (id: string) => toolOf(id) as Tool;
const at = (id: string, model: LaunchModel = { id: "qwen3.5-4b", context: 32768 }, extra: string[] = [], opencodeVersion: string | null = null) =>
  plan(tool(id), { origin: ORIGIN, key: KEY, model, extra, opencodeVersion, dir: DIR }, false);
/** Where a run's own file is, and what it says. */
const DIR = path.join("/tmp", "run");
const inDir = (name: string) => path.join(DIR, name);

describe("each tool's plan", () => {
  it.each([
    ["claude", [], { ANTHROPIC_BASE_URL: ORIGIN, ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_MODEL: "qwen3.5-4b", ANTHROPIC_DEFAULT_HAIKU_MODEL: "qwen3.5-4b", CLAUDE_CODE_SUBAGENT_MODEL: "qwen3.5-4b", CLAUDE_CODE_MAX_CONTEXT_TOKENS: "32768", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8192", ANTHROPIC_API_KEY: null, CLAUDE_CODE_USE_BEDROCK: null }],
    ["aider", ["--model", "openai/qwen3.5-4b"], { OPENAI_API_BASE: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY }],
    ["qwen", [], { OPENAI_BASE_URL: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY, OPENAI_MODEL: "qwen3.5-4b" }],
    ["codex", ["-c", 'model_provider="neuralgtr"', "-c", 'model_providers.neuralgtr.name="NeuralGTR"', "-c", `model_providers.neuralgtr.base_url="${ORIGIN}/v1"`, "-c", 'model_providers.neuralgtr.env_key="NEURALGTR_API_KEY"', "-c", 'model_providers.neuralgtr.wire_api="responses"', "-c", 'model="qwen3.5-4b"', "-c", "model_context_window=32768"], { NEURALGTR_API_KEY: KEY }],
    ["copilot", ["--model", "neuralgtr/qwen3.5-4b"], { COPILOT_PROVIDERS_CONFIG: inDir("copilot-providers.json"), COPILOT_OFFLINE: "true", NEURALGTR_API_KEY: KEY }],
    ["droid", ["--settings", inDir("droid-settings.json")], { NEURALGTR_API_KEY: KEY }],
    ["kimi", [], { KIMI_MODEL_NAME: "qwen3.5-4b", KIMI_MODEL_API_KEY: KEY, KIMI_MODEL_PROVIDER_TYPE: "openai", KIMI_MODEL_BASE_URL: `${ORIGIN}/v1`, KIMI_MODEL_CAPABILITIES: "thinking", KIMI_MODEL_MAX_CONTEXT_SIZE: "32768" }],
    ["pi", ["-e", inDir("neuralgtr-pi.ts"), "--provider", "neuralgtr", "--model", "qwen3.5-4b"], { NEURALGTR_API_KEY: KEY }],
    ["omp", ["-e", inDir("neuralgtr-omp.ts"), "--model", "neuralgtr/qwen3.5-4b"], { NEURALGTR_API_KEY: KEY }],
    ["dsh", ["web", "--patch", inDir("dsh.patch.yml")], { NEURALGTR_API_KEY: KEY }],
  ])("%s", (id, args, env) => {
    const p = at(id);
    expect(p.file).toBe(tool(id).command);
    expect(p.args).toEqual(args);
    expect(p.env).toMatchObject(env);
  });

  it("opencode 1.x gets its provider inline with --model; 2.x the new format with --standalone and the key by name", () => {
    const one = at("opencode", undefined, [], "1.19.4");
    expect(one.args).toEqual(["--model", "neuralgtr/qwen3.5-4b"]);
    expect(JSON.parse(one.env.OPENCODE_CONFIG_CONTENT!)).toMatchObject({
      model: "neuralgtr/qwen3.5-4b",
      provider: { neuralgtr: { npm: "@ai-sdk/openai-compatible", options: { baseURL: `${ORIGIN}/v1`, apiKey: KEY }, models: { "qwen3.5-4b": { limit: { context: 32768, output: 8192 } } } } },
    });
    const two = at("opencode", undefined, [], "opencode 2.0.1");
    expect(two.args).toEqual(["--standalone"]);
    const config = JSON.parse(two.env.OPENCODE_CONFIG_CONTENT!);
    expect(config).toMatchObject({ model: "neuralgtr/qwen3.5-4b", providers: { neuralgtr: { env: ["NEURALGTR_API_KEY"], settings: { baseURL: `${ORIGIN}/v1` } } } });
    expect(two.env.OPENCODE_CONFIG_CONTENT).not.toContain(KEY);
    expect(two.env.NEURALGTR_API_KEY).toBe(KEY);
    // The user's own arguments replace the ones that pick the model and the service.
    expect(at("opencode", undefined, ["run", "hi"], "1.2.0").args).toEqual(["run", "hi"]);
  });

  it("Poolside and VS Code start under their own command names", () => {
    const pool = at("poolside");
    expect([pool.file, ...pool.args]).toEqual(["pool", "--model", "qwen3.5-4b"]);
    expect(pool.env).toEqual({ POOLSIDE_STANDALONE_BASE_URL: `${ORIGIN}/v1`, POOLSIDE_API_KEY: KEY, POOLSIDE_STANDALONE_MODEL: "qwen3.5-4b", POOLSIDE_STANDALONE_CONTEXT_LENGTH: "32768" });
    // Every terminal in VS Code inherits its environment: nothing of ours goes there.
    expect(at("vscode")).toEqual({ file: "code", args: ["."], env: {} });
    expect(at("vscode", undefined, ["src"]).args).toEqual(["src"]);
  });

  it("OpenClaw gets its provider merged in for one task, the key by its variable", () => {
    const p = at("openclaw", undefined, ["fix the tests"]);
    expect(p.args.slice(0, 3)).toEqual(["agent", "exec", "--config-override"]);
    expect(JSON.parse(p.args[3])).toMatchObject({
      models: { providers: { neuralgtr: { baseUrl: `${ORIGIN}/v1`, api: "openai-completions", apiKey: { source: "env", provider: "default", id: "NEURALGTR_API_KEY" }, models: [{ id: "qwen3.5-4b", contextWindow: 32768, maxTokens: 8192 }] } } },
    });
    expect(p.args.slice(4)).toEqual(["--model", "neuralgtr/qwen3.5-4b", "fix the tests"]);
  });

  it("the files for one run say the provider and the model", () => {
    const text = (id: string, model?: LaunchModel) => at(id, model).files![0].text;
    expect(JSON.parse(text("copilot"))).toEqual({
      providers: [{ name: "neuralgtr", type: "openai", baseUrl: `${ORIGIN}/v1`, wireApi: "completions", apiKeyCommand: "printenv NEURALGTR_API_KEY" }],
      models: [{ id: "qwen3.5-4b", provider: "neuralgtr", maxContextWindowTokens: 32768, maxPromptTokens: 24576, maxOutputTokens: 8192 }],
    });
    expect(JSON.parse(text("droid"))).toMatchObject({
      model: "custom:neuralgtr",
      customModels: [{ id: "custom:neuralgtr", model: "qwen3.5-4b", baseUrl: `${ORIGIN}/v1`, apiKey: "${NEURALGTR_API_KEY}", provider: "generic-chat-completion-api", maxContextLimit: 24576, maxOutputTokens: 8192 }],
    });
    expect(JSON.parse(text("dsh"))).toEqual([
      { id: "llm-pi-ai", config: { providers: { neuralgtr: { displayName: "NeuralGTR", apiKeyEnv: "NEURALGTR_API_KEY", api: "openai-completions", baseURL: `${ORIGIN}/v1`, models: [{ id: "qwen3.5-4b", input: ["text"], contextWindow: 32768, maxTokens: 8192 }] } } } },
      { id: "agent-default-model", config: { provider: "neuralgtr", model: "qwen3.5-4b" } },
    ]);
    // On Windows the key is printed by cmd, whichever shell runs the command.
    const win = plan(tool("copilot"), { origin: ORIGIN, key: KEY, model: { id: "m" }, extra: [], dir: DIR }, true);
    expect(JSON.parse(win.files![0].text).providers[0].apiKeyCommand).toBe("cmd /d /c echo %NEURALGTR_API_KEY%");
  });

  it.each([
    ["pi", { name: "NeuralGTR", baseUrl: `${ORIGIN}/v1`, apiKey: "$NEURALGTR_API_KEY", api: "openai-completions" }, { type: "chat", id: "m", input: ["text", "image"], contextWindow: 8192, maxTokens: 2048 }],
    ["omp", { baseUrl: `${ORIGIN}/v1`, apiKey: "NEURALGTR_API_KEY" }, { api: "openai-completions", id: "m", input: ["text", "image"], contextWindow: 8192, maxTokens: 2048 }],
  ])("%s's extension registers the provider when it is loaded", async (id, provider, model) => {
    const { text } = at(id, { id: "m", context: 8192, vision: true }).files![0];
    const calls: [string, Record<string, unknown>][] = [];
    const loaded = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(text)}`)) as { default: (pi: unknown) => void };
    loaded.default({ registerProvider: (name: string, config: Record<string, unknown>) => calls.push([name, config]) });
    expect(calls).toEqual([["neuralgtr", expect.objectContaining({ ...provider, models: [expect.objectContaining(model)] })]]);
  });

  it("puts our flag where Droid's and DeepSeek Harness's subcommands take it", () => {
    expect(at("droid", undefined, ["exec", "hi"]).args).toEqual(["exec", "--settings", inDir("droid-settings.json"), "hi"]);
    expect(at("dsh", undefined, ["headless", "run the tests"]).args).toEqual(["headless", "--patch", inDir("dsh.patch.yml"), "run the tests"]);
    expect(at("dsh", undefined, ["--port", "8080"]).args).toEqual(["web", "--patch", inDir("dsh.patch.yml"), "--port", "8080"]);
  });

  it("env runs the given command with both formats' variables", () => {
    const p = at("env", { id: "m" }, ["llm", "-m", "x"]);
    expect([p.file, ...p.args]).toEqual(["llm", "-m", "x"]);
    expect(p.env).toMatchObject({ OPENAI_BASE_URL: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY, ANTHROPIC_BASE_URL: ORIGIN, ANTHROPIC_API_KEY: KEY, OPENAI_MODEL: "m" });
  });

  it("leaves the context out when the API doesn't say it", () => {
    expect(at("claude", { id: "m" }).env).not.toHaveProperty("CLAUDE_CODE_MAX_CONTEXT_TOKENS");
    expect(at("codex", { id: "m" }).args.join(" ")).not.toContain("model_context_window");
    for (const t of TOOLS) expect(JSON.stringify(at(t.id, { id: "m" }, ["x"])), t.id).not.toMatch(/NaN|undefined|: null|contextWindow|maxOutputTokens/);
  });

  it.each(TOOLS.map((t) => [t.id]))("%s never puts the key in an argument or a file, and passes the user's arguments on", (id) => {
    const p = at(id, undefined, id === "env" ? ["run", "--flag"] : ["--flag"]);
    expect(p.args.join(" ")).not.toContain(KEY);
    expect(p.args).toContain("--flag");
    for (const f of p.files ?? []) {
      expect(f.text).not.toContain(KEY);
      expect(path.dirname(f.path)).toBe(DIR);
    }
  });
});

describe("the child's environment", () => {
  it("sets the plan's variables over the user's and takes out the ones that would send it elsewhere", () => {
    const env = childEnv({ PATH: "/bin", ANTHROPIC_API_KEY: "sk-ant-mine", ANTHROPIC_BASE_URL: "https://elsewhere", CLAUDE_CODE_USE_VERTEX: "1" }, at("claude"));
    expect(env).toMatchObject({ PATH: "/bin", ANTHROPIC_BASE_URL: ORIGIN, ANTHROPIC_AUTH_TOKEN: KEY });
    expect(env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(env).not.toHaveProperty("CLAUDE_CODE_USE_VERTEX");
  });
});

describe("what --dry-run prints", () => {
  it.each(TOOLS.map((t) => [t.id]))("%s: the variables and the command, never the key", (id) => {
    const text = describePlan(at(id, undefined, id === "env" ? ["llm"] : [], "1.0.0"), KEY);
    expect(text).not.toContain(KEY);
    // VS Code gets no key at all.
    if (id !== "vscode") expect(text).toMatch(/<key>/);
  });

  it("writes a run's file before the command that names it", () => {
    const text = describePlan(at("dsh"), KEY).split("\n");
    expect(text.slice(0, 2)).toEqual([`mkdir -p ${DIR}`, `cat > ${inDir("dsh.patch.yml")} <<'NGTR_EOF'`]);
    expect(text.indexOf("NGTR_EOF")).toBeGreaterThan(2);
    expect(text.at(-2)).toBe(`dsh web --patch ${inDir("dsh.patch.yml")}`);
  });

  it("quotes for a POSIX shell", () => {
    expect(describePlan({ file: "codex", args: ["-c", 'model="a b"'], env: { A: "x y", B: null } }, KEY)).toBe(`export A='x y'\nunset B\ncodex -c 'model="a b"'\n`);
    expect(masked(`a ${KEY} b ${KEY}`, KEY)).toBe("a <key> b <key>");
  });
});

describe("a version that would ignore the plan", () => {
  it.each([
    ["kimi", "kimi, version 1.12.0", true],
    ["kimi", "0.31.1", false],
    ["dsh", "0.2.3-alpha.4", true],
    ["dsh", "0.3.0-rc.4", false],
    ["dsh", "1.0.0", false],
    ["dsh", null, false],
    ["opencode", "0.1.0", false],
  ] as const)("%s %s → %s", (id, version, want) => expect(tooOld(id, version)).toBe(want));
});

describe("the local API's address", () => {
  it.each([
    ["http://127.0.0.1:11800", ORIGIN],
    ["http://127.0.0.1:11800/v1", ORIGIN],
    ["http://localhost:9000/", "http://localhost:9000"],
    ["http://[::1]:11800", "http://[::1]:11800"],
    ["https://127.0.0.1:11800", null],
    ["http://192.168.1.4:11800", null],
    ["http://example.com:11800", null],
    ["http://user:pw@127.0.0.1:11800", null],
    ["http://127.0.0.1:11800/other", null],
    ["not a url", null],
  ])("%s → %s", (raw, want) => expect(localOrigin(raw)).toBe(want));
});

describe("choosing the model", () => {
  const list = modelsFrom({
    data: [
      { id: "embed", context_length: 512, endpoints: ["/v1/embeddings"] },
      { id: "mlx-chat", context_length: 8192, endpoints: ["/v1/chat/completions", "/v1/completions", "/v1/messages", "/v1/messages/count_tokens"] },
      { id: "gguf-chat", endpoints: ["/v1/chat/completions", "/v1/completions", "/v1/responses", "/v1/messages", "/v1/messages/count_tokens"] },
      { nope: 1 },
      { id: 4 },
    ],
  });

  it("reads the API's list, skipping what isn't a model", () => {
    expect(list.map((m) => m.id)).toEqual(["embed", "mlx-chat", "gguf-chat"]);
    expect(list[1].context).toBe(8192);
    expect(modelsFrom({ data: [{ id: "v", architecture: { input_modalities: ["text", "image"] } }, { id: "t", architecture: { input_modalities: ["text"] } }] })).toEqual([{ id: "v", vision: true }, { id: "t" }]);
    expect(modelsFrom({ error: "x" })).toEqual([]);
  });

  it.each([
    ["claude", null, null, "mlx-chat"],
    ["codex", null, null, "gguf-chat"],
    ["codex", "mlx-chat", null, { error: "unfit" }],
    ["aider", "embed", null, { error: "unfit" }],
    ["aider", "missing", null, { error: "unknown" }],
    ["qwen", null, "gguf-chat", "gguf-chat"],
    ["qwen", null, "gone", "mlx-chat"],
  ])("%s, asked %s, last %s → %j", (id, asked, last, want) => {
    const got = pickModel(tool(id), list, asked, last);
    expect("error" in got ? got : got.id).toEqual(want);
  });

  it("offers only models that chat from the app's own list, whatever else is downloaded", () => {
    const m = (id: string, jobs: LocalJob[], engine: "llama" | "mlx" = "llama") => ({ id, name: id, context: 32768, engine, jobs });
    const all = modelsFrom(modelList([m("vectors", ["embed"]), m("voice", ["speak"]), m("ears", ["listen"]), m("judge", ["decide"]), m("talks", ["chat", "listen"]), m("plain", ["chat"], "mlx")], false));
    expect(all).toHaveLength(6);
    for (const t of TOOLS) expect(usable(t, all).map((x) => x.id), t.id).toEqual(t.needs === "/v1/responses" ? ["talks"] : ["talks", "plain"]);
  });

  it("offers every model when an older app's list doesn't say what each answers, and none when there are none", () => {
    expect(usable(tool("codex"), [{ id: "a" }, { id: "b" }]).map((m) => m.id)).toEqual(["a", "b"]);
    expect(pickModel(tool("claude"), [{ id: "e", endpoints: ["/v1/embeddings"] }], null, null)).toEqual({ error: "none" });
  });
});

describe("starting a .cmd on Windows", () => {
  it("runs an .exe as it is", () => {
    expect(windowsLaunch("C:\\x\\aider.exe", ["--model", "openai/m"], "cmd.exe")).toEqual({ file: "C:\\x\\aider.exe", args: ["--model", "openai/m"], verbatim: false });
  });

  it("quotes every argument and escapes cmd.exe's characters twice for npm's shims", () => {
    const r = windowsLaunch("C:\\npm\\codex.cmd", ["-c", 'model="a&b"'], "C:\\Windows\\cmd.exe");
    expect(r.file).toBe("C:\\Windows\\cmd.exe");
    expect(r.verbatim).toBe(true);
    expect(r.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    // The quote inside is escaped for the program (\"), and & and " can't end the command in either of cmd's passes.
    expect(r.args[3]).toBe('"C:\\npm\\codex.cmd ^^^"-c^^^" ^^^"model=\\^^^"a^^^&b\\^^^"^^^""');
  });
});
