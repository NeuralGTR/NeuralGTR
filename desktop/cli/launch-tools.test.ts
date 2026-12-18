/**
 * `ngtr launch`'s plans (cli/launch-tools.ts): what each tool is started with, as one table, and the rules every plan
 * keeps: the key only in the child's environment, never in an argument or printed, and only loopback addresses.
 */

import { describe, expect, it } from "vitest";

import { TOOLS, childEnv, describe as describePlan, localOrigin, masked, modelsFrom, pickModel, plan, toolOf, usable, windowsLaunch, type LaunchModel, type Tool } from "./launch-tools";

const KEY = "ngtr-local-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ORIGIN = "http://127.0.0.1:11800";
const tool = (id: string) => toolOf(id) as Tool;
const at = (id: string, model: LaunchModel = { id: "qwen3.5-4b", context: 32768 }, extra: string[] = [], opencodeVersion: string | null = null) =>
  plan(tool(id), { origin: ORIGIN, key: KEY, model, extra, opencodeVersion });

describe("each tool's plan", () => {
  it.each([
    ["claude", [], { ANTHROPIC_BASE_URL: ORIGIN, ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_MODEL: "qwen3.5-4b", ANTHROPIC_DEFAULT_HAIKU_MODEL: "qwen3.5-4b", CLAUDE_CODE_SUBAGENT_MODEL: "qwen3.5-4b", CLAUDE_CODE_MAX_CONTEXT_TOKENS: "32768", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8192", ANTHROPIC_API_KEY: null, CLAUDE_CODE_USE_BEDROCK: null }],
    ["aider", ["--model", "openai/qwen3.5-4b"], { OPENAI_API_BASE: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY }],
    ["qwen", [], { OPENAI_BASE_URL: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY, OPENAI_MODEL: "qwen3.5-4b" }],
    ["codex", ["-c", 'model_provider="neuralgtr"', "-c", 'model_providers.neuralgtr.name="NeuralGTR"', "-c", `model_providers.neuralgtr.base_url="${ORIGIN}/v1"`, "-c", 'model_providers.neuralgtr.env_key="NEURALGTR_API_KEY"', "-c", 'model_providers.neuralgtr.wire_api="responses"', "-c", 'model="qwen3.5-4b"', "-c", "model_context_window=32768"], { NEURALGTR_API_KEY: KEY }],
  ])("%s", (id, args, env) => {
    const p = at(id);
    expect(p.file).toBe(id);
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

  it("env runs the given command with both formats' variables", () => {
    const p = at("env", { id: "m" }, ["llm", "-m", "x"]);
    expect([p.file, ...p.args]).toEqual(["llm", "-m", "x"]);
    expect(p.env).toMatchObject({ OPENAI_BASE_URL: `${ORIGIN}/v1`, OPENAI_API_KEY: KEY, ANTHROPIC_BASE_URL: ORIGIN, ANTHROPIC_API_KEY: KEY, OPENAI_MODEL: "m" });
  });

  it("leaves the context out when the API doesn't say it", () => {
    expect(at("claude", { id: "m" }).env).not.toHaveProperty("CLAUDE_CODE_MAX_CONTEXT_TOKENS");
    expect(at("codex", { id: "m" }).args.join(" ")).not.toContain("model_context_window");
  });

  it.each(TOOLS.map((t) => [t.id]))("%s never puts the key in an argument, and passes the user's arguments on", (id) => {
    const p = at(id, undefined, id === "env" ? ["run", "--flag"] : ["--flag"]);
    expect(p.args.join(" ")).not.toContain(KEY);
    expect(p.args).toContain("--flag");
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
    expect(text).toMatch(/<key>/);
  });

  it("quotes for a POSIX shell", () => {
    expect(describePlan({ file: "codex", args: ["-c", 'model="a b"'], env: { A: "x y", B: null } }, KEY)).toBe(`export A='x y'\nunset B\ncodex -c 'model="a b"'\n`);
    expect(masked(`a ${KEY} b ${KEY}`, KEY)).toBe("a <key> b <key>");
  });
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
