// Stands in for llama-server and MLX's server in local-runner.test.ts: answers /health once it has "loaded", and other
// requests with what it was sent (the model, the path, its key), in two parts. `node fake-engine.mjs <port> [crash]`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, mode, kept] = process.argv.slice(2);
/** What the first slot read last, and everything that was done, in order. */
let slot = "";
const did = [];
if (mode === "crash") {
  console.error("unknown model architecture: 'future'");
  process.exit(1);
}
let adapters;
const readyAt = Date.now() + 100;
createServer(async (req, res) => {
  if (req.url === "/health") return res.writeHead(Date.now() > readyAt ? 200 : 503).end("{}");
  const auth = req.headers.authorization === `Bearer ${process.env.LLAMA_API_KEY}`;
  const json = (v, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
  if (req.url === "/props") return json({ voices: auth ? ["af_heart", "bm_george"] : [] });
  const parts = [];
  for await (const part of req) parts.push(part);
  // Speech models answer as llama-server does, saying back what they were asked.
  if (req.url === "/v1/audio/transcriptions") {
    const form = await new Response(Buffer.concat(parts), { headers: { "content-type": req.headers["content-type"] } }).formData();
    if (form.get("response_format") !== "json") return json({ error: { message: "Only 'json' response_format is supported for transcription" } }, 400);
    return json({ text: ` ${await form.get("file").text()} (${form.get("language") ?? "any"}, ${auth}) ` });
  }
  const asked = JSON.parse(Buffer.concat(parts).toString());
  const action = /^\/slots\/0\?action=(save|restore)$/.exec(req.url)?.[1];
  if (action) {
    const file = `${kept}/${asked.filename}`;
    did.push(action);
    if (action === "save") {
      await new Promise((r) => setTimeout(r, 50));
      writeFileSync(file, slot);
      writeFileSync(`${file}.more`, "");
    } else if (!existsSync(file) || readFileSync(file, "utf8") === "damaged") return json({}, 400);
    return json({});
  }
  if (req.url === "/did") return json(did);
  if (kept && req.url === "/v1/chat/completions") {
    did.push(`read ${asked.messages[0].content}${"keep_read" in asked ? " (marked)" : ""}`);
    slot = JSON.stringify(asked.messages);
    await new Promise((r) => setTimeout(r, 50));
  }
  if (req.url === "/lora-adapters") return json({}, (adapters = asked)[0].scale > 2 ? 400 : 200);
  if (req.url === "/v1/audio/speech") return res.writeHead(200, { "content-type": "audio/wav" }).end(`RIFF${JSON.stringify({ ...asked, auth })}`);
  if (req.url === "/v1/systemone") {
    const answers = Object.fromEntries(Object.entries(asked.questions).map(([id, q]) => [id, q.type === "noul" ? { type: "noul", noul: 0.9 } : { type: q.type, asked: q.criteria }]));
    return json({ model: asked.model, answers });
  }
  // An OpenAI-style chat request, as MLX's server answers one: it says back the request it got, whole or streamed.
  if (req.url === "/v1/chat/completions" && Array.isArray(asked.messages)) {
    const said = JSON.stringify({ model: asked.model, messages: asked.messages, tools: asked.tools, max_tokens: asked.max_tokens, auth: req.headers.authorization === `Bearer ${process.env.LLAMA_API_KEY}` });
    const usage = { prompt_tokens: asked.messages.length * 10, completion_tokens: 3 };
    if (asked.tools?.length && asked.tool_choice === "required") {
      const call = { id: "call_1", type: "function", function: { name: asked.tools[0].function.name, arguments: '{"q":"x"}' } };
      if (!asked.stream) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "", tool_calls: [call] }, finish_reason: "tool_calls" }], usage }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: call.function.name, arguments: "" } }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: call.function.arguments } }] }, finish_reason: "tool_calls" }] })}\n\n`);
      return res.end(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
    }
    if (asked.max_tokens === -1) return res.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "max_tokens must be positive" } }));
    if (!asked.stream) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: said }, finish_reason: "stop" }], usage }));
    res.writeHead(200, { "content-type": "text/event-stream" });
    // Split mid-line, as a network can.
    const text = [said.slice(0, 10), said.slice(10)].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join("");
    res.write(text.slice(0, 25));
    res.write(text.slice(25));
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "length" }] })}\n\n`);
    return res.end(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(`data: ${JSON.stringify({ model: asked.model, path: req.url, pid: process.pid, adapters, auth: req.headers.authorization === `Bearer ${process.env.LLAMA_API_KEY}` })}\n\n`);
  if (asked.hang) return req.socket.on("close", () => console.log("reader left"));
  res.end("data: [DONE]\n\n");
}).listen(Number(port), "127.0.0.1");
