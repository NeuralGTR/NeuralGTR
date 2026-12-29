/**
 * Provider traffic replayed in tests (docs/product/agent-host.md#tests). A fixture is a folder of the HTTP bodies
 * one provider sent for one turn, one file per request, in order (src/test/fixtures/providers/README.md):
 *
 * - `<n>.sse`: a 200 event stream, sent in small pieces so every parser meets events split mid-way;
 * - `<n>.cut.sse`: the same, then the connection breaks;
 * - `<n>.hang.sse`: the same, then nothing more until the request is stopped;
 * - `<n>.<status>.json`: an error answer with that status.
 *
 * `replay` stubs the global fetch for both sides of the app: the page's POST to /api/chat goes to the real server-side
 * provider adapter (`providerChat`: the OpenAI-compatible one, or Anthropic's SDK), and the adapter's request to the
 * provider gets the fixture's next body. So a test runs the real path from the provider's bytes to the agent loop:
 * adapter → SSE → lib/chat/api-client.ts (retries, cuts) → lib/chat/sse.ts → the caller's handlers. Only the Next
 * route's own checks (accounts, rate limits, routing a model id to its connection) are left out.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { vi } from "vitest";

import type { ProviderKind, ResolvedConnection } from "@/lib/models/providers";
import { providerChat } from "@/lib/server/providers";
import type { ChatBody } from "@/lib/server/providers/shared";

const FIXTURES = path.join(import.meta.dirname, "fixtures", "providers");
export const TEST_KEY = "test-key-not-a-secret";

type Step = { file: string; status: number; body: string; end: "close" | "cut" | "hang" };

function loadSteps(name: string): Step[] {
  const dir = path.join(FIXTURES, name);
  const files = readdirSync(dir)
    .filter((f) => /^\d+\./.test(f))
    .sort((a, b) => parseInt(a) - parseInt(b));
  return files.map((file) => {
    const body = readFileSync(path.join(dir, file), "utf8");
    const status = /^\d+\.(\d{3})\.json$/.exec(file);
    if (status) return { file, status: Number(status[1]), body, end: "close" };
    return { file, status: 200, body, end: file.includes(".cut.") ? "cut" : file.includes(".hang.") ? "hang" : "close" };
  });
}

/** A body sent `size` bytes at a time; `end` says how it stops. */
function pieces(text: string, size: number, end: Step["end"], signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) {
        controller.enqueue(bytes.slice(at, (at += size)));
        return;
      }
      if (end === "close") controller.close();
      else if (end === "cut") controller.error(new TypeError("terminated"));
      else
        return new Promise<void>((_, reject) => {
          const stop = () => {
            const reason = signal?.reason ?? new DOMException("Aborted", "AbortError");
            controller.error(reason);
            reject(reason);
          };
          if (signal?.aborted) stop();
          else signal?.addEventListener("abort", stop, { once: true });
        });
    },
  });
}

export interface Replay {
  conn: ResolvedConnection;
  /** What the adapter sent the provider, request by request. */
  requests: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[];
  /** What the page sent /api/chat, request by request. */
  pageBodies: Record<string, unknown>[];
  /** Fixture files not asked for yet. */
  left: () => string[];
}

/**
 * Replays fixture `name` as provider `kind`. Call it in a test (it stubs `fetch` and the local-provider setting; undo
 * with `vi.unstubAllGlobals()` and `vi.unstubAllEnvs()`).
 */
export function replay(name: string, kind: ProviderKind, opts: { pieceSize?: number } = {}): Replay {
  const steps = loadSteps(name);
  const size = opts.pieceSize ?? 7;
  // The fixture's host is a made-up one; this lets the SSRF guard pass it without a DNS lookup.
  vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
  const conn: ResolvedConnection = {
    id: "c1",
    kind,
    label: "Test provider",
    baseUrl: "https://provider.test/v1",
    models: [],
    key: TEST_KEY,
    headers: {},
    where: "device",
  };
  const requests: Replay["requests"] = [];
  const pageBodies: Record<string, unknown>[] = [];
  let next = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const text = init?.body == null ? "" : typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body as ArrayBuffer);
    if (url === "/api/chat") {
      const body = JSON.parse(text) as ChatBody;
      pageBodies.push(body);
      return providerChat(conn, String(body.model), body, init?.signal ?? new AbortController().signal);
    }
    if (!url.startsWith("https://provider.test/")) throw new TypeError(`replay: unexpected fetch of ${url}`);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    requests.push({ url, headers, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} });
    const step = steps[next++];
    if (!step) throw new Error(`replay: ${name} has no answer for request ${next}`);
    if (step.status !== 200) return new Response(step.body, { status: step.status, headers: { "Content-Type": "application/json" } });
    return new Response(pieces(step.body, size, step.end, init?.signal), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  });
  return { conn, requests, pageBodies, left: () => steps.slice(next).map((s) => s.file) };
}
