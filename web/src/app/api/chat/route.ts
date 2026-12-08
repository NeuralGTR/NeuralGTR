import { joinMessage, splitMessage } from "@/lib/chat/attachment-text";
import { ownWords } from "@/lib/chat/side-question";
import { applyPolicy, policyFor } from "@/lib/content-policy";
import { readPolicy, toolOff } from "@/lib/managed-policy";
import { localityFacts } from "@/lib/chat/context";
import { contentText as textOf, withText, type Content } from "@/lib/chat/message-content";
import { gate, type Gate } from "@/lib/server/accounts/http";
import { recordRequest, recordTokens } from "@/lib/server/accounts/store";
import { CONTENT_POLICY, MODEL_API_URLS } from "@/lib/server/config";
import { chatCompletions, modelContext } from "@/lib/server/models";
import { withConnections } from "@/lib/server/providers/context";
import { isExternalModel } from "@/lib/models/providers";
import { stopLoops } from "@/lib/chat/loop-guard";
import { follow, openSteering, startReply, validReplyId } from "@/lib/server/replies";
import { extractLinks } from "@/lib/search/links";
import { answersChoices } from "@/lib/visuals/choices";
import { leaveToModel, skipForChat } from "@/lib/search/decide";
import { groundedSampling } from "@/lib/search/prompt";
import { deepResearch, planSearch, readLinks, webSearch, type SearchMode } from "@/lib/server/web-search";
import { ANSWER_MS, keepAlive, within } from "@/lib/server/keep-alive";
import { meterStream } from "@/lib/usage-meter";
import { modelMs } from "@/lib/accounts/allowance";
import { stripHint } from "@/lib/visuals/visuals";


interface ChatBody {
  model: string;
  messages: { role: string; content: Content }[];
  /**
   * NeuralGTR extension, not sent to the model server: "on" always searches the
   * web before answering, "auto" lets the model decide per message (`true` = "on"), "research"
   * runs deep research (several search rounds, a long cited report). In "auto" a request that
   * offers the `web_search` tool searches only when the model calls it; one without tools (a model
   * that can't call them) gets the search planner before the reply instead (docs/product/search.md).
   */
  web_search?: SearchMode | boolean;
  /** NeuralGTR extension: read the pages linked in the last user message first (default true). */
  read_links?: boolean;
  /** NeuralGTR extension: keep the reply going without the browser, followable by this id (lib/server/replies.ts). */
  reply_id?: string;
  [key: string]: unknown;
}

/**
 * An earlier turn for the search planner: its start (the topic) and its end, where a reply that
 * asks the user something puts its question, so a short answer to it reads as one.
 */
const clip = (t: string) => (t.length <= 400 ? t : `${t.slice(0, 120)} … ${t.slice(-280)}`);

const unreachable = () =>
  `Model server unreachable at ${MODEL_API_URLS.join(", ")}. Start it with \`uv run neuralgtr serve\` or \`scripts/serve/gguf.sh\`.`;

const callModel = (body: Omit<ChatBody, "web_search">, signal: AbortSignal) => chatCompletions(body, signal);

/**
 * Proxies chat requests to the model server's OpenAI-compatible endpoint and
 * streams the server-sent events straight back to the browser. With `web_search`,
 * the search layer runs first and its progress is sent as extra SSE events
 * (`data: {"neuralgtr": {"search": ...}}`) ahead of the model's stream. Links in the
 * message are read the same way (`links: true` in the progress events).
 */
export async function POST(request: Request) {
  // Accounts (docs/product/accounts.md#usage-and-limits): `required` turns guests away; everyone is held to the
  // usage allowance (model time on our models), the per-minute and concurrent-reply limits, signed-in users also to
  // their daily limit, and their requests and tokens are counted (counts only, never the messages). Each message
  // counts for whoever sent it. A model on the user's own provider key isn't held to the allowance or the daily
  // limit (their key pays), but the per-minute and concurrent limits still apply.
  const parsed = (await request.json().catch(() => null)) as ChatBody | null;
  if (!parsed || !Array.isArray(parsed.messages)) return Response.json({ error: "messages are required" }, { status: 400 });
  // A request that goes on after a tool result is a step of a reply already counted, not a new message
  // (a Code turn makes one per tool call): it has its own looser per-minute limit (STEP_PER_MINUTE).
  const step = parsed.messages.at(-1)?.role === "tool";
  const who = await gate(request, { count: true, hosted: !isExternalModel(parsed.model), step });
  if (who instanceof Response) return who;
  const { user, release } = who;
  try {
    return await withConnections(request, user, () => reply(request, parsed, who));
  } catch (e) {
    release();
    throw e;
  }
}

async function reply(request: Request, parsed: ChatBody, { user, release, charge, headers: limits }: Gate): Promise<Response> {
  const fail = (error: string, status: number, retryAfter?: string | null) => {
    release();
    // A provider's limit that says when to come back is passed on, so the browser waits that long and tries
    // again (retryWait in lib/chat/api-client.ts); without Retry-After a 429 is a quota and isn't retried.
    const limited = status === 429 && !!retryAfter;
    return Response.json({ error, ...(limited ? { rateLimit: true } : {}) }, { status, ...(retryAfter ? { headers: { "Retry-After": retryAfter } } : {}) });
  };
  const { web_search, read_links, reply_id, ...body } = parsed;
  // Our own models always stream and always report usage: the allowance charges what the final usage chunk says,
  // so a request that asked for neither must not get a reply for free.
  if (!isExternalModel(body.model)) {
    body.stream = true;
    body.stream_options = { ...(body.stream_options && typeof body.stream_options === "object" ? body.stream_options : {}), include_usage: true };
  }
  // Background replies (lib/server/replies.ts): with a reply id the reply runs to the end here
  // whatever the browser does, and only the stop button (DELETE /api/chat/replies/[id]) ends it.
  const replyId = validReplyId(reply_id) ? reply_id : null;
  const stopper = new AbortController();
  const signal = replyId ? stopper.signal : request.signal;
  const owner = user?.id ?? null;
  const respond = (stream: ReadableStream<Uint8Array>, type = "text/event-stream") => {
    const headers = { "Content-Type": type, "Cache-Control": "no-cache, no-transform", ...limits };
    if (replyId && startReply(replyId, owner, stream, stopper)) return new Response(follow(replyId, owner), { headers });
    return new Response(stream, { headers });
  };
  if (user) await recordRequest(user.id, String(body.model ?? ""));
  // The streaming slot is freed when the reply ends, fails or the browser goes away. A reply that
  // falls into a loop is ended there (lib/chat/loop-guard.ts).
  const meter = (stream: ReadableStream<Uint8Array>) =>
    meterStream(stopLoops(stream), (u) => {
      release();
      if (!u) return;
      // The usage allowance counts model time, not messages (lib/accounts/allowance.ts).
      charge(modelMs(u));
      if (user) recordTokens(user.id, String(body.model ?? ""), u.prompt_tokens, u.completion_tokens).catch(console.error);
    });
  // Hosting channels whose terms require it set NEURALGTR_CONTENT_POLICY (docs/operations/hosting.md); unset locally.
  // Only for the models this deployment hosts: the user's own keys and local models follow their own rules.
  body.messages = applyPolicy(body.messages, policyFor(CONTENT_POLICY, isExternalModel(body.model)));
  const last = body.messages.at(-1);
  // Attached documents come first in the message, then what the user typed (lib/chat/attachment-text.ts).
  const { files, typed } = splitMessage(last ? textOf(last.content) : "");
  // A team's managed policy that turns web_search off stops the server's own searching too (desktop app,
  // docs/product/desktop.md#managed-policy).
  const searchOff = toolOff(readPolicy(process.env.NEURALGTR_MANAGED_POLICY), "web_search");
  const asked: SearchMode | null = searchOff
    ? null
    : web_search === true || web_search === "on" ? "on" : web_search === "auto" || web_search === "research" ? web_search : null;
  // A chat with attached documents is about them, and so is a message about the chat itself
  // ("that's not what the .txt says"): Auto doesn't search unless asked for the web outright
  // (On and Research still do). Earlier messages count: a follow-up rarely re-attaches the file.
  const hasDocuments = !!files || body.messages.some((m) => textOf(m.content).includes("<attachment name="));
  // A pick from the question in GTR's last reply (lib/visuals/choices.ts) answers it; it is not a lookup.
  const lastReply = body.messages.findLast((m) => m.role === "assistant");
  const picked = last?.role === "user" && !!lastReply && answersChoices(typed, textOf(lastReply.content ?? ""));
  // A model with the web_search tool decides for itself, unless the rules are sure (lib/search/decide.ts).
  const today = new Date().toISOString().slice(0, 10);
  // Decisions and links come from the user's own words, not from a reply they quoted (lib/chat/side-question.ts).
  const own = ownWords(typed);
  const mode = asked === "auto" && (leaveToModel(body.tools, own, today) || skipForChat(own, hasDocuments) || picked) ? null : asked;
  // Links the user typed are read instead of searching (they named the source); deep research still
  // searches. Links inside attached files are content, never fetched.
  const links = last?.role === "user" && read_links !== false && mode !== "research" ? extractLinks(own) : [];

  const encoder = new TextEncoder();
  if ((!mode && !links.length) || last?.role !== "user") {
    // null: the model server couldn't be reached.
    const pending = callModel(body, signal).catch(() => null);
    // A streamed reply that hasn't started by ANSWER_MS (a GPU waking up) is answered now and kept open with pings
    // until the model answers (lib/server/keep-alive.ts); its errors then come as an event, like the search path's.
    const first = body.stream === true ? await within(pending, ANSWER_MS) : { value: await pending };
    if (first) {
      const upstream = first.value;
      if (!upstream) return fail(unreachable(), 502);
      if (!upstream.ok || !upstream.body) {
        return fail(await upstream.text(), upstream.status || 502, upstream.headers.get("Retry-After"));
      }
      return respond(keepAlive(meter(upstream.body)), upstream.headers.get("Content-Type") ?? "text/event-stream");
    }
    const late = new ReadableStream<Uint8Array>({
      async start(controller) {
        const upstream = await pending;
        try {
          if (!upstream || !upstream.ok || !upstream.body) {
            release();
            const error = !upstream ? unreachable() : (await upstream.text()) || `Model server returned ${upstream.status}`;
            if (!signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error })}\n\n`));
            return controller.close();
          }
          const reader = meter(upstream.body).getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
          controller.close();
        } catch {
          // Client went away mid-stream.
          try {
            controller.close();
          } catch {}
        }
      },
      cancel: release,
    });
    return respond(keepAlive(late));
  }

  // Messages the user sends while it searches join this reply (POST /api/chat/replies/[id], lib/server/replies.ts):
  // the search takes them between steps, and they are added after the grounded message for the model to answer.
  const steering = replyId ? openSteering(replyId, owner) : null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      const steers: string[] = [];
      const steer = () => {
        const came = steering?.take() ?? [];
        steers.push(...came);
        return came;
      };
      try {
        // Earlier turns help the query writer resolve "he", "that", etc.; the user's date and
        // location (from the system prompt, lib/chat/context.ts) resolve "today", "near me", "weather".
        const facts = localityFacts(textOf(body.messages.find((m) => m.role === "system")?.content ?? ""));
        const turns = body.messages
          .slice(0, -1)
          .filter((m) => m.role !== "system")
          .slice(-2)
          .map((m) => `${m.role}: ${clip(textOf(m.content))}`)
          .join("\n");
        const context = [facts, turns].filter(Boolean).join("\n");
        try {
          const progress = (info: unknown) => send({ neuralgtr: { search: info } });
          // Format hints (lib/visuals/visuals.ts) are for the model, not the search query writer.
          const question = stripHint(typed);
          if (mode !== "auto" && !links.length) progress({ status: "searching", research: mode === "research" });
          let result = null;
          if (links.length) {
            // Pages get about half the context (16K characters at most).
            const ctx = (await modelContext(body.model)) ?? 32_768;
            result = await readLinks(question, links, Math.min(16_000, ctx * 2), signal, progress);
          } else if (mode === "research") {
            // Excerpts get about half the context (16K characters at most).
            const ctx = (await modelContext(body.model)) ?? 32_768;
            result = await deepResearch(question, context, body.model, Math.min(16_000, ctx * 2), signal, progress, steer);
          } else if (mode) {
            const queries = await planSearch(mode, question, context, body.model, signal);
            if (queries) result = await webSearch(question, queries, signal, progress, steer);
          }
          if (result) {
            progress(result.info);
            body.messages = [...body.messages.slice(0, -1), { ...last, content: withText(last.content, joinMessage(files, result.content)) }];
            // Grounded replies copy facts from the sources: no DRY penalty, low temperature.
            if (result.info.sources?.length) Object.assign(body, groundedSampling(body.temperature));
          }
        } catch (e) {
          if (signal.aborted) return controller.close();
          // Search (or reading the links) failed: say so, then answer without it.
          send({ neuralgtr: { search: { status: "failed", ...(links.length ? { links: true } : {}), error: e instanceof Error ? e.message : String(e) } } });
        }
        // Every message sent while it searched, in order, as the user's next words before the reply.
        steers.push(...(steering?.close() ?? []));
        if (steers.length) body.messages = [...body.messages, ...steers.map((content) => ({ role: "user" as const, content }))];
        let upstream: Response;
        try {
          upstream = await callModel(body, signal);
        } catch {
          if (!signal.aborted) send({ error: unreachable() });
          return controller.close();
        }
        if (!upstream.ok || !upstream.body) {
          send({ error: (await upstream.text()) || `Model server returned ${upstream.status}` });
          return controller.close();
        }
        const reader = meter(upstream.body).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        controller.close();
      } catch {
        // Client went away mid-stream.
        try {
          controller.close();
        } catch {}
      } finally {
        steering?.close();
        release();
      }
    },
    cancel: release,
  });
  return respond(keepAlive(stream));
}
