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
