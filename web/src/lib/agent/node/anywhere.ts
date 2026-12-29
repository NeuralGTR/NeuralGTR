/**
 * The computer's side of Local Anywhere (docs/product/local-anywhere.md#on-the-computer), in the agent host: one
 * connected browser's model requests, checked against the allowlist (lib/pairing/anywhere-protocol.ts) and passed to
 * the app's own bundled server. The host's `fetch` gives those requests the app's headers (host-process.ts), so only
 * a request that `forwardable` let through may reach it. A pairing for local models gets this and nothing else: no
 * Code sessions, no tools, no hosted or keyed models. A guest's pairing (lib/pairing/guests.ts) also has its owner's
 * terms checked before each request: until when, and how many requests a day.
 */

import { fetchModels } from "@/lib/chat/api-client";
import { localConnectionId, isLocalLabel } from "@/lib/models/local-label";
import { isLocalModel } from "@/lib/models/model-choice";
import { decodeDeviceConnections, externalModelId, parseExternalId } from "@/lib/models/providers";
import { forwardable, MAX_OPEN, MODELS_PATH, parseAsk, type Answer, type Ask, type Offer } from "@/lib/pairing/anywhere-protocol";
import { guestOffer, guestRefusal, type DayCount, type GuestTerms } from "@/lib/pairing/guests";

import type { Connection } from "../wire";

/** How often a reply's pieces go out: the relay takes 600 frames a minute from each side. */
const FLUSH_MS = 200;
/** A message the relay didn't take (its limit, a hiccup) is sent again this often, this many times. */
const AGAIN_MS = 2_000;
const TRIES = 30;

/** The local models in the app's saved connections: their id here -> their id on the bundled server. */
export function localModelsIn(providers: string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of decodeDeviceConnections(providers))
    for (const m of c.models) if (c.id === localConnectionId(m) && isLocalLabel(c.label)) out.set(m, externalModelId(c.id, m));
  return out;
}

export interface AnywhereOptions {
  computer: { name: string; platform: string };
  models: () => ReadonlyMap<string, string>;
  /** Background replies this pairing started, kept across its connections so a phone can come back to one. */
  replies: Set<string>;
  send: (text: string) => Promise<void>;
  /** A reply started (+1) or ended (-1), also one that runs on after the browser left: the computer stays awake for it. */
  working: (change: 1 | -1) => void;
  /** Set for a guest: their terms, today's count, and counting one more request (kept on disk by the host). */
  guest?: { terms: GuestTerms; used: () => DayCount | undefined; count: () => void };
}

export function serveAnywhere(o: AnywhereOptions): Connection {
  let closed = false;
  const open = new Map<number, { abort: AbortController; background: boolean }>();

  // Answers leave together, a reply's pieces joined, one message at a time.
  let out: Answer[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sending = false;
  let failed = 0;
  const flush = async () => {
    timer = null;
    if (sending || closed || !out.length) return;
    const batch = out;
    out = [];
    sending = true;
    const ok = await o.send(JSON.stringify(batch)).then(
      () => true,
      () => false,
    );
    sending = false;
    failed = ok ? 0 : failed + 1;
    // Given up on, it leaves a gap in `s`, which the browser notices and reads again from there.
    if (!ok && failed < TRIES) out = [...batch, ...out];
    if (out.length && !closed) timer ??= setTimeout(() => void flush(), ok ? FLUSH_MS : AGAIN_MS);
  };
  const say = (a: Answer) => {
    if (closed) return;
    const last = out.at(-1);
    if (a.t === "data" && last?.t === "data" && last.id === a.id) last.text += a.text;
    else out.push(a);
    timer ??= setTimeout(() => void flush(), a.t === "data" ? FLUSH_MS : 0);
  };
  const answer = (id: number, status: number, body: unknown) => {
    say({ t: "head", id, status, type: "application/json" });
    say({ t: "data", id, s: 0, text: JSON.stringify(body) });
    say({ t: "end", id, s: 1 });
  };

  async function offer(): Promise<Offer> {
    const models = o.models();
    const seen = new Map((await fetchModels()).filter(isLocalModel).map((m) => [parseExternalId(m.id)?.model, m]));
    return {
      ...o.computer,
      ...(o.guest ? { guest: guestOffer(o.guest.terms, o.guest.used(), Date.now()) } : {}),
      models: [...models.keys()].map((id) => {
        const m = seen.get(id);
        return { id, ...(m?.context_length ? { context_length: m.context_length } : {}), ...(m?.vision ? { vision: true } : {}), ...(m?.video ? { video: true } : {}) };
      }),
    };
  }

  async function run(a: Extract<Ask, { t: "req" }>): Promise<void> {
    if (a.method === "GET" && a.path === MODELS_PATH) return answer(a.id, 200, await offer());
    const f = forwardable(a, o.models(), o.replies);
    if (!f.ok) return answer(a.id, f.status, { error: f.error });
    // Reading, steering or stopping a reply the guest already started isn't a new request; anything that asks the model is.
    const counted = o.guest && f.method === "POST" && !f.path.startsWith("/api/chat/replies/") ? o.guest : null;
    if (counted) {
      const no = guestRefusal(counted.terms, counted.used(), Date.now());
      if (no) return answer(a.id, no.status, { error: no.error });
    }
    if (open.size >= MAX_OPEN) return answer(a.id, 429, { error: "Your computer is busy with this browser's other chats. Try again when one finishes." });
    const job = { abort: new AbortController(), background: !!f.reply };
    open.set(a.id, job);
    counted?.count();
    if (f.reply) {
      o.replies.add(f.reply);
      // The server forgets a finished reply after a while; the oldest ids go with it.
      if (o.replies.size > 200) o.replies.delete(o.replies.values().next().value!);
    }
    o.working(1);
    try {
      const res = await fetch(f.path, {
        method: f.method,
        ...(f.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(f.body) } : {}),
        signal: job.abort.signal,
      });
      const retryAfter = res.headers.get("Retry-After");
      say({ t: "head", id: a.id, status: res.status, type: res.headers.get("Content-Type") ?? "text/plain", ...(retryAfter ? { retryAfter } : {}) });
      const decoder = new TextDecoder();
      let s = 0;
      // One number per joined piece, so `s` says exactly which messages the browser should have seen.
      const piece = (text: string) => {
        if (!text) return;
        const last = out.at(-1);
        if (!(last?.t === "data" && last.id === a.id)) s++;
        say({ t: "data", id: a.id, s: s - 1, text });
      };
      if (res.body) for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) piece(decoder.decode(chunk, { stream: true }));
      piece(decoder.decode());
      say({ t: "end", id: a.id, s });
    } catch {
      say({ t: "lost", id: a.id });
    } finally {
      open.delete(a.id);
      o.working(-1);
    }
  }

  return {
    receive(raw) {
      const a = typeof raw === "string" ? parseAsk(raw) : null;
      if (!a || closed) return;
      if (a.t === "cancel") {
        const job = open.get(a.id);
        // A background reply ends only by its own stop request (DELETE), as on the website.
        if (job && !job.background) job.abort.abort();
        return;
      }
      say({ t: "got", id: a.id });
      run(a).catch(() => say({ t: "lost", id: a.id }));
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      // The browser left (a locked phone): its background replies are read to their end, so the computer knows when
      // they finish; everything else stops.
      for (const job of open.values()) if (!job.background) job.abort.abort();
      open.clear();
    },
  };
}
