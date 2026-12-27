/**
 * The app scoreboard (docs/product/scoreboard.md): runs evals/app's cases through the real app, `ngtr`, on each model
 * asked for, and reports pass rates per model with 95% intervals. Code cases run `ngtr -p` in a fresh copy of the
 * case's project and then the case's check; chat cases run `ngtr chat -p`. With `--baseline` it exits 1 when a model's
 * pass rate fell significantly against that earlier report. Started by `npm run scoreboard -- --models a,b`.
 */

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { gitArgs, spawn } from "../src/start.js";
import { markdown, regressions, scoreChat, scoreCode, summarize, type ChatCase, type CodeCase, type Outcome, type Row } from "./score.ts";

const repo = path.resolve(import.meta.dirname, "..", "..");
const cases = path.join(repo, "evals", "app");

const { values: o } = parseArgs({
  options: {
    models: { type: "string" },
    server: { type: "string" },
    suite: { type: "string", default: "all" },
    case: { type: "string" },
    samples: { type: "string", default: "1" },
    concurrency: { type: "string", default: "1" },
    timeout: { type: "string", default: "10" },
    out: { type: "string" },
    baseline: { type: "string" },
    ngtr: { type: "string", default: path.join(repo, "desktop", "build", "cli", "ngtr.cjs") },
    "no-sandbox": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

const HELP = `npm run scoreboard -- --models <id,id> [options]

  --models <ids>       models to score, as ngtr models lists them (required)
  --server <url>       the NeuralGTR server ngtr uses (default: ngtr's own)
  --suite <s>          code, chat or all (default all)
  --case <ids>         only these cases
  --samples <n>        runs of each case per model (default 1)
  --concurrency <n>    cases at once (default 1; more needs a signed-in ngtr or your own models)
  --timeout <minutes>  per Code case (default 10)
  --out <file>         the JSON report (default reports/scoreboard/<time>.json; a .md beside it)
  --baseline <file>    an earlier report: exit 1 on a significant drop
  --no-sandbox         run the agent's commands without the sandbox`;

if (o.help || !o.models) {
  console.log(HELP);
  process.exit(o.help ? 0 : 1);
}
if (!existsSync(o.ngtr)) {
  console.error(`ngtr isn't built at ${o.ngtr}: run npm run cli first.`);
  process.exit(1);
}

const models = o.models.split(",").map((m) => m.trim()).filter(Boolean);
const samples = Math.max(1, Number(o.samples) || 1);
const only = o.case ? new Set(o.case.split(",").map((c) => c.trim())) : null;
const wanted = (id: string) => !only || only.has(id);
const serverArgs = o.server ? ["--server", o.server] : [];

/** Runs a command; its exit code (124 on timeout) and output. */
function run(cmd: string, args: string[], cwd: string, ms: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d));
    child.stderr.on("data", (d: Buffer) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGTERM"), ms);
    child.on("error", (e) => (stderr += String(e)));
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code: signal === "SIGTERM" ? 124 : (code ?? 1), stdout, stderr });
    });
  });
}

/** `ngtr -p` and `ngtr chat -p` exit with this when a usage limit stopped them (EXIT_LIMITED in cli/chat.ts). */
const EXIT_LIMITED = 75;
const answer = (text: unknown) => String(text ?? "").trim().slice(0, 2000);

const git = (cwd: string, ...args: string[]) => run("git", gitArgs(["-c", "user.name=scoreboard", "-c", "user.email=scoreboard@example.com", ...args], { hooks: false }), cwd, 30_000);

async function codeCase(c: CodeCase, dir: string, model: string, sample: number): Promise<Outcome> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), `scoreboard-${c.id}-`));
  const project = path.join(tmp, "project");
  try {
    cpSync(path.join(dir, "project"), project, { recursive: true });
    await git(project, "init", "-q");
    await git(project, "add", "-A");
    await git(project, "commit", "-qm", "start");
    const started = Date.now();
    const args = [o.ngtr, "-p", c.task, "--output-format", "stream-json", "--mode", c.mode ?? "full-auto", "--no-input", "--archived", "--no-plugins", "--dir", project, "--model", model, ...serverArgs, ...(o["no-sandbox"] ? [] : ["--sandbox"])];
    const agent = await run(process.execPath, args, project, Number(o.timeout) * 60_000);
    const ms = Date.now() - started;
    const events = agent.stdout.split("\n").flatMap((l) => {
      try {
        return l.trim() ? [JSON.parse(l) as Record<string, unknown>] : [];
      } catch {
        return [];
      }
    });
    if (agent.code === 124) events.push({ type: "result", ok: false, error: `timed out after ${o.timeout} minutes` });
    else if (!events.some((e) => e.type === "result")) events.push({ type: "result", ok: false, error: agent.stderr.trim().split("\n").at(-1) || `ngtr exited ${agent.code}` });
    // What the agent changed, read before the check runs: files a check makes (`__pycache__`) aren't the agent's.
    const status = (await git(project, "status", "--porcelain", "-z", "--untracked-files=all")).stdout;
    const changed = status.split("\0").filter((e) => e.length > 3).map((e) => e.slice(3));
    const check = c.check ? await run(c.check[0], c.check.slice(1).map((a) => a.replaceAll("{case}", dir)), project, 120_000) : undefined;
    const s = scoreCode(c, { events, clean: !changed.length, changed, ...(check ? { check: { code: check.code, output: `${check.stdout}\n${check.stderr}` } } : {}) });
    const result = events.findLast((e) => e.type === "result");
    const limited = result?.limited === true || agent.code === EXIT_LIMITED;
    return {
      suite: "code", id: c.id, model, sample, pass: s.pass && !limited, reasons: s.reasons, toolCalls: s.toolCalls, failedTools: s.failedTools, tokens: s.tokens, ms,
      answer: answer(result?.text),
      ...(limited ? { unscored: String(result?.error ?? "a usage limit") } : {}),
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function chatCase(c: ChatCase, model: string, sample: number): Promise<Outcome> {
  const started = Date.now();
  const r = await run(process.execPath, [o.ngtr, "chat", "-p", c.prompt, "--model", model, ...serverArgs], os.tmpdir(), 5 * 60_000);
  const s = scoreChat(c, r.stdout, r.code === 0);
  const error = r.stderr.trim().split("\n").at(-1)?.replace(/^ngtr: /, "") ?? "";
  return {
    suite: "chat", id: c.id, model, sample, pass: s.pass, reasons: r.code === 0 ? s.reasons : [`the chat failed: ${error}`], ms: Date.now() - started,
    answer: answer(r.stdout),
    ...(r.code === EXIT_LIMITED ? { unscored: error || "a usage limit" } : {}),
  };
}

const jobs: (() => Promise<Outcome>)[] = [];
for (const model of models)
  for (let sample = 0; sample < samples; sample++) {
    if (o.suite !== "chat")
      for (const id of readdirSync(path.join(cases, "code")).sort()) {
        const dir = path.join(cases, "code", id);
        const c = JSON.parse(readFileSync(path.join(dir, "case.json"), "utf8")) as CodeCase;
        if (wanted(c.id)) jobs.push(() => codeCase(c, dir, model, sample));
      }
    if (o.suite !== "code")
      for (const c of JSON.parse(readFileSync(path.join(cases, "chat.json"), "utf8")) as ChatCase[]) if (wanted(c.id)) jobs.push(() => chatCase(c, model, sample));
  }
if (!jobs.length) {
  console.error("No cases match.");
  process.exit(1);
}

const outcomes: Outcome[] = [];
let next = 0;
// A usage limit stops the run: every case after it would hit the same limit and tell nothing about the models.
let limit: string | null = null;
await Promise.all(
  Array.from({ length: Math.max(1, Number(o.concurrency) || 1) }, async () => {
    while (next < jobs.length && !limit) {
      const job = jobs[next++];
      const r = await job();
      outcomes.push(r);
      if (r.unscored) limit ??= r.unscored;
      console.error(`${r.unscored ? "SKIP" : r.pass ? "pass" : "FAIL"}  ${r.model} · ${r.suite}/${r.id}${r.unscored ? ` · ${r.unscored}` : r.pass ? "" : ` · ${r.reasons.join("; ")}`}`);
    }
  }),
);
if (limit) console.error(`\nStopped after ${outcomes.length} of ${jobs.length} runs: a usage limit was reached (${limit}). Sign ngtr in (ngtr login) for a bigger allowance, or use your own models.`);
outcomes.sort((a, b) => a.model.localeCompare(b.model) || a.suite.localeCompare(b.suite) || a.id.localeCompare(b.id) || a.sample - b.sample);

const rows = summarize(outcomes);
const out = o.out ?? path.join(repo, "reports", "scoreboard", `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`);
mkdirSync(path.dirname(out), { recursive: true });
const text = markdown(rows, outcomes);
writeFileSync(out, `${JSON.stringify({ date: new Date().toISOString(), models, samples, ...(limit ? { stoppedBy: limit, planned: jobs.length } : {}), rows, outcomes }, null, 2)}\n`);
writeFileSync(out.replace(/\.json$/, "") + ".md", `${text}\n`);
console.log(text);
console.log(`\nReport: ${out}`);

if (o.baseline) {
  const before = (JSON.parse(readFileSync(o.baseline, "utf8")) as { rows: Row[] }).rows;
  const dropped = regressions(rows, before);
  for (const d of dropped) console.log(`Regression: ${d.model} · ${d.suite} ${Math.round(d.was * 100)}% → ${Math.round(d.is * 100)}% (p = ${d.p})`);
  if (dropped.length) process.exit(1);
  console.log("No significant drop against the baseline.");
}
// A run a limit cut short is incomplete: not a result to compare or build on.
if (limit) process.exitCode = 1;
