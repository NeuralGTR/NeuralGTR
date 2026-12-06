/**
 * Troubleshooting (docs/operations/troubleshooting.md): the agent host's state, CPU profiles, a log file that rotates,
 * and a bug report that is private by default. Used by the agent host in the desktop app (asked from the Help menu)
 * and by `ngtr debug`.
 *
 * Node only (node:fs, node:inspector).
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { Session } from "node:inspector/promises";
import os from "node:os";
import path from "node:path";
import { writeHeapSnapshot } from "node:v8";

import { describeNetwork, parseNetworkSettings } from "@/lib/network/corporate";

import type { HostView } from "../protocol";

/**
 * Takes out what must never leave the computer in a report: the home folder's path (it holds the user name), e-mail
 * addresses, passwords in URLs, bearer tokens, API keys and secret query parameters. Applied to everything a report
 * holds, logs included, on top of the rule that keys are never logged.
 */
export function redact(text: string, home = os.homedir()): string {
  let out = text;
  if (home && home.length > 1) out = out.split(home).join("~");
  return (
    out
      // user:password@ in a URL
      .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1<user>:<password>@")
      .replace(/\b(authorization|proxy-authorization|x-api-key|api-key)(["']?\s*[:=]\s*["']?)[^\s"',}]+(?: [^\s"',}]+)?/gi, "$1$2<hidden>")
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer <hidden>")
      .replace(/([?&](?:key|api_key|apikey|token|access_token|secret|password|sig|signature)=)[^&\s"']+/gi, "$1<hidden>")
      // Provider key shapes: sk-…, sk-ant-…, gsk_…, xai-…, AIza…, ghp_…, hf_…, long JWTs
      .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "<key>")
      .replace(/\b(?:gsk|ghp|gho|ghs|github_pat|hf|xai|tvly|fc)[-_][A-Za-z0-9_-]{16,}/g, "<key>")
      .replace(/\bAIza[0-9A-Za-z_-]{30,}/g, "<key>")
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "<token>")
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>")
  );
}

/** What the host is doing, without anything anyone wrote: ids, counts and states only (titles only when asked). */
export function hostState(view: HostView, withTitles = false) {
  const mem = process.memoryUsage();
  const mb = (n: number) => Math.round(n / 1048576);
  return {
    pid: process.pid,
    uptimeSeconds: Math.round(process.uptime()),
    memoryMB: { rss: mb(mem.rss), heapUsed: mb(mem.heapUsed), heapTotal: mb(mem.heapTotal), external: mb(mem.external) },
    loaded: view.loaded,
    sessions: Object.keys(view.sessions).length,
    running: Object.entries(view.running).map(([id, r]) => ({
      session: id,
      ...(withTitles ? { title: view.sessions[id]?.title ?? "" } : {}),
      waitingForAnswer: !!r.pending,
      queued: r.queue.length,
    })),
    automations: { total: view.automations.length, on: view.automations.filter((a) => a.enabled).length },
    eventSeq: view.seq,
  };
}

/** Longest CPU profile asked for: long enough to catch a slow turn, short enough not to hold the host. */
export const MAX_PROFILE_MS = 60_000;

/** A CPU profile of this process for `ms` (Chrome DevTools' `.cpuprofile` JSON: open it in the Performance panel). */
export async function cpuProfile(ms: number): Promise<string> {
  const session = new Session();
  session.connect();
  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.start");
    await new Promise((r) => setTimeout(r, Math.min(Math.max(ms, 100), MAX_PROFILE_MS)));
    const { profile } = await session.post("Profiler.stop");
    return JSON.stringify(profile);
  } finally {
    session.disconnect();
  }
}

/** A log file is kept under this size; the older half moves to `<file>.1` (so at most twice this on disk). */
export const LOG_MAX_BYTES = 1024 * 1024;

/**
 * Appends one entry per call to `file` (its folder made if missing), with the time and level, the lines of a stack
 * indented, rotating at LOG_MAX_BYTES. Never throws. The agent host's, ngtr's and the desktop main process's log.
 */
export function logTo(file: string) {
  return (level: "error" | "warn" | "info", ...parts: unknown[]) => {
    try {
      const text = parts.map((p) => (p instanceof Error ? (p.stack ?? p.message) : typeof p === "string" ? p : safeJson(p))).join(" ").trimEnd();
      mkdirSync(path.dirname(file), { recursive: true });
      if (existsSync(file) && statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`);
      appendFileSync(file, `${new Date().toISOString()} ${level} ${text.replace(/\n/g, "\n    ")}\n`, { mode: 0o600 });
    } catch {
      // A full disk or a read-only folder must not take the app down with it.
    }
  };
}

const safeJson = (v: unknown) => {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};

/** The last `lines` lines of a log (and its rotated half when the current one is short). */
export function tailLog(file: string, lines = 200): string {
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : "").split("\n").filter((l) => l.length);
  let all = read(file);
  if (all.length < lines) all = [...read(`${file}.1`), ...all];
  return all.slice(-lines).join("\n");
}

export interface ReportParts {
  /** Who made it: "NeuralGTR Desktop" or "ngtr". */
  app: string;
  /** Version, platform and settings, already without secrets (describeNetwork, which keys are set, …). */
  facts: Record<string, unknown>;
  /** hostState(), or null when no host was reachable. */
  host: ReturnType<typeof hostState> | null;
  /** Recent log lines. */
  log: string;
  /** The person chose to include session titles. */
  withTitles: boolean;
}

/**
 * A bug report as Markdown, for the person to read and then share if they want: nothing is sent anywhere. Private by
 * default: no chat or session text, no titles unless chosen, and everything passed through `redact`.
 */
export function bugReport(p: ReportParts, home = os.homedir()): string {
  const block = (lang: string, text: string) => `\`\`\`${lang}\n${text.replace(/```/g, "ʼʼʼ")}\n\`\`\``;
  const body = [
    `# ${p.app} bug report`,
    "",
    `Made ${new Date().toISOString()}. Nothing has been sent: read it, then attach it where you report the problem.`,
    "",
    `It holds versions, settings without secrets, what the agent host was doing (counts and states${p.withTitles ? ", and session titles" : ""}) and recent log lines. It never holds chats, prompts, files or keys; your home folder shows as \`~\`, e-mail addresses and tokens as placeholders.`,
    "",
    "## Describe the problem",
    "",
    "What did you do, what did you expect, and what happened instead?",
    "",
    "## App",
    "",
    block("json", JSON.stringify(p.facts, null, 2)),
    "",
    "## Agent host",
    "",
    p.host ? block("json", JSON.stringify(p.host, null, 2)) : "Not reached: no agent host was running, or it didn't answer.",
    "",
    "## Recent log",
    "",
    p.log.trim() ? block("text", p.log) : "Nothing logged.",
    "",
  ].join("\n");
  return redact(body, home);
}

/** What the desktop app asks the agent host from its Help menu (host-process.ts `diagnose`). */
export type Diagnose =
  | { what: "state"; titles?: boolean }
  | { what: "cpu-profile"; ms: number }
  | { what: "heap-snapshot"; dir: string }
  | { what: "report"; app: string; facts: Record<string, unknown>; log: string; titles: boolean };

/** Answers one Diagnose: the state as JSON, a profile's JSON, a heap snapshot's path, or a report's Markdown. */
export async function diagnose(view: HostView | null, d: Diagnose): Promise<unknown> {
  switch (d.what) {
    case "state":
      return view ? hostState(view, !!d.titles) : null;
    case "cpu-profile":
      return cpuProfile(d.ms);
    case "heap-snapshot":
      return writeHeapSnapshot(path.join(d.dir, `agent-host-${process.pid}-${Date.now()}.heapsnapshot`));
    case "report":
      return bugReport({ app: d.app, facts: { ...d.facts, agentHostNetwork: network() }, host: view ? hostState(view, d.titles) : null, log: d.log, withTitles: d.titles });
  }
}

/** The network settings this process runs with, without passwords (docs/operations/corporate-networks.md). */
function network(): string[] {
  try {
    return describeNetwork(parseNetworkSettings(null, process.env));
  } catch (e) {
    return [`refused: ${e instanceof Error ? e.message : String(e)}`];
  }
}
