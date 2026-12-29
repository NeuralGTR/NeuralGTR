import { applyPolicy } from "@/lib/content-policy";
import { modelMs } from "@/lib/accounts/allowance";
import { isExternalModel } from "@/lib/models/providers";
import { gate } from "@/lib/server/accounts/http";
import { recordRequest, recordTokens } from "@/lib/server/accounts/store";
import { CONTENT_POLICY } from "@/lib/server/config";
import { modelReply } from "@/lib/server/model-reply";
import { chatCompletions } from "@/lib/server/models";
import { stopLoops } from "@/lib/chat/loop-guard";
import { meterStream } from "@/lib/usage-meter";

const UNREACHABLE = "NeuralGTR's hosted models aren't answering right now. Try again in a minute.";

/** The answer of a model server that isn't streamed: the body as it came, typed by what it looks like. */
const passOn = (text: string, status: number, headers: Record<string, string> = {}) =>
  new Response(text, {
    status,
    headers: { "Content-Type": text.trim().startsWith("{") ? "application/json" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

/**
 * OpenAI's chat completions on NeuralGTR's hosted models, for NeuralGTR Desktop's bundled server
 * (docs/product/desktop.md#hosted-models): the app's own server does the chat's work (prompts, search, tools) and
 * sends here only the model call, through the app's main process, with the session when signed in. The GPUs' key
 * stays on this server. Held to the same limits as app/api/chat (lib/server/accounts/http.ts `gate`): a streamed
 * request is a message (a step after a tool result), held to the allowance, the daily, per-minute and concurrent
 * limits; one that isn't streamed is a helper call (a title, a memory update, a search plan), held to the allowance
 * and charged its model time, but not counted as a message. This deployment's content setting applies.
 */
export async function POST(request: Request) {
  const parsed = (await request.json().catch(() => null)) as { model?: unknown; messages?: unknown; [key: string]: unknown } | null;
  if (!parsed || typeof parsed !== "object" || typeof parsed.model !== "string" || !parsed.model || !Array.isArray(parsed.messages)) {
    return Response.json({ error: "A model and messages are required." }, { status: 400 });
  }
  const model = parsed.model;
  if (isExternalModel(model)) return Response.json({ error: "Only NeuralGTR's hosted models are served here." }, { status: 400 });
  const streamed = parsed.stream === true;
  const messages = parsed.messages as { role: string; content: unknown }[];
  const step = streamed && messages.at(-1)?.role === "tool";
  const who = await gate(request, streamed ? { count: true, hosted: true, step } : { meter: true, hosted: true });
  if (who instanceof Response) return who;
  const { user, release, charge, headers: limits } = who;
  // NeuralGTR's own request fields are for app/api/chat; a model server has no use for them.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { web_search, read_links, reply_id, ...rest } = parsed;
  const body = {
    ...rest,
    model,
    messages: applyPolicy(messages, CONTENT_POLICY),
    // The allowance charges what the final usage chunk says, so a streamed request always asks for it.
    ...(streamed ? { stream_options: { ...(rest.stream_options && typeof rest.stream_options === "object" ? rest.stream_options : {}), include_usage: true } } : {}),
  };
  const signal = request.signal;
  try {
    if (user && streamed) await recordRequest(user.id, model);
    const pending = chatCompletions(body, signal).catch(() => null);
    if (!streamed) {
      const res = await pending;
      if (!res) return passOn(UNREACHABLE, 502, limits);
      const text = await res.text();
      if (res.ok) {
        try {
          const reply = JSON.parse(text) as { usage?: { prompt_tokens?: number; completion_tokens?: number }; timings?: { prompt_ms?: number; predicted_ms?: number } };
          const u = reply.usage;
          if (u && typeof u.prompt_tokens === "number") {
            const usage = { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens ?? 0, ...(reply.timings ? { timings: reply.timings } : {}) };
            charge(modelMs(usage));
            if (user) recordTokens(user.id, model, usage.prompt_tokens, usage.completion_tokens).catch(console.error);
          }
        } catch {
          // Not JSON: nothing to charge, and the caller judges the reply.
        }
      }
      return passOn(text, res.status, limits);
    }
    const meter = (stream: ReadableStream<Uint8Array>) =>
      meterStream(stopLoops(stream), (u) => {
        release();
        if (!u) return;
        charge(modelMs(u));
        if (user) recordTokens(user.id, model, u.prompt_tokens, u.completion_tokens).catch(console.error);
      });
    const answer = await modelReply(pending, { streamed: true, signal, meter, release, unreachable: UNREACHABLE });
    if (!answer.ok) {
      release();
      return passOn(answer.error, answer.status, { ...limits, ...(answer.retryAfter ? { "Retry-After": answer.retryAfter } : {}) });
    }
    return new Response(answer.body, { headers: { "Content-Type": answer.type, "Cache-Control": "no-cache, no-transform", ...limits } });
  } catch (e) {
    release();
    throw e;
  }
}
