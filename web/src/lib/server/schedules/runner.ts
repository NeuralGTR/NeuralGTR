import "server-only";

import { plainDashes } from "@/lib/chat/dashes";
import { applyPolicy, policyFor } from "@/lib/content-policy";
import { identityBlock } from "@/lib/models/identity";
import { isExternalModel, parseExternalId } from "@/lib/models/providers";
import { describeCadence } from "@/lib/schedules/schedules";
import { groundedSampling } from "@/lib/search/prompt";
import type { SearchInfo } from "@/types/chat";

import { get } from "../accounts/db";
import { blockingMeter, modelMs } from "@/lib/accounts/allowance";
import { accountSubject, allowanceStatus, recordSpend, siteMonth } from "../accounts/allowance";
import { getSettings, limitFor, recordRequest, recordTokens, requestsToday, type UserRow } from "../accounts/store";
import { CONTENT_POLICY } from "../config";
import { chatCompletions } from "../models";
import { currentConnections, withAccountConnections } from "../providers/context";
import { planSearch, webSearch } from "../web-search";

import { claimDue, finishRun, RUNS_PER_DAY, runsToday, scheduledChatsEnabled, type DueSchedule } from "./store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Runs scheduled chats (docs/product/web.md#scheduled-chats) on this server: `runDue` takes the schedules that are
 * due and runs each as one reply, searching the web first when the schedule asks for it. A ticker in the server
 * process calls it every minute; a host that stops idle servers (Modal) calls `POST /api/schedules/tick` instead.
 * Never logs prompts or replies.
 */

/** Longest one run may take (search, a GPU waking from zero, the reply). */
const RUN_MS = 10 * 60_000;
/** Most tokens a scheduled reply may write. */
const MAX_TOKENS = 4096;
const TICK_MS = 60_000;

/** The date line, in the user's own zone: "today" in the prompt means their today. */
function nowLine(tz: string, at: number): string {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "short",
  }).format(at);
  return `Current date and time: ${when} (${tz}).`;
}

/** One reply to the schedule's prompt; throws with a message the user can read. */
async function reply(s: DueSchedule, user: UserRow, signal: AbortSignal): Promise<{ reply: string; search?: SearchInfo }> {
  const conn = isExternalModel(s.model) ? currentConnections().find((c) => c.id === parseExternalId(s.model)?.connectionId) : null;
  const model = conn
    ? {
        id: s.model,
        provider: { id: conn.id, kind: conn.kind, label: conn.label },
      }
    : s.model;
  const system = [
    identityBlock(model, "chat", "web"),
    nowLine(s.tz, Date.now()),
    `This message comes from a schedule the user set up (${describeCadence(s.cadence).toLowerCase()}), so the user isn't waiting to reply: answer it fully in one go, as it stands today.`,
  ].join("\n\n");
  let content = s.prompt;
  let sampling = {};
  let search: SearchInfo | undefined;
  if (s.search) {
    try {
      const queries = await planSearch("on", s.prompt, "", s.model, signal);
      if (queries) {
        const found = await webSearch(s.prompt, queries, signal, () => {});
        content = found.content;
        if (found.info.sources?.length) {
          sampling = groundedSampling(undefined);
          // Kept with the reply (without the page text checks) so the chat lists the sources its [n] point to.
          search = {
            status: "done",
            queries: found.info.queries,
            sources: found.info.sources.map(({ n, title, url, snippet, published }) => ({ n, title, url, snippet, published })),
          };
        }
      }
    } catch (e) {
      if (signal.aborted) throw e;
      // Search is down: answer without it, as a chat does.
    }
  }
  const messages = applyPolicy(
    [
      { role: "system", content: system },
      { role: "user", content },
    ],
    policyFor(CONTENT_POLICY, isExternalModel(s.model)),
  );
  await recordRequest(user.id, s.model);
  const res = await chatCompletions(
    {
      model: s.model,
      messages,
      max_tokens: MAX_TOKENS,
      stream: false,
      ...sampling,
    },
    signal,
  );
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(errorText("schedules.noAnswer", { status: String(res.status), detail: text || "none" }));
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
    timings?: { prompt_ms?: number; predicted_ms?: number };
  };
  if (json.usage) {
    await recordTokens(user.id, s.model, json.usage.prompt_tokens ?? 0, json.usage.completion_tokens ?? 0).catch(() => {});
    // A run of our model spends the account's allowance like a chat message (docs/product/accounts.md#usage-allowance).
    if (!isExternalModel(s.model)) {
      const ms = modelMs({
        prompt_tokens: json.usage.prompt_tokens ?? 0,
        completion_tokens: json.usage.completion_tokens ?? 0,
        cached_tokens: json.usage.prompt_tokens_details?.cached_tokens,
        timings: json.timings,
      });
      await recordSpend(user.role === "admin" ? null : accountSubject(user.id), ms).catch(() => {});
    }
  }
  const out = plainDashes(json.choices?.[0]?.message?.content?.trim() ?? "");
  if (!out) throw new Error(errorText("schedules.emptyReply"));
  return { reply: out, search };
}

/** Why a run is skipped rather than made, or null to make it. Skipped runs don't count and leave nothing in the chat. */
async function skipReason(s: DueSchedule, user: UserRow | undefined): Promise<string | null> {
  if (!user || user.status !== "active") return "The account isn't active.";
  if ((await runsToday(user.id)) >= RUNS_PER_DAY) return `Skipped: your scheduled chats made ${RUNS_PER_DAY} runs in the last 24 hours.`;
  // External models are paid by the user's own key, so only our models count against the daily limit (as in chats).
  if (!isExternalModel(s.model) && user.role !== "admin") {
    const limit = await limitFor(user);
    if (limit !== null && (await requestsToday(user.id)) >= limit) return `Skipped: you used today's ${limit} requests.`;
    const settings = await getSettings();
    const site = await siteMonth(settings);
    if (site && site.usedMs >= site.limitMs) return "Skipped: NeuralGTR's hosted models have used this month's capacity.";
    const full = blockingMeter(await allowanceStatus(accountSubject(user.id), false, settings));
    if (full) return `Skipped: you've used ${full.which === "week" ? "this week's" : "this 5-hour"} allowance of model time.`;
  }
  return null;
}

async function runOne(s: DueSchedule) {
  const user = await get<UserRow>("SELECT * FROM users WHERE id = ?", s.userId);
  const skip = await skipReason(s, user);
  if (skip) return finishRun(s, { reply: "", error: skip, skipped: true });
  const signal = AbortSignal.timeout(RUN_MS);
  try {
    const made = await withAccountConnections(s.userId, () => reply(s, user!, signal));
    return await finishRun(s, { ...made, error: "" });
  } catch (e) {
    const error = signal.aborted ? "The run took too long and was stopped." : e instanceof Error ? e.message : String(e);
    return finishRun(s, { reply: "", error });
  }
}

const g = globalThis as unknown as {
  __neuralgtrSchedules?: {
    timer?: ReturnType<typeof setInterval>;
    ticking: boolean;
  };
};
const state = () => (g.__neuralgtrSchedules ??= { ticking: false });

/** Runs every due schedule once. A tick already going (a slow GPU) makes the next one wait its turn. */
export async function runDue(now = Date.now()): Promise<number> {
  const st = state();
  if (!scheduledChatsEnabled() || st.ticking) return 0;
  st.ticking = true;
  try {
    const due = await claimDue(now);
    await Promise.all(due.map((s) => runOne(s).catch((e) => console.error("schedules: run failed:", e instanceof Error ? e.message : e))));
    return due.length;
  } finally {
    st.ticking = false;
  }
}

/** Starts the minute ticker in this server process (once). */
export function ensureTicker() {
  const st = state();
  if (st.timer || !scheduledChatsEnabled() || process.env.NODE_ENV === "test") return;
  st.timer = setInterval(() => void runDue().catch((e) => console.error("schedules:", e instanceof Error ? e.message : e)), TICK_MS);
  st.timer.unref?.();
}
