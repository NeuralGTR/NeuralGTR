import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/chat/route";
import { readReply } from "@/lib/chat/sse";
import { resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";

const sse = (...texts: string[]) =>
  new Response(
    texts.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] })}\n\n`).join("") + "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } },
  );

/** The model server answers when the test says so (a GPU waking up from zero); `called` once the route asked it. */
function slowModel() {
  let answer!: (res: Response) => void;
  let called!: () => void;
  const asked = new Promise<void>((resolve) => (called = resolve));
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request) => {
      // The model list (which server has which model) answers at once; only the reply waits.
      if (!String(input instanceof Request ? input.url : input).endsWith("/chat/completions")) return Promise.resolve(Response.json({ data: [] }));
      called();
      return new Promise<Response>((resolve) => (answer = resolve));
    }),
  );
  return { asked, answer: (res: Response) => answer(res) };
}

/**
 * The proxy-length waits (15 s and more) wait for `pass()` instead of the clock; shorter timers (the database's) run
 * as usual, which vi.useFakeTimers would stop.
 */
function longWaits() {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const waiting = new Map<object, () => void>();
  vi.stubGlobal("setTimeout", (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    if ((ms ?? 0) < 15_000) return realSet(fn, ms, ...args);
    const handle = {};
    waiting.set(handle, () => fn(...args));
    return handle;
  });
  vi.stubGlobal("clearTimeout", (handle: unknown) => {
    if (handle && typeof handle === "object" && waiting.delete(handle)) return;
    realClear(handle as ReturnType<typeof setTimeout>);
  });
  const settle = () => new Promise((resolve) => realSet(resolve, 5));
  return {
    /** Every long wait running now ends, as if its time had passed. */
    pass: async () => {
      await settle();
      const due = [...waiting.values()];
      waiting.clear();
      due.forEach((fn) => fn());
      await settle();
    },
  };
}

const ask = () =>
  POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "test-model", stream: true, messages: [{ role: "user", content: "Hi" }] }),
    }),
  );

async function readAll(res: Response): Promise<{ text: string; raw: string }> {
  const raw = await res.clone().text();
  const text: string[] = [];
  await readReply(res.body as ReadableStream<Uint8Array<ArrayBuffer>>, { onDelta: (t) => text.push(t), onFinish: () => {} });
  return { text: text.join(""), raw };
}

describe("chat replies behind a proxy with an idle limit (Heroku: no byte in 30 s)", () => {
  beforeEach(async () => {
    await resetDatabaseForTests();
    resetRateLimitsForTests();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("answers within 20 s while the model is still starting, and the reply arrives in the stream", async () => {
    const clock = longWaits();
    const model = slowModel();
    const pending = ask();
    await model.asked;
    await clock.pass(); // 20 s: the route answers without the model
    const res = await pending;
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    await clock.pass(); // 15 s of quiet: a ping
    await clock.pass(); // and another
    model.answer(sse("Hello", " there"));
    const { text, raw } = await readAll(res);
    expect(text).toBe("Hello there");
    // A ping the moment the route answers, then one per 15 s of quiet. Heroku's router ends a request that has sent no
    // byte by 30 s, headers or not, and the first quiet ping would only come at 35 s: a desktop chat on a waking GPU got
    // Heroku's error page as its reply.
    expect(raw.startsWith(": waiting\n\n: waiting\n\n: waiting\n\ndata:")).toBe(true);
  });

  it("sends a model error that comes after the answer started as an error event", async () => {
    const clock = longWaits();
    const model = slowModel();
    const pending = ask();
    await model.asked;
    await clock.pass();
    const res = await pending;
    expect(res.status).toBe(200);
    model.answer(new Response("GPU out of memory", { status: 503 }));
    await expect(readAll(res)).rejects.toThrow("GPU out of memory");
  });

  it("keeps the model's own status when it answers in time", async () => {
    longWaits();
    const model = slowModel();
    const pending = ask();
    await model.asked;
    model.answer(new Response(JSON.stringify({ error: "busy" }), { status: 503 }));
    const res = await pending;
    expect(res.status).toBe(503);
  });
});
