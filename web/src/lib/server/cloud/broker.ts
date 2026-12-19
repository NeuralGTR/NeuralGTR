import "server-only";

import { randomBytes } from "node:crypto";

import { COMMIT, encodeInvitation, isRunId, relayAddress } from "@/lib/cloud/protocol";
import { RUN_MS } from "@/lib/cloud/worker-tools";
import type { SandboxProvider } from "@/lib/cloud/provider";
import { isOfferKey, isRoom } from "@/lib/pairing/channel";
import { translator } from "@/lib/i18n/core";

import { AccountError } from "../accounts/core";
import { all, count, get, run, transaction } from "../accounts/db";
import { budgetAllows } from "../hosting-budget";

const errorText = translator("errors");

/**
 * Cloud coding's broker (docs/product/cloud-coding.md#the-broker): starts, stops and deletes sandboxes through the
 * provider interface, and is the one place that spends money on them. Every cap holds here, on the server: one run per
 * account until its deletion is confirmed (a unique index), runs per day, spend per account and per server per month,
 * runs open across the server. It records when a run started, expires and ended, what it reserved and was charged, and
 * when the provider confirmed the deletion; never the repository, the checkout or any output.
 */

export const cloudCodingOn = () => process.env.NEURALGTR_CLOUD_CODING?.trim() === "on";

const MICROS = 1_000_000;
const setting = (name: string, fallback: number) => {
  const n = Number(process.env[name]?.trim());
  return Number.isFinite(n) && n >= 0 && process.env[name]?.trim() ? n : fallback;
};
export const caps = () => ({
  runsPerDay: Math.floor(setting("NEURALGTR_CLOUD_RUNS_PER_DAY", 3)),
  accountMicros: Math.round(setting("NEURALGTR_CLOUD_ACCOUNT_CAP_USD", 0.25) * MICROS),
  serverMicros: Math.round(setting("NEURALGTR_CLOUD_SERVER_CAP_USD", 2) * MICROS),
  maxRuns: Math.floor(setting("NEURALGTR_CLOUD_MAX_RUNS", 3)),
});

/** How long the provider gets to make a sandbox, and to answer a status or delete. */
const CREATE_MS = 60_000;
const CALL_MS = 30_000;
/** A run still `starting` this long after it began was being made when the server stopped: it's cleaned up. */
const STUCK_MS = 2 * CREATE_MS;

export type RunState = "starting" | "running" | "stopping" | "ended";

export interface CloudRun {
  id: string;
  provider: string;
  state: RunState;
  createdAt: number;
  expiresAt: number;
  endedAt: number | null;
  reservedMicros: number;
  chargedMicros: number | null;
  /** When the provider confirmed the sandbox is gone; null while it isn't confirmed. */
  cleanedAt: number | null;
}

interface Row {
  id: string;
  provider: string;
  state: RunState;
  created_at: number;
  expires_at: number;
  ended_at: number | null;
  reserved_micros: number;
  charged_micros: number | null;
  cleaned_at: number | null;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const toRun = (r: Row): CloudRun => ({
  id: r.id,
  provider: r.provider,
  state: r.state,
  createdAt: Number(r.created_at),
  expiresAt: Number(r.expires_at),
  endedAt: num(r.ended_at),
  reservedMicros: Number(r.reserved_micros),
  chargedMicros: num(r.charged_micros),
  cleanedAt: num(r.cleaned_at),
});

/** What the page sends to start a run. */
export interface StartInput {
  repo: string;
  commit: string;
  room: string;
  key: string;
  session: string;
}

/** A public repository's https address the sandbox can clone without credentials, or null. */
export function publicRepo(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash || u.port) return null;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
  if (!/^\/[A-Za-z0-9._~/-]+$/.test(u.pathname) || u.pathname.split("/").includes("..")) return null;
  return u.href.replace(/\/$/, "");
}

/** The page's body, checked, or a 400. */
export function cleanStart(raw: unknown): StartInput {
  const r = (raw ?? {}) as Record<string, unknown>;
  const repo = publicRepo(r.repo);
  const bad = () => new AccountError(errorText("cloud.badRequest"), 400);
  if (!repo || typeof r.commit !== "string" || !COMMIT.test(r.commit)) throw bad();
  if (!isRoom(r.room) || !isOfferKey(r.key) || !isRunId(r.session)) throw bad();
  return { repo, commit: r.commit, room: r.room, key: r.key, session: r.session };
}

const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
const dayStart = (now: number) => now - (now % 86_400_000);
/** What a run costs toward a cap: its charge once known, else the maximum reserved for it. */
const SPENT = "COALESCE(SUM(COALESCE(charged_micros, reserved_micros)), 0)";

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("The provider didn't answer in time.")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e)),
    );
  });

/**
 * Starts a run: checks every cap and claims the account's one run with the full quoted maximum reserved, then asks the
 * provider for the sandbox. A create that fails or takes too long is followed by a delete, so nothing is left even
 * when the provider made the sandbox before failing. `origin` is the relay's address the worker connects to.
 */
export async function startRun(provider: SandboxProvider, providerName: string, userId: string, input: StartInput, origin: string): Promise<CloudRun> {
  const relay = relayAddress(origin);
  if (!relay) throw new AccountError(errorText("cloud.badRequest"), 400);
  const now = Date.now();
  const c = caps();
  const reserved = provider.quote(RUN_MS);
  const id = `run_${randomBytes(16).toString("base64url")}`;
  const expiresAt = now + RUN_MS;
  // Modal's runs share the hosting budget with the hosted models' GPUs (lib/server/hosting-budget.ts); it fails closed.
  if (providerName === "modal" && !(await budgetAllows(reserved, now).catch(() => false))) throw new AccountError(errorText("cloud.serverCap"), 429);
  await transaction(async () => {
    if (await count("SELECT COUNT(*) AS n FROM cloud_runs WHERE user_id = ? AND cleaned_at IS NULL", userId))
      throw new AccountError(errorText("cloud.oneAtATime"), 409);
    if ((await count("SELECT COUNT(*) AS n FROM cloud_runs WHERE user_id = ? AND created_at >= ?", userId, dayStart(now))) >= c.runsPerDay)
      throw new AccountError(errorText("cloud.dailyRuns", { max: c.runsPerDay }), 429);
    if ((await count("SELECT COUNT(*) AS n FROM cloud_runs WHERE cleaned_at IS NULL")) >= c.maxRuns) throw new AccountError(errorText("cloud.serverFull"), 503);
    const month = monthStart(now);
    const mine = Number((await get<{ n: number }>(`SELECT ${SPENT} AS n FROM cloud_runs WHERE user_id = ? AND created_at >= ?`, userId, month))?.n ?? 0);
    if (mine + reserved > c.accountMicros) throw new AccountError(errorText("cloud.accountCap"), 429);
    const everyone = Number((await get<{ n: number }>(`SELECT ${SPENT} AS n FROM cloud_runs WHERE created_at >= ?`, month))?.n ?? 0);
    if (everyone + reserved > c.serverMicros) throw new AccountError(errorText("cloud.serverCap"), 429);
    try {
      await run(
        `INSERT INTO cloud_runs (id, user_id, provider, state, created_at, expires_at, reserved_micros) VALUES (?, ?, ?, 'starting', ?, ?, ?)`,
        id,
        userId,
        providerName,
        now,
        expiresAt,
        reserved,
      );
    } catch {
      // Another request claimed the account's one run between the check and the insert (the unique index).
      throw new AccountError(errorText("cloud.oneAtATime"), 409);
    }
  });

  const invite = encodeInvitation({ v: 1, run: id, session: input.session, origin: relay, room: input.room, key: input.key, commit: input.commit, expiresAt });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CREATE_MS);
  try {
    await provider.create({ id, repo: input.repo, commit: input.commit, expiresAt, invite }, abort.signal);
  } catch {
    await run("UPDATE cloud_runs SET state = 'stopping', ended_at = ? WHERE id = ? AND cleaned_at IS NULL", Date.now(), id);
    await cleanUp(provider, id).catch(() => {});
    throw new AccountError(errorText("cloud.createFailed"), 502);
  } finally {
    clearTimeout(timer);
  }
  await run("UPDATE cloud_runs SET state = 'running' WHERE id = ? AND state = 'starting'", id);
  return (await runOf(userId, id))!;
}

async function runOf(userId: string, id: string): Promise<CloudRun | null> {
  const r = await get<Row>("SELECT * FROM cloud_runs WHERE id = ? AND user_id = ?", id, userId);
  return r ? toRun(r) : null;
}

/**
 * Deletes the sandbox and asks the provider whether it's gone; only then is the run ended, its cleanup confirmed and
 * its charge recorded (the quote for the time it ran, at most what was reserved). Safe to call any number of times.
 */
async function cleanUp(provider: SandboxProvider, id: string): Promise<boolean> {
  await withTimeout(provider.delete(id), CALL_MS);
  if ((await withTimeout(provider.status(id), CALL_MS)) !== "gone") return false;
  const r = await get<Row>("SELECT * FROM cloud_runs WHERE id = ?", id);
  if (!r || r.cleaned_at !== null) return true;
  const now = Date.now();
  const ended = Math.min(num(r.ended_at) ?? now, Number(r.expires_at));
  const charged = Math.min(provider.quote(Math.max(0, ended - Number(r.created_at))), Number(r.reserved_micros));
  await run(
    "UPDATE cloud_runs SET state = 'ended', ended_at = ?, charged_micros = ?, cleaned_at = ? WHERE id = ? AND cleaned_at IS NULL",
    ended,
    charged,
    now,
    id,
  );
  return true;
}

/** Stops the account's run: marks it stopping (so the sweep finishes it if this fails), then cleans it up. */
export async function stopRun(provider: SandboxProvider, userId: string, id: string): Promise<CloudRun> {
  if (!isRunId(id) || !(await runOf(userId, id))) throw new AccountError(errorText("cloud.notFound"), 404);
  await run("UPDATE cloud_runs SET state = 'stopping', ended_at = COALESCE(ended_at, ?) WHERE id = ? AND user_id = ? AND cleaned_at IS NULL", Date.now(), id, userId);
  await cleanUp(provider, id).catch(() => false);
  return (await runOf(userId, id))!;
}

/** The account's latest runs, newest first. */
export async function listRuns(userId: string): Promise<CloudRun[]> {
  return (await all<Row>("SELECT * FROM cloud_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", userId)).map(toRun);
}

/**
 * Finishes every run whose cleanup isn't confirmed and should be: expired, stopping, or still starting long after the
 * server began making it (it stopped in the middle). Runs of another provider are left for that one. Each delete is
 * keyed by the run's id, so running this again (two requests, a restart) does no harm. Returns how many are still open.
 */
export async function sweep(provider: SandboxProvider, providerName: string): Promise<number> {
  const now = Date.now();
  const open = await all<Row>("SELECT * FROM cloud_runs WHERE cleaned_at IS NULL AND provider = ?", providerName);
  let left = 0;
  for (const r of open) {
    const due = r.state === "stopping" || Number(r.expires_at) <= now || (r.state === "starting" && Number(r.created_at) < now - STUCK_MS);
    if (!due) {
      left++;
      continue;
    }
    if (r.state !== "stopping") await run("UPDATE cloud_runs SET state = 'stopping', ended_at = COALESCE(ended_at, ?) WHERE id = ? AND cleaned_at IS NULL", Math.min(now, Number(r.expires_at)), r.id);
    if (!(await cleanUp(provider, r.id).catch(() => false))) left++;
  }
  return left;
}

/** How often the sweep runs while runs are open. */
export const SWEEP_MS = 60_000;
const g = globalThis as unknown as { __neuralgtrCloudSweep?: ReturnType<typeof setInterval> };

/** Sweeps now, and keeps sweeping once a minute while any run of this provider is open. */
export async function sweepSoon(provider: SandboxProvider, providerName: string): Promise<void> {
  const left = await sweep(provider, providerName).catch(() => 1);
  if (left && !g.__neuralgtrCloudSweep) {
    g.__neuralgtrCloudSweep = setInterval(() => {
      void sweep(provider, providerName)
        .catch(() => 1)
        .then((n) => {
          if (n) return;
          clearInterval(g.__neuralgtrCloudSweep);
          g.__neuralgtrCloudSweep = undefined;
        });
    }, SWEEP_MS);
    g.__neuralgtrCloudSweep.unref?.();
  }
}
