// A made-up OpenAI-compatible server. What it does is written in the user's own last message:
//   say 200            that many words, one every 5 ms (say 200 slowly: every 60; say 200 held: its end comes only with `finish()`)
//   tool NAME {json}   calls that tool; with several lines (or ⏎), one call after another, then some words
//   write TEXT         just that text (⏎ is a new line)
//   half | garbage | hang | silent | empty | limit | broke | full    how it fails: cut off half way, nonsense, stops after some words, never
//                      answers, says nothing, 429, 500, "too long for the model". `once` beside it: the next try works.
import http from "node:http";

const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p.text ?? "").join("\n") : "");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export async function startProvider(port = 0) {
  const asked = [], open = new Set(), tries = new Map(), held = [];
  let offline = false;
  const server = http.createServer(async (q, s) => {
    if (offline) return q.socket.destroy();
    let body = "";
    for await (const part of q) body += part;
    if (q.url.endsWith("/models")) return s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "made-up-1", object: "model", context_length: 128000 }, { id: "made-up-2", object: "model" }] }));
    if (!q.url.endsWith("/chat/completions")) return s.writeHead(404).end("{}");
    const ask = JSON.parse(body);
    const users = ask.messages.filter((m) => m.role === "user");
    // A title and the like are asked for without tools and in a few words.
    const last = users.map((m) => text(m.content)).findLast((t) => /(^|\n)\s*(say|write|tool|half|garbage|hang|silent|empty|limit|broke|full)\b/.test(t)) ?? "say 5";
    const at = ask.messages.findLastIndex((m) => m.role === "user" && text(m.content).includes(last));
    const rounds = ask.messages.slice(at + 1).filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
    asked.push({ model: ask.model, stream: !!ask.stream, tools: (ask.tools ?? []).map((t) => t.function.name), last, rounds, messages: ask.messages.length, size: body.length, results: ask.messages.filter((m) => m.role === "tool").map((m) => text(m.content)) });
    const id = "made-up-" + asked.length;
    const usage = { prompt_tokens: Math.ceil(body.length / 4), completion_tokens: 50, total_tokens: Math.ceil(body.length / 4) + 50 };
    if (!ask.stream) return s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Made-up words" } }], usage }));
    const how = /(^|\n)\s*(half|garbage|hang|silent|empty|limit|broke|full)\b( once)?/.exec(last);
    const tried = (tries.get(last) ?? 0) + 1;
    tries.set(last, tried);
    const fails = how && !(how[3] && tried > 1) ? how[2] : "";
    if (fails === "silent") return void (open.add(s), s.on("close", () => open.delete(s)));
    if (fails === "limit") return s.writeHead(429, { "content-type": "application/json", "retry-after": "1" }).end(JSON.stringify({ error: { message: "Rate limit reached for made-up-1", type: "rate_limit_error", code: "rate_limit_exceeded" } }));
    if (fails === "broke") return s.writeHead(500, { "content-type": "text/html" }).end("<html>oops</html>");
    if (fails === "full") return s.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "This model's maximum context length is 8192 tokens. However, your messages resulted in 90000 tokens.", type: "invalid_request_error", code: "context_length_exceeded" } }));
    s.writeHead(200, { "content-type": "text/event-stream" });
    open.add(s);
    s.on("close", () => open.delete(s));
    const send = (delta, finish_reason = null, more = {}) => s.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: ask.model, choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`);
    const end = (why) => (send({}, why), s.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", choices: [], usage })}\n\n`), s.end("data: [DONE]\n\n"));
    send({ role: "assistant", content: "" });
    const calls = [...last.replaceAll("⏎", "\n").matchAll(/(?:^|\n)\s*tool (\w+) (\{.*\})/g)];
    if (rounds < calls.length) {
      const [, name, args] = calls[rounds];
      send({ tool_calls: [{ index: 0, id: `call-${asked.length}`, type: "function", function: { name, arguments: "" } }] });
      for (let i = 0; i < args.length; i += 40) send({ tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + 40) } }] });
      return end("tool_calls");
    }
    if (fails === "empty") return end("stop");
    if (fails === "garbage") {
      s.write("data: {not json\n\n: \u0000\u0001\n\ndata: {\"choices\":null}\n\ndata: []\n\ndata: {\"choices\":[{\"delta\":{\"content\":7}}]}\n\n\n<html>");
      return s.end("�".repeat(500));
    }
    const given = /(?:^|\n)\s*write ([^\n]*)/.exec(last)?.[1].replaceAll("⏎", "\n");
    for (let i = 0; given && i < given.length && !s.destroyed; i += 16) {
      send({ content: given.slice(i, i + 16) });
      await wait(2);
    }
    if (given) return end("stop");
    const [, count = "12", slowly] = /say (\d+)( slowly)?/.exec(last) ?? [];
    for (let i = 1; i <= Number(count) && !s.destroyed; i++) {
      // Each line has a word of its own: the app stops a reply whose lines differ only in their numbers (web/src/lib/chat/loop-guard.ts).
      const own = [...String(i / 12)].map((d) => "abcdefghij"[d]).join("").repeat(3);
      send({ content: `word${i}${i % 12 ? " " : ` ${own}.\n\n`}` });
      await wait(slowly ? 60 : 5);
      if (i === 6 && fails === "half") return s.destroy();
      if (i === 6 && fails === "hang") return;
    }
    if (/say \d+ held/.test(last)) await new Promise((done) => held.push(done));
    end("stop");
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    asked, open,
    /** Ends the replies that are held. */
    finish: () => held.splice(0).forEach((done) => done()),
    offline: (is) => ((offline = is), is && server.closeAllConnections()),
    stop: () => (server.closeAllConnections(), server.close()),
  };
}
