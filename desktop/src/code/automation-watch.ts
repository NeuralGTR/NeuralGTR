/**
 * Listening to MCP servers for the automations their events start
 * (docs/product/code.md#automations-started-by-an-mcp-server). The agent host says what to listen for
 * (`code:automation-watch`, always the whole list) and reads what comes with a long poll (`code:automation-events`).
 * When a run starts, how often, and what its agent sees is decided there (web/src/lib/agent/automations.ts): here
 * events are only passed on, cut to size, and the connections kept up.
 */

import { EVENT_LISTS, type AutomationSignal, type AutomationWatch } from "@/lib/agent/automations";

import type { McpChange } from "./mcp.js";
import { ToolError } from "./rules.js";

/** How long a poll waits for something to happen before it comes back empty. */
const POLL_MS = 60_000;
/** Waits before connecting again, longer each time up to the last. */
const RETRY_MS = [5000, 30_000, 2 * 60_000, 10 * 60_000];
/** Signals kept for a host that isn't reading; the host only needs to know that something changed. */
const KEPT = 200;
const DATA_CHARS = 2000;
const MAX_WATCHES = 50;

type Listen = (w: AutomationWatch, onChange: (c: McpChange) => void, signal: AbortSignal, ready: () => void) => Promise<void>;

function checkWatches(v: unknown): AutomationWatch[] {
  if (!Array.isArray(v) || v.length > MAX_WATCHES) throw new ToolError("Not a list of what to listen for.");
  return v.map((x): AutomationWatch => {
    const w = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const text = (k: string, max: number) => {
      const s = w[k];
      if (typeof s !== "string" || !s || s.length > max) throw new ToolError(`A watch has no valid ${k}.`);
      return s;
    };
    const at = { id: text("id", 64), project: text("project", 200), server: text("server", 40) };
    if (w.on === "resource") return { ...at, on: "resource", uri: text("uri", 2000) };
    const list = EVENT_LISTS.find((l) => l === w.on);
    if (!list) throw new ToolError("A watch has no valid event.");
    return { ...at, on: list };
  });
}

export function automationWatcher(listen: Listen) {
  const active = new Map<string, { key: string; stop: AbortController; listening: boolean }>();
  let queue: AutomationSignal[] = [];
  let poll: ((s: AutomationSignal[]) => void) | null = null;

  const flush = () => {
    if (!poll || !queue.length) return;
    const out = queue;
    queue = [];
    poll(out);
  };
  const push = (s: AutomationSignal) => {
    queue.push(s);
    if (queue.length > KEPT) queue.splice(0, queue.length - KEPT);
    flush();
  };

  async function run(w: AutomationWatch, me: { stop: AbortController; listening: boolean }) {
    const { signal } = me.stop;
    for (let failed = 0; !signal.aborted; failed++) {
      try {
        await listen(
          w,
          (c) => !signal.aborted && push({ id: w.id, type: "changed", data: JSON.stringify(c.params).slice(0, DATA_CHARS) }),
          signal,
          () => {
            if (signal.aborted) return;
            failed = 0;
            me.listening = true;
            push({ id: w.id, type: "listening" });
          },
        );
      } catch (e) {
        if (signal.aborted) return;
        me.listening = false;
        push({ id: w.id, type: "lost", error: e instanceof Error ? e.message : String(e) });
      }
      await new Promise<void>((resolve) => {
        const end = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", end);
          resolve();
        };
        const timer = setTimeout(end, RETRY_MS[Math.min(failed, RETRY_MS.length - 1)]);
        timer.unref?.();
        signal.addEventListener("abort", end);
      });
    }
  }

  return {
    /** Listens for exactly these: what is new or was lost is connected now, what is gone is dropped, the rest stays. */
    set(v: unknown): true {
      const want = checkWatches(v);
      for (const [id, a] of active) {
        const w = want.find((x) => x.id === id);
        if (w && JSON.stringify(w) === a.key && a.listening) continue;
        a.stop.abort();
        active.delete(id);
        queue = queue.filter((s) => s.id !== id);
      }
      for (const w of want) {
        if (active.has(w.id)) {
          // Asked again by a host that started over: it doesn't know that this one is up.
          push({ id: w.id, type: "listening" });
          continue;
        }
        const me = { key: JSON.stringify(w), stop: new AbortController(), listening: false };
        active.set(w.id, me);
        void run(w, me);
      }
      return true;
    },
    /** What happened since the last call, waiting for it if need be. Only the newest call is answered with it. */
    next(): Promise<AutomationSignal[]> {
      poll?.([]);
      return new Promise((resolve) => {
        const answer = (s: AutomationSignal[]) => {
          clearTimeout(timer);
          poll = null;
          resolve(s);
        };
        const timer = setTimeout(() => answer([]), POLL_MS);
        timer.unref?.();
        poll = answer;
        flush();
      });
    },
  };
}
