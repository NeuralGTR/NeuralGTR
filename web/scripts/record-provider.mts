/**
 * Records one provider answer as a test fixture (docs/product/agent-host.md#tests, web/src/test/fixtures/providers).
 * Run it yourself, with your own key, against prompts you wrote for the purpose: it sends `body` to the provider and
 * saves the raw answer body, byte for byte, and nothing else (no request, no headers, so no key).
 *
 *   cd web
 *   NEURALGTR_RECORD_KEY=sk-... node scripts/record-provider.mts --kind openai --base https://api.openai.com/v1 \
 *     --body request-1.json --out src/test/fixtures/providers/openai-tool-call/1.sse
 *
 * `--kind openai` posts to <base>/chat/completions (any OpenAI-compatible server: OpenRouter, llama-server, ...);
 * `--kind anthropic` posts to <base>/messages with the Messages API headers. `body` is the provider's own request
 * JSON with `"stream": true`. An error answer is saved as `<n>.<status>.json` next to the `--out` path instead.
 * Read the file before committing it: the model's text is in it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { kind: { type: "string" }, base: { type: "string" }, body: { type: "string" }, out: { type: "string" } },
});
const key = process.env.NEURALGTR_RECORD_KEY;
if (!values.kind || !values.base || !values.body || !values.out || !key || !["openai", "anthropic"].includes(values.kind)) {
  console.error("Usage: NEURALGTR_RECORD_KEY=... node scripts/record-provider.mts --kind openai|anthropic --base URL --body request.json --out N.sse");
  process.exit(2);
}
const base = values.base.replace(/\/$/, "");
const anthropic = values.kind === "anthropic";
const res = await fetch(anthropic ? `${base}/messages` : `${base}/chat/completions`, {
  method: "POST",
  headers: anthropic
    ? { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }
    : { "content-type": "application/json", authorization: `Bearer ${key}` },
  body: readFileSync(values.body, "utf8"),
});
const text = await res.text();
const out = res.ok ? values.out : path.join(path.dirname(values.out), `${path.basename(values.out).split(".")[0]}.${res.status}.json`);
writeFileSync(out, text);
console.log(`${res.status}: wrote ${text.length} bytes to ${out}`);
