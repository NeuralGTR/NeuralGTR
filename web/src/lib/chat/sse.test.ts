import { describe, expect, it } from "vitest";

import { newProgress, readReply } from "./sse";

/** A model server's stream of these text pieces. */
function body(pieces: string[]): ReadableStream<Uint8Array<ArrayBuffer>> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const content of pieces) c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`));
      c.enqueue(enc.encode("data: [DONE]\n\n"));
      c.close();
    },
  });
}

async function read(pieces: string[], verbatim = false, progress = newProgress()): Promise<string> {
  let text = "";
  await readReply(body(pieces), { onDelta: (t) => (text += t), onFinish: () => {}, verbatim }, undefined, progress);
  return text;
}

describe("em dashes in a streamed reply", () => {
  it("are rewritten across pieces, and nothing at the end is lost", async () => {
    expect(await read(["Fast ", "—", " and free", " —"])).toBe("Fast, and free —");
  });

  it("stay in text that must be exact", async () => {
    expect(await read(["Fast ", "— and free"], true)).toBe("Fast — and free");
  });

  it("keep their place when a dropped reply is read on", async () => {
    const progress = newProgress();
    const first = await read(["```js\n// a"], false, progress);
    expect(first + (await read([" — b\n```\nDone — ok"], false, progress))).toBe("```js\n// a — b\n```\nDone, ok");
  });
});

describe("a stream that breaks off or isn't one", () => {
  /** Reads these events as they are; what came and what was said. */
  async function events(...sent: string[]): Promise<{ text: string; error: string }> {
    let text = "";
    const stream = new Response(sent.map((e) => `data: ${e}\n\n`).join("")).body!;
    const error = await readReply(stream, { onDelta: (t) => (text += t), onFinish: () => {} }).then(
      () => "",
      (e: Error) => e.message,
    );
    return { text, error };
  }
  const word = (content: unknown) => JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] });

  it("keeps what came and says that the connection dropped", async () => {
    expect(await events(word("Half"), '{"neuralgtr":{"cut":true}}')).toEqual({ text: "Half", error: "The connection dropped mid-reply." });
  });

  it("says so in words when the server sends no JSON", async () => {
    for (const bad of ["{oops", "<html>", "null", "7"]) expect((await events(bad)).error).toMatch(/isn't a reply/);
  });

  it("reads past a chunk without words in it", async () => {
    expect(await events(word(null), '{"choices":[{"finish_reason":null}]}', '{"choices":null}', word("ok"))).toEqual({ text: "ok", error: "" });
  });
});

describe("a local model reading the prompt", () => {
  it("reports how much of the part it hadn't read yet is done", async () => {
    const enc = new TextEncoder();
    const chunk = (processed: number) => enc.encode(`data: ${JSON.stringify({ choices: [{ delta: {} }], prompt_progress: { total: 1000, cache: 600, processed, time_ms: 1 } })}\n\n`);
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(c) {
        for (const n of [600, 800, 1000]) c.enqueue(chunk(n));
        c.close();
      },
    });
    const seen: unknown[] = [];
    await readReply(stream, { onDelta: () => {}, onFinish: () => {}, onProgress: (r) => seen.push(r) }).catch(() => undefined);
    expect(seen).toEqual([{ done: 0, total: 400 }, { done: 200, total: 400 }, { done: 400, total: 400 }]);
  });
});
