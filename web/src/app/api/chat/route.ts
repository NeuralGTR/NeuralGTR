import { MODEL_API_URL } from "@/lib/server/config";
import { planSearch, webSearch, type SearchMode } from "@/lib/server/web-search";

type Part = { type: string; text?: string; [key: string]: unknown };
type Content = string | Part[];

interface ChatBody {
  model: string;
  messages: { role: string; content: Content }[];
  /**
   * NeuralGTR extension, not sent to the model server: "on" always searches the
   * web before answering, "auto" lets GTR decide per message (`true` = "on").
   */
  web_search?: SearchMode | boolean;
  [key: string]: unknown;
}

/** The text of a message (image parts dropped). */
const textOf = (c: Content) => (typeof c === "string" ? c : c.map((p) => (p.type === "text" ? (p.text ?? "") : "")).join(""));
/** The same content with its text replaced (image parts kept). */
const withText = (c: Content, text: string): Content =>
  typeof c === "string" ? text : [...c.filter((p) => p.type !== "text"), { type: "text", text }];

const unreachable = () =>
  `Model server unreachable at ${MODEL_API_URL}. Start it with \`uv run neuralgtr serve\`.`;

function callModel(body: Omit<ChatBody, "web_search">, signal: AbortSignal) {
  return fetch(`${MODEL_API_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Proxies chat requests to the model server's OpenAI-compatible endpoint and
 * streams the server-sent events straight back to the browser. With `web_search`,
 * the search layer runs first and its progress is sent as extra SSE events
 * (`data: {"neuralgtr": {"search": ...}}`) ahead of the model's stream.
 */
export async function POST(request: Request) {
  const { web_search, ...body } = (await request.json()) as ChatBody;
  const last = body.messages.at(-1);
  const mode: SearchMode | null = web_search === true || web_search === "on" ? "on" : web_search === "auto" ? "auto" : null;

  if (!mode || last?.role !== "user") {
    let upstream: Response;
    try {
      upstream = await callModel(body, request.signal);
    } catch {
      return Response.json({ error: unreachable() }, { status: 502 });
    }
    if (!upstream.ok || !upstream.body) {
      return Response.json({ error: await upstream.text() }, { status: upstream.status || 502 });
    }
    return new Response(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") ?? "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  const encoder = new TextEncoder();
  const signal = request.signal;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        // Earlier turns help the query writer resolve "he", "that", etc.
        const context = body.messages
          .slice(0, -1)
          .filter((m) => m.role !== "system")
          .slice(-2)
          .map((m) => `${m.role}: ${textOf(m.content).slice(0, 300)}`)
          .join("\n");
        try {
          if (mode === "on") send({ neuralgtr: { search: { status: "searching" } } });
          const question = textOf(last.content);
          const queries = await planSearch(mode, question, context, body.model, signal);
          if (queries) {
            const result = await webSearch(question, queries, signal, (info) => send({ neuralgtr: { search: info } }));
            send({ neuralgtr: { search: result.info } });
            body.messages = [...body.messages.slice(0, -1), { ...last, content: withText(last.content, result.content) }];
          }
        } catch (e) {
          if (signal.aborted) return controller.close();
          // Search failed: say so, then answer without it.
          send({ neuralgtr: { search: { status: "failed", error: e instanceof Error ? e.message : String(e) } } });
        }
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
        const reader = upstream.body.getReader();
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
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}
