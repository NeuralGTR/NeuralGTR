/**
 * `ngtr launch <tool>` (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models): starts another coding
 * tool on this computer's local models, through the desktop app's local API. What each tool is started with is
 * launch-tools.ts's plan; this is the driver: it finds the API and its key, picks the model, finds the tool and runs it.
 *
 * The key: NGTR_LOCAL_API_KEY, else the one ngtr kept, else asked once (unseen, only at a terminal) and kept in
 * `<ngtr's folder>/launch.json`, readable by this user only (0600). The app keeps its own copy encrypted with the
 * keychain, which ngtr can't open, so the user pastes it from Settings once. It is checked against the API before it
 * is kept, never printed, and given to the tool only in its environment.
 *
 * Without a tool it shows them all to pick from (launch-picker.ts), before anything is asked, so what is missing (the
 * API off, a tool not installed) is seen first.
 *
 * A plan's own files (launch-tools.ts) go in a new folder under the system's temporary one, private to this user, and
 * are deleted when the tool ends.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

import { TOOLS, toolOf, type Tool } from "@/lib/models/launch-tools";
import { localOrigin, modelsFrom } from "@/lib/models/local-api";
import type { ResolvedConnection } from "@/lib/models/providers";

import { onPath } from "../src/code/editors.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";
import { DEFAULT_PORT, keyOk } from "../src/local-api-rules.js";
import { canPick, ordered, painted, pickTool, toolLines, type Entry } from "./launch-picker.js";
import { childEnv, describe, pickModel, plan, tooOld, usable, windowsLaunch, type LaunchModel, type Plan } from "./launch-tools.js";
import { defaultDataDir, keyFile } from "./local-models.js";

const say = translator("ngtr.launch", ngtrLocale);

export interface LaunchOptions {
  /** The tool's id, or "" to pick one, or with `--list` / `--forget`. */
  tool: string;
  model: string | null;
  /** After `--`: the tool's own arguments, or for `env` the command. */
  extra: string[];
  dryRun: boolean;
  list: boolean;
  forget: boolean;
}

interface Saved {
  origin?: string;
  key?: string;
  /** The model each tool had last. */
  last?: Record<string, string>;
}

const savedPath = (dir: string) => path.join(dir, "launch.json");

function readSaved(dir: string): Saved {
  try {
    const s = JSON.parse(readFileSync(savedPath(dir), "utf8")) as Saved;
    return {
      origin: typeof s.origin === "string" ? s.origin : undefined,
      key: keyOk(s.key) ? s.key : undefined,
      last: s.last && typeof s.last === "object" ? Object.fromEntries(Object.entries(s.last).filter(([, v]) => typeof v === "string")) : {},
    };
  } catch {
    return {};
  }
}

/**
 * This computer's local models as one of ngtr's own connections, so its chats and Code use them too
 * (docs/product/code.md#local-models-in-ngtr): the local API of the desktop app or of `ngtr models serve`, where
 * `ngtr launch` finds it (NGTR_LOCAL_API_URL, loopback only; the address ngtr kept; else 127.0.0.1:11800), with a key
 * ngtr already has: NGTR_LOCAL_API_KEY, the one `ngtr launch` kept, or `ngtr models serve`'s own (`<data>/api-key`, only
 * while it is private to this user). Null without a key: ngtr never asks for one here. While nothing answers there,
 * its models are just not listed (standalone.ts lists each connection on its own).
 */
export function localApiConnection(dir: string, env: NodeJS.ProcessEnv): ResolvedConnection | null {
  const saved = readSaved(dir);
  const origin = localOrigin(env.NGTR_LOCAL_API_URL ?? saved.origin ?? `http://127.0.0.1:${DEFAULT_PORT}`);
  if (!origin) return null;
  const serverKey = () => {
    try {
      const file = keyFile(defaultDataDir(env));
      if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) return "";
      return readFileSync(file, "utf8").trim();
    } catch {
      return "";
    }
  };
  const key = [env.NGTR_LOCAL_API_KEY?.trim(), saved.key, serverKey()].find((k) => keyOk(k));
  if (!key) return null;
  return { id: "ngtrlocal", kind: "custom", label: say("thisComputer"), baseUrl: `${origin}/v1`, models: [], key, headers: {}, where: "device" };
}

const writeSaved = (dir: string, s: Saved) => writeFileSync(savedPath(dir), `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });

class Stop extends Error {}
const stop = (text: string): never => {
  throw new Stop(text);
};

type Listed = { ok: true; models: LaunchModel[] } | { ok: false; why: "down" | "key" | "other"; detail?: string };

/** The API's model list with this key, or why there is none. */
async function listModels(origin: string, key: string): Promise<Listed> {
  try {
    const r = await fetch(`${origin}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000) });
    if (r.status === 401 || r.status === 403) return { ok: false, why: "key" };
    if (!r.ok) return { ok: false, why: "other", detail: `HTTP ${r.status}` };
    return { ok: true, models: modelsFrom(await r.json()) };
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    return code === "ECONNREFUSED" ? { ok: false, why: "down" } : { ok: false, why: "other", detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Where the tool is: on PATH, or where its own installer puts it. */
function findTool(t: Tool): string | null {
  const found = onPath(t.command);
  if (found) return found;
  const win = process.platform === "win32";
  for (const rel of t.alsoAt) {
    const p = rel.startsWith("/") ? rel : path.join(os.homedir(), ...rel.split("/")) + (win ? ".exe" : "");
    if (existsSync(p)) return p;
  }
  return null;
}

/** The variables Claude Code's own settings set; those win over the ones it is started with (code.claude.com/docs/en/env-vars). */
function claudeSettingsOverride(): string[] {
  try {
    const s = JSON.parse(readFileSync(path.join(os.homedir(), ".claude", "settings.json"), "utf8")) as { env?: Record<string, unknown> };
    return Object.keys(s.env ?? {}).filter((k) => /^ANTHROPIC_(BASE_URL|AUTH_TOKEN|API_KEY|MODEL)$/.test(k));
  } catch {
    return [];
  }
}

/** One line typed at the terminal. */
async function ask(prompt: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

async function choose(models: LaunchModel[]): Promise<LaunchModel> {
  process.stderr.write(say("pickModel"));
  models.forEach((m, i) => process.stderr.write(`  ${i + 1}. ${m.id}\n`));
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    for (;;) {
      const n = Number((await rl.question(say("pickNumber", { count: models.length }))).trim() || "1");
      if (Number.isInteger(n) && n >= 1 && n <= models.length) return models[n - 1];
    }
  } finally {
    rl.close();
  }
}

/** `ngtr launch`; resolves to the exit code (the tool's own when it ran). */
export async function launchCommand(o: LaunchOptions, dir: string, readSecret: (prompt: string) => Promise<string>): Promise<number> {
  try {
    return await run(o, dir, readSecret);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    process.stderr.write(`ngtr: ${e.message}\n`);
    return 1;
  }
}

async function run(o: LaunchOptions, dir: string, readSecret: (prompt: string) => Promise<string>): Promise<number> {
  if (o.forget) {
    rmSync(savedPath(dir), { force: true });
    process.stdout.write(say("forgot"));
    return 0;
  }
  const ids = TOOLS.map((t) => t.id).join(", ");
  if (!o.list && !o.tool && !canPick()) stop(say("needsTool", { ids }));
  const named = o.tool && !o.list ? (toolOf(o.tool) ?? stop(say("unknownTool", { tool: o.tool, ids }))) : null;
  if (named?.id === "env" && !o.extra.length) stop(say("envNeedsCommand"));
  if (named?.oneTask && !o.extra.length) stop(say("needsTask", { tool: named.name, id: named.id }));

  const saved = readSaved(dir);
  const fromEnv = process.env.NGTR_LOCAL_API_URL;
  const origin = localOrigin(fromEnv ?? saved.origin ?? `http://127.0.0.1:${DEFAULT_PORT}`) ?? stop(say("notLoopback", { url: fromEnv ?? "" }));
  const envKey = process.env.NGTR_LOCAL_API_KEY?.trim();
  if (envKey && !keyOk(envKey)) stop(say("envKeyMalformed"));
  let key = envKey || saved.key || "";
  const interactive = !!process.stdin.isTTY;

  // The model list, asking for the key (once) when there is none or the API refuses the one ngtr has.
  // Without a key the API still says whether it is on (it refuses the request) or not (nothing answers).
  let listed: Listed = await listModels(origin, key);
  if (o.list) return listTools(listed, saved);
  let tool = named;
  let extra = o.extra;
  if (!tool) {
    const picked = await pickTool(toolEntries(listed, saved), statusLine(listed));
    if (!picked) return 0;
    tool = picked.tool;
    if (!picked.installed && !o.dryRun) stop(say("toolNotFound", { tool: tool.name, command: tool.command, install: tool.install }));
    if (tool.oneTask && !extra.length) extra = [(await ask(say("askTask", { tool: tool.name }))) || stop(say("needsTask", { tool: tool.name, id: tool.id }))];
  }
  if (!listed.ok && listed.why === "key" && !envKey && interactive) {
    process.stderr.write(key ? say("keyRefused") : say("keyFirstTime"));
    const typed = await readSecret(say("keyPrompt"));
    if (!keyOk(typed)) stop(say("keyMalformed"));
    key = typed;
    listed = await listModels(origin, key);
  }
  if (!listed.ok) {
    if (listed.why === "down") stop(say("apiDown", { origin }));
    if (listed.why === "key") stop(envKey ? say("envKeyRefused") : key ? say("keyRefusedNoTerminal") : say("keyNeeded"));
    stop(say("apiFailed", { origin, detail: listed.detail ?? "" }));
  }
  const t = tool;
  if (!envKey) writeSaved(dir, { ...saved, origin, key });

  const models = (listed as { models: LaunchModel[] }).models;
  const last = saved.last?.[t.id] ?? null;
  let model = pickModel(t, models, o.model, last);
  if ("error" in model) {
    if (model.error === "unknown") stop(say("unknownModel", { model: o.model ?? "", ids: usable(t, models).map((m) => m.id).join(", ") || "-" }));
    if (model.error === "unfit") stop(say("unfitModel", { model: o.model ?? "", tool: t.name, path: t.needs }));
    stop(models.length ? say("noFitModel", { tool: t.name, path: t.needs }) : say("noModels"));
  }
  const fit = usable(t, models);
  if (!o.model && !last && fit.length > 1 && interactive && !o.dryRun && !t.picksModel) model = await choose(fit);
  const chosen = model as LaunchModel;

  const at = t.id === "env" ? (onPath(extra[0]) ?? (existsSync(extra[0]) ? extra[0] : null)) : findTool(t);
  if (!at && !o.dryRun) stop(t.id === "env" ? say("commandNotFound", { command: extra[0] }) : say("toolNotFound", { tool: t.name, command: t.command, install: t.install }));
  const version = at && ["opencode", "kimi", "dsh"].includes(t.id) ? toolSays(at, ["--version"]) : null;
  if (tooOld(t.id, version)) stop(say("toolTooOld", { tool: t.name, version: version ?? "", install: t.install }));
  const input = { origin, key, model: chosen, extra, opencodeVersion: version };

  if (o.dryRun) {
    process.stdout.write(describe(plan(t, { ...input, dir: path.join(os.tmpdir(), "ngtr-launch") }), key));
    return 0;
  }
  writeSaved(dir, { ...readSaved(dir), ...(envKey ? {} : { origin, key }), last: { ...saved.last, ...(t.picksModel ? {} : { [t.id]: chosen.id }) } });
  if (t.id === "claude") for (const k of claudeSettingsOverride()) process.stderr.write(say("claudeSettingsWin", { variable: k }));
  if (t.id === "vscode") process.stderr.write(toolSays(at as string, ["--list-extensions"])?.split(/\s+/).includes("neuralgtr.neuralgtr-vscode") ? say("vscodeModels") : say("vscodeNeedsExtension"));
  else process.stderr.write(say("starting", { tool: t.id === "env" ? extra[0] : t.name, model: chosen.id, origin }));

  // Private to this user (mkdtemp makes it 0700).
  const runDir = mkdtempSync(path.join(os.tmpdir(), "ngtr-launch-"));
  try {
    const p = plan(t, { ...input, dir: runDir });
    for (const f of p.files ?? []) writeFileSync(f.path, f.text, { mode: 0o600 });
    return await start(t, at as string, p);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

/** What the tool prints for a flag that only prints, or null. */
function toolSays(at: string, args: string[]): string | null {
  return spawnSync(at, args, { encoding: "utf8", timeout: 5000, shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(at) }).stdout?.trim() || null;
}

/** Runs the tool with this terminal; resolves to its exit code. */
function start(t: Tool, file: string, p: Plan): Promise<number> {
  const run = process.platform === "win32" ? windowsLaunch(file, p.args, process.env.ComSpec ?? "cmd.exe") : { file, args: p.args, verbatim: false };
  return new Promise<number>((resolve) => {
    const child = spawn(run.file, run.args, { stdio: "inherit", env: childEnv(process.env, p), windowsVerbatimArguments: run.verbatim });
    // Ctrl+C reaches the tool from the terminal; ngtr waits for it to end instead of ending first.
    const ignore = () => undefined;
    process.on("SIGINT", ignore);
    child.once("error", (e) => {
      process.off("SIGINT", ignore);
      process.stderr.write(`ngtr: ${say("couldNotStart", { tool: t.name, detail: e.message })}\n`);
      resolve(1);
    });
    child.once("exit", (code, signal) => {
      process.off("SIGINT", ignore);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

/** Every tool, whether it is here, and the model it would get. */
function toolEntries(listed: Listed, saved: Saved): Entry[] {
  return ordered(
    TOOLS.filter((t) => t.id !== "env").map((t) => {
      const got = listed.ok ? pickModel(t, listed.models, null, saved.last?.[t.id] ?? null) : null;
      return { tool: t, installed: !!findTool(t), model: !got ? null : "error" in got ? say("noModelFits") : t.picksModel ? say("anyModel") : got.id };
    }),
  );
}

/** The local API in one line: on, or what to do about it. */
function statusLine(listed: Listed): string {
  if (listed.ok) return say("apiOn", { count: listed.models.length });
  return listed.why === "down" ? say("listApiDown") : listed.why === "key" ? say("listNoKey") : say("listFailed", { detail: listed.detail ?? "" });
}

/** `ngtr launch --list`: the same list, printed. */
function listTools(listed: Listed, saved: Saved): number {
  const terminal = !!process.stdout.isTTY;
  const { lines } = toolLines(toolEntries(listed, saved), statusLine(listed), null, terminal ? Math.max(40, process.stdout.columns || 80) : 400);
  process.stdout.write(`${painted(lines, terminal).join("\n")}\n\n${say("listEnv")}`);
  return 0;
}
