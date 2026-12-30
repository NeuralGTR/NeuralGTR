/**
 * Code sessions on a cloud computer in the desktop app (docs/product/cloud-coding.md#sessions-on-the-cloud-computer):
 * the main process holds every session's cloud link (lib/cloud/cloud-sessions.ts), so the pairing's private key stays
 * here and the window never listens on the relay as a computer. The window starts and stops runs (`code:cloud-start`,
 * `code:cloud-stop`, after the notice); the agent host only sends a session's tool calls (`code:cloud-tool`), which
 * can't start, stop or pay for anything. The handlers are in host.ts, with its sender check.
 */

import { BrowserWindow } from "../app-host/system.js";

import { cloudSessions, type CloudSessions } from "@/lib/cloud/cloud-sessions";
import type { RunInfo } from "@/lib/cloud/cloud-machine";
import { isRunId } from "@/lib/cloud/protocol";
import { RUN_MS } from "@/lib/cloud/worker-tools";
import { connectRelay } from "@/lib/pairing/relay-client";

import { accountJson, signedInService } from "../account.js";
import { isAppUrl } from "../policy.js";
import { cloudSessionsOn, httpsRemote, startArgs, toolArgs } from "./cloud-rules.js";
import { ToolError } from "./rules.js";
import { git, type Project } from "./tools.js";

let held: CloudSessions | null = null;
const sessions = () =>
  (held ??= cloudSessions({
    origin: () => signedInService() ?? "",
    request: accountJson,
    connect: connectRelay,
    onChange: (session, state) => {
      for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send("code:cloud-changed", { session, state });
    },
  }));

/** Refuses when cloud sessions are off in this app, or it isn't signed in. */
function ready(): void {
  if (!cloudSessionsOn(process.env)) throw new ToolError("Cloud sessions are off in this app.");
  if (!signedInService()) throw new ToolError("Sign in to use a cloud computer.");
}

/**
 * What the window shows: whether cloud sessions are offered here, or why not (the setting, the sign-in, and the account's server:
 * NEURALGTR_CLOUD_CODING with a provider and the relay), the provider's name, each session's cloud computer, and runs
 * the account still has open that no session here holds (another app, a restart): those can only be stopped.
 */
export async function cloudStatus(): Promise<unknown> {
  if (!cloudSessionsOn(process.env)) return { offered: false, reason: "off" };
  if (!signedInService()) return { offered: false, reason: "signedOut" };
  const r = await accountJson("GET", "/api/cloud/runs").catch(() => null);
  const v = (r?.status === 200 ? r.body : null) as { provider?: { label?: unknown } | null; relay?: unknown; minutes?: unknown; runs?: RunInfo[] } | null;
  if (!v) return { offered: false, reason: "server" };
  const list = sessions().list();
  const heldRuns = new Set(list.flatMap(({ state }) => (state.status === "live" ? [state.run.id] : state.status === "stopping" || state.status === "ended" ? [state.runId] : [])));
  return {
    offered: true,
    provider: typeof v.provider?.label === "string" ? v.provider.label : null,
    relay: v.relay === true,
    minutes: typeof v.minutes === "number" ? v.minutes : RUN_MS / 60_000,
    sessions: Object.fromEntries(list.map(({ session, state }) => [session, state])),
    open: (Array.isArray(v.runs) ? v.runs : []).filter((run) => run.cleanedAt === null && !heldRuns.has(run.id)),
  };
}

/** The repository and commit a project's cloud computer would copy: its `origin` remote as https, and HEAD. */
export async function cloudSource(p: Project): Promise<{ repo: string | null; commit: string | null; pushed: boolean }> {
  const remote = await git(p, ["remote", "get-url", "origin"], 15_000);
  const head = await git(p, ["rev-parse", "HEAD"], 15_000);
  const commit = head.code === 0 && /^[0-9a-f]{40}$/.test(head.stdout.trim()) ? head.stdout.trim() : null;
  // Only a commit the remote has can be cloned there; what this checkout knows of the remote is the best guess here.
  const pushed = !!commit && (await git(p, ["branch", "-r", "--contains", commit], 15_000)).stdout.trim() !== "";
  return { repo: remote.code === 0 ? httpsRemote(remote.stdout) : null, commit, pushed };
}

export function cloudStart(a: Record<string, unknown>): unknown {
  ready();
  const start = startArgs(a);
  if (!start) throw new ToolError("Give a public https repository and a full commit id.");
  if (!sessions().start(start.session, { repo: start.repo, commit: start.commit })) throw new ToolError("This session already has a cloud computer.");
  return sessions().get(start.session);
}

/** Stop and delete: a session's cloud computer, or (`run`) one the account has open that no session here holds. */
export async function cloudStop(a: Record<string, unknown>): Promise<unknown> {
  if (!signedInService()) throw new ToolError("Sign in to stop a cloud computer.");
  if (typeof a.session === "string") {
    sessions().stop(a.session);
    return sessions().get(a.session);
  }
  if (!isRunId(a.run)) throw new ToolError("No such cloud computer.");
  const r = await accountJson("DELETE", `/api/cloud/runs?id=${encodeURIComponent(a.run)}`);
  const v = r.body as { run?: RunInfo; error?: string } | null;
  if (r.status >= 400 || !v?.run) throw new ToolError(v?.error || "The cloud computer couldn't be stopped. Try again.");
  return v.run;
}

/** One of a session's tool calls from the agent host, on its cloud computer; refused when it has none running. */
export async function cloudTool(a: Record<string, unknown>): Promise<{ output: string }> {
  const t = toolArgs(a);
  if (!t) throw new ToolError("That isn't a tool call.");
  try {
    const r = await sessions().call(t.session, t.name, t.args);
    return { output: r.cut ? `${r.output}\n[cut at 64 KB on the cloud computer]` : r.output };
  } catch (e) {
    throw new ToolError(e instanceof Error ? e.message : String(e));
  }
}
