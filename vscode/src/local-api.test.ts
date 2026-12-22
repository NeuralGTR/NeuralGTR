/** VS Code's chats through the local API (src/local-api.ts), against a real HTTP server that answers as the API does. */
import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { chat, limits, listModels, toBody, toMessages, tokensOf, type Api, type ChatRequest } from "./local-api";

const KEY = "ngtr-local-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const open: http.Server[] = [];
afterEach(() => {
  for (const s of open.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void): Promise<Api> {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += String(c);
    if (req.headers.authorization !== `Bearer ${KEY}`) return void res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "no" } }));
    handler(req, res, body);
  });
  open.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: KEY };
}

const event = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;
const ask = (o: Partial<ChatRequest> = {}): ChatRequest => ({ model: { id: "m", vision: false }, messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }], tools: [], required: false, ...o });
const READ = { name: "read_file", description: "Reads a file", schema: { type: "object", properties: { path: { type: "string" }, line: { type: "integer" } }, required: ["path"] } };

async function run(api: Api, r: ChatRequest, signal = new AbortController().signal) {
  const got = { text: [] as string[], calls: [] as { id: string; name: string; input: object }[] };
  await chat(api, r, { text: (t) => got.text.push(t), call: (id, name, input) => got.calls.push({ id, name, input }) }, signal);
  return got;
}

describe("the models offered", () => {
  it("lists the ones that chat, with their context and whether they read images", async () => {
    const api = await serve((_req, res) =>
      res.end(
        JSON.stringify({
          data: [
            { id: "chat", context_length: 32768, architecture: { input_modalities: ["text", "image"] }, endpoints: ["/v1/chat/completions"] },
            { id: "embed", context_length: 512, endpoints: ["/v1/embeddings"] },
          ],
        }),
      ),
    );
    const models = await listModels(api);
    expect(models).toEqual([{ id: "chat", context: 32768, vision: true, endpoints: ["/v1/chat/completions"] }]);
    expect(limits(models[0])).toEqual({ input: 24576, output: 8192 });
    expect(limits({ id: "x" })).toEqual({ input: 6144, output: 2048 });
  });

  it("says apart an API that is off, a refused key and an odd answer", async () => {
    const api = await serve((_req, res) => res.writeHead(500).end("oops"));
    await expect(listModels({ ...api, key: "wrong" })).rejects.toMatchObject({ why: "key" });
    await expect(listModels(api)).rejects.toMatchObject({ why: "other", message: "HTTP 500" });
    const page = await serve((_req, res) => res.end("<html>"));
    await expect(listModels(page)).rejects.toMatchObject({ why: "other" });
    const off = open.pop()!;
    await new Promise((r) => off.close(r));
    await expect(listModels(page)).rejects.toMatchObject({ why: "down" });
  });
});

describe("a chat as the API's request", () => {
  it("keeps the order of calls and results, and sends a tool's picture after its text", () => {
    const image = { type: "image", mime: "image/png", data: new Uint8Array([1, 2, 3]) } as const;
    const messages = [
      { role: "system", parts: [{ type: "text", text: "Be brief." }] },
      { role: "user", parts: [{ type: "text", text: "look" }, image] },
      { role: "assistant", parts: [{ type: "text", text: "Reading." }, { type: "call", id: "c1", name: "read_file", input: { path: "a" } }] },
      { role: "user", parts: [{ type: "result", id: "c1", parts: [{ type: "text", text: "body" }, image] }, { type: "text", text: "go on" }] },
      { role: "assistant", parts: [] },
    ] satisfies ChatRequest["messages"];
    const url = { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } };
    expect(toMessages(messages, true)).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: [{ type: "text", text: "look" }, url] },
      { role: "assistant", content: "Reading.", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }] },
      { role: "tool", tool_call_id: "c1", content: "body" },
      { role: "user", content: [{ type: "text", text: "go on" }, url] },
    ]);
    // A model that doesn't read images is never sent one.
    expect(JSON.stringify(toMessages(messages, false))).not.toContain("image_url");
  });

  it("sends the tools and whether one must be called, and only the settings the API takes", () => {
    expect(toBody(ask({ tools: [READ], required: true, options: { temperature: 0, model: "other", stream: false, secret: 1 } }))).toMatchObject({
      model: "m",
      stream: true,
      temperature: 0,
      tools: [{ type: "function", function: { name: "read_file", parameters: READ.schema } }],
      tool_choice: "required",
    });
    expect(toBody(ask({ options: { secret: 1 } }))).toEqual({ model: "m", stream: true, messages: [{ role: "user", content: "hi" }] });
  });

  it("counts a message's tokens, pictures and tool results included", () => {
    expect(tokensOf([{ type: "text", text: "12345678" }])).toBe(2);
    expect(tokensOf([{ type: "result", id: "c", parts: [{ type: "text", text: "1234" }, { type: "image", mime: "image/png", data: new Uint8Array() }] }])).toBe(1025);
  });
});

describe("the reply", () => {
  it("streams the text as it comes, exactly as written and without the thinking", async () => {
    let more = () => {};
    const api = await serve((_req, res) => {
      res.write(event({ reasoning_content: "hmm" }) + event({ content: "one \u2014 " }));
      more = () => res.end(event({ content: "two" }) + event({}, "stop") + "data: [DONE]\n\n");
    });
    const text: string[] = [];
    // The rest is only sent once the first piece has arrived, so this ends only if it really streams.
    await chat(api, ask(), { text: (t) => (text.push(t), more()), call: () => {} }, new AbortController().signal);
    expect(text.join("")).toBe("one \u2014 two");
  });

  it("puts a tool call together from its pieces and repairs a common slip", async () => {
    const api = await serve((_req, res, body) => {
      expect(JSON.parse(body).tool_choice).toBe("auto");
      res.end(
        event({ tool_calls: [{ index: 0, id: "c1", function: { name: "read_file", arguments: '{"path":"a.ts",' } }] }) +
          event({ tool_calls: [{ index: 0, function: { arguments: '"line":"12"}' } }] }) +
          event({ tool_calls: [{ index: 1, id: "c2", function: { name: "read_file", arguments: "{broken" } }] }) +
          event({}, "tool_calls"),
      );
    });
    expect((await run(api, ask({ tools: [READ] }))).calls).toEqual([
      { id: "c1", name: "read_file", input: { path: "a.ts", line: 12 } },
      { id: "c2", name: "read_file", input: {} },
    ]);
  });

  it("ends the request when it is cancelled, so the model stops", async () => {
    let closed = () => {};
    const ended = new Promise<void>((r) => (closed = r));
    const api = await serve((_req, res) => {
      res.on("close", closed);
      res.write(event({ content: "one" }));
    });
    const ac = new AbortController();
    await expect(chat(api, ask(), { text: () => ac.abort(), call: () => {} }, ac.signal)).rejects.toThrow();
    await ended;
  });

  it.each([
    ["the server's own words", (res: http.ServerResponse) => res.writeHead(400).end(JSON.stringify({ error: { message: "The model doesn't fit in memory." } })), { why: "other", message: "The model doesn't fit in memory." }],
    ["an error in the middle", (res: http.ServerResponse) => res.end(event({ content: "a" }) + `data: ${JSON.stringify({ error: { message: "context full" } })}\n\n`), { why: "other", message: "context full" }],
    ["a connection that breaks", (res: http.ServerResponse) => res.write(event({ content: "a" }), () => setTimeout(() => res.destroy(), 20)), { why: "cut" }],
  ])("fails with %s", async (_what, answer, want) => {
    const api = await serve((_req, res) => void answer(res));
    await expect(run(api, ask())).rejects.toMatchObject(want);
  });
});
