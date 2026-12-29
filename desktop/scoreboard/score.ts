/**
 * The app scoreboard's scoring (docs/product/scoreboard.md): what counts as a pass for a Code task run by `ngtr -p` and
 * for a chat answer from `ngtr chat -p`, pass rates per model and suite with 95% intervals, and the regressions against
 * an earlier report. Pure; `run.ts` runs the cases and feeds it.
 */

/** A Code case (evals/app/code/<id>/case.json). */
export interface CodeCase {
  id: string;
  task: string;
  /** The permission mode it runs in: full auto unless it is a plan-mode case. */
  mode?: "full-auto" | "plan";
  /** A command run in the project afterwards; it passes when it exits 0. `{case}` is the case's own folder. */
  check?: string[];
  /** The task must change files. */
  writes?: boolean;
  /** The task must change nothing (git status stays clean). */
  readOnly?: boolean;
  /** Tools the agent must call (by name). */
  tools?: string[];
  /** The final reply mustn't paste code (a code block of 6 lines or more): the work belongs in the files. */
  noPaste?: boolean;
  /** Files the agent must leave as they were (the tests it was told to make pass, say), relative to the project. */
  unchanged?: string[];
}

/** A chat case (evals/app/chat.json): regular expressions over the answer, case-insensitive. */
export interface ChatCase {
  id: string;
  prompt: string;
  match?: string[];
  notMatch?: string[];
  /** Exactly `count` lines of the answer match `pattern` (a list of so many items). */
  lines?: { pattern: string; count: number };
  /** The answer is JSON (a ```json fence around it is fine) with these keys and values, compared exactly. */
  json?: Record<string, string | number | boolean>;
  /** The answer has exactly this many words. */
  words?: number;
}

/** What one `ngtr -p --output-format stream-json` run printed, and the project afterwards. */
export interface CodeRun {
  /** Every JSON line on stdout. */
  events: Record<string, unknown>[];
  /** The check command's exit code and the end of its output, when the case has one. */
  check?: { code: number; output: string };
  /** `git status --porcelain` was empty afterwards. */
  clean: boolean;
  /** Files that changed since the start (`git diff --name-only` with new files), relative with `/`. */
  changed?: string[];
}

export interface Outcome {
  suite: "code" | "chat";
  id: string;
  model: string;
  sample: number;
  pass: boolean;
  /** Why it failed, in a few words each; empty when it passed. */
  reasons: string[];
  /**
   * Set when a usage limit (the allowance, a provider's quota) stopped the run before the model could finish: the
   * reason. Such a run says nothing about the model, so it is left out of the rates and listed apart.
   */
  unscored?: string;
  /** The final reply or answer (the first 2,000 characters), to see why a case failed. */
  answer?: string;
  toolCalls?: number;
  failedTools?: number;
  tokens?: number;
  ms: number;
}

const pasted = (text: string) => [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].some((m) => m[1].split("\n").filter((l) => l.trim()).length >= 6);

/** Whether a Code run passed, and why not. */
/**
 * The part of a failed check's output that says why: its error lines (a thrown Error, a Python exception, a failed
 * test), else its last lines. Stack frames and the runtime's version line are dropped: they say where, not why.
 */
function checkReason(output: string | undefined): string {
  if (output === undefined) return "did not run";
  const lines = output.split("\n").map((l) => l.trim()).filter((l) => l && !/^at /.test(l) && !/^Node\.js v\d/.test(l));
  const errors = lines.filter((l) => /^(\w+\.)*\w*(Error|Exception)\b:|^not ok /.test(l));
  return (errors.length ? errors : lines).slice(-3).join(" / ").slice(0, 300) || "no output";
}

export function scoreCode(c: CodeCase, run: CodeRun): { pass: boolean; reasons: string[]; toolCalls: number; failedTools: number; tokens: number } {
  const result = run.events.findLast((e) => e.type === "result");
  const tools = run.events.filter((e) => e.type === "tool");
  const usage = (result?.usage ?? {}) as Record<string, unknown>;
  const reasons: string[] = [];
  if (!result) reasons.push("ngtr printed no result");
  else if (result.ok !== true) reasons.push(`the turn failed: ${String(result.error ?? "no reason given")}`);
  const changed = Number(result?.files_changed ?? 0);
  if (c.writes && !changed) reasons.push("changed no files");
  if (c.readOnly && (changed || !run.clean)) reasons.push("changed the project");
  for (const name of c.tools ?? []) if (!tools.some((t) => t.name === name)) reasons.push(`never called ${name}`);
  if (c.noPaste && pasted(String(result?.text ?? ""))) reasons.push("pasted code in the reply");
  for (const f of c.unchanged ?? []) if (run.changed?.includes(f)) reasons.push(`changed ${f}, which had to stay as it was`);
  if (c.check && run.check?.code !== 0) reasons.push(`check failed: ${checkReason(run.check?.output)}`);
  return {
    pass: !reasons.length,
    reasons,
    toolCalls: Number(result?.tool_calls ?? tools.length),
    failedTools: tools.filter((t) => t.status !== "done").length,
    tokens: Number(usage.input_tokens ?? 0) + Number(usage.output_tokens ?? 0),
  };
}

/** Whether a chat answer passed, and why not. `ok` is false when `ngtr chat -p` itself failed. */
export function scoreChat(c: ChatCase, text: string, ok: boolean): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const answer = text.trim();
  if (!ok) reasons.push("the chat failed");
  else if (!answer) reasons.push("empty answer");
  else {
    for (const p of c.match ?? []) if (!new RegExp(p, "im").test(answer)) reasons.push(`no match for /${p}/`);
    for (const p of c.notMatch ?? []) if (new RegExp(p, "im").test(answer)) reasons.push(`matched /${p}/`);
    if (c.lines) {
      const n = answer.split("\n").filter((l) => new RegExp(c.lines!.pattern, "i").test(l)).length;
      if (n !== c.lines.count) reasons.push(`${n} list lines, not ${c.lines.count}`);
    }
    if (c.json) {
      let value: unknown;
      try {
        value = JSON.parse(answer.replace(/^```(?:json)?\s*\n?|\n?```$/g, ""));
      } catch {
        reasons.push("not JSON");
      }
      if (value !== undefined)
        for (const [k, want] of Object.entries(c.json)) {
          const got = value && typeof value === "object" ? (value as Record<string, unknown>)[k] : undefined;
          if (got !== want) reasons.push(`${k} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
        }
    }
    if (c.words !== undefined) {
      const n = answer.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
      if (n !== c.words) reasons.push(`${n} words, not ${c.words}`);
    }
  }
  return { pass: !reasons.length, reasons };
}

/** Wilson score interval at 95% for k passes in n tries. */
export function wilson(k: number, n: number): { low: number; high: number } {
  if (!n) return { low: 0, high: 1 };
  const z = 1.96;
  const p = k / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

export interface Row {
  model: string;
  suite: string;
  passed: number;
  total: number;
  rate: number;
  low: number;
  high: number;
  /** Mean tokens and seconds per Code task (0 for chats, which report neither). */
  tokens: number;
  seconds: number;
}

/** Pass rates per model and suite, sorted by model then suite; unscored runs are left out. */
export function summarize(outcomes: readonly Outcome[]): Row[] {
  const groups = new Map<string, Outcome[]>();
  for (const o of outcomes) if (!o.unscored) groups.set(`${o.model}\0${o.suite}`, [...(groups.get(`${o.model}\0${o.suite}`) ?? []), o]);
  return [...groups]
    .map(([key, list]) => {
      const [model, suite] = key.split("\0");
      const passed = list.filter((o) => o.pass).length;
      const mean = (f: (o: Outcome) => number) => list.reduce((s, o) => s + f(o), 0) / list.length;
      return { model, suite, passed, total: list.length, rate: passed / list.length, ...wilson(passed, list.length), tokens: Math.round(mean((o) => o.tokens ?? 0)), seconds: Math.round(mean((o) => o.ms) / 100) / 10 };
    })
    .sort((a, b) => a.model.localeCompare(b.model) || a.suite.localeCompare(b.suite));
}

/**
 * Rows whose pass rate fell significantly below the baseline's for the same model and suite: a one-sided
 * two-proportion z-test at p < 0.05. With few cases only a large drop counts, so a run with more `--samples` is
 * more sensitive.
 */
export function regressions(now: readonly Row[], before: readonly Row[]): { model: string; suite: string; was: number; is: number; p: number }[] {
  const out: { model: string; suite: string; was: number; is: number; p: number }[] = [];
  for (const r of now) {
    const b = before.find((x) => x.model === r.model && x.suite === r.suite);
    if (!b || r.rate >= b.rate) continue;
    const pooled = (r.passed + b.passed) / (r.total + b.total);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / r.total + 1 / b.total));
    const p = se ? 1 - normalCdf((b.rate - r.rate) / se) : 0;
    if (p < 0.05) out.push({ model: r.model, suite: r.suite, was: b.rate, is: r.rate, p: Math.round(p * 1000) / 1000 });
  }
  return out;
}

/** The standard normal distribution function (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
function normalCdf(x: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The report as a Markdown table, then each failure with its reasons. */
export function markdown(rows: readonly Row[], outcomes: readonly Outcome[]): string {
  const table = [
    "| Model | Suite | Passed | Rate (95% interval) | Tokens per task | Seconds per task |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.model} | ${r.suite} | ${r.passed}/${r.total} | ${pct(r.rate)} (${pct(r.low)}–${pct(r.high)}) | ${r.suite === "code" ? r.tokens : "–"} | ${r.seconds} |`),
  ];
  const name = (o: Outcome) => `${o.model} · ${o.suite}/${o.id}${o.sample ? ` #${o.sample + 1}` : ""}`;
  const failed = outcomes.filter((o) => !o.pass && !o.unscored).map((o) => `- ${name(o)}: ${o.reasons.join("; ")}`);
  const skipped = outcomes.filter((o) => o.unscored).map((o) => `- ${name(o)}: ${o.unscored}`);
  return [...table, ...(failed.length ? ["", "Failures:", "", ...failed] : []), ...(skipped.length ? ["", "Not scored (a usage limit stopped them):", "", ...skipped] : [])].join("\n");
}
