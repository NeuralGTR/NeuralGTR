import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/relay/[room]/route";

import { resetRateLimitsForTests } from "./accounts/http";
import { FRAMES_PER_MINUTE } from "./relay";

const ROOM = "abcdefghijklmnopqrstuv";
const ctx = (room = ROOM) => ({ params: Promise.resolve({ room }) });
const url = (as: string, room = ROOM) => `http://relay.test/api/relay/${room}?as=${as}`;

/** Opens a listener and collects the frames it gets; `stop` ends it the way a closed tab does. */
async function listenAs(as: string) {
  const abort = new AbortController();
  const res = await GET(new Request(url(as), { signal: abort.signal }), ctx());
  const frames: string[] = [];
  let closed = false;
  if (res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) return void (closed = true);
        for (const line of dec.decode(value).split("\n")) if (line.startsWith("data: ")) frames.push(line.slice(6));
      }
    })();
  }
  return { res, frames, stop: () => abort.abort(), closed: () => closed };
}

const post = (as: string, frame: string, room = ROOM) => POST(new Request(url(as, room), { method: "POST", body: frame }), ctx(room));
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  vi.stubEnv("NEURALGTR_PHONE_RELAY", "on");
  resetRateLimitsForTests();
});
afterEach(() => vi.unstubAllEnvs());

describe("the phone relay", () => {
  it.each([
    ["the relay is off", () => (vi.stubEnv("NEURALGTR_PHONE_RELAY", ""), post("phone", "{}")), 404],
    ["the room isn't a room id", () => post("phone", "{}", "short"), 400],
    ["the side isn't desktop or phone", () => post("admin", "{}"), 400],
    ["nobody listens on the other side", () => post("phone", "{}"), 409],
  ])("refuses a frame when %s", async (_n, send, status) => {
    expect((await send()).status).toBe(status);
  });

  it("passes frames to the other side only, and a reload replaces the old listener", async () => {
    const desktop = await listenAs("desktop");
    const phone = await listenAs("phone");
    expect(desktop.res.headers.get("content-type")).toBe("text/event-stream");
    expect((await post("phone", '{"t":"join"}')).status).toBe(204);
    expect((await post("desktop", '{"t":"open"}')).status).toBe(204);
    await tick();
    expect(desktop.frames).toEqual(['{"t":"join"}']);
    expect(phone.frames).toEqual(['{"t":"open"}']);

    const again = await listenAs("phone");
    await tick();
    expect(phone.closed()).toBe(true);
    await post("desktop", '{"n":2}');
    await tick();
    expect(again.frames).toEqual(['{"n":2}']);

    again.stop();
    desktop.stop();
    await tick();
    expect((await post("desktop", "{}")).status).toBe(409);
  });

  it("refuses frames that are too big, span lines, or come too often", async () => {
    const desktop = await listenAs("desktop");
    expect((await post("phone", "x".repeat(600 * 1024))).status).toBe(413);
    expect((await post("phone", '{"a":1}\n\ndata: {"forged":1}')).status).toBe(400);
    for (let i = 0; i < FRAMES_PER_MINUTE; i++) await post("phone", "{}");
    expect((await post("phone", "{}")).status).toBe(429);
    desktop.stop();
  });
});
