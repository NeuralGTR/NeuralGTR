// Stands in for llama-server in local-runner.test.ts: answers /health once it has "loaded", and chat requests with what
// it was sent (the model, the path, its key), in two parts. `node fake-engine.mjs <port> [crash]`.
import { createServer } from "node:http";

const [port, mode] = process.argv.slice(2);
if (mode === "crash") {
  console.error("unknown model architecture: 'future'");
  process.exit(1);
}
const readyAt = Date.now() + 100;
createServer(async (req, res) => {
  if (req.url === "/health") return res.writeHead(Date.now() > readyAt ? 200 : 503).end("{}");
  let body = "";
  for await (const part of req) body += part;
  const asked = JSON.parse(body);
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(`data: ${JSON.stringify({ model: asked.model, path: req.url, pid: process.pid, auth: req.headers.authorization === `Bearer ${process.env.LLAMA_API_KEY}` })}\n\n`);
  if (asked.hang) return req.socket.on("close", () => console.log("reader left"));
  res.end("data: [DONE]\n\n");
}).listen(Number(port), "127.0.0.1");
