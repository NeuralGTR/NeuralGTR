import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadsAgainIfStuck, STARTS_WITHIN_MS } from "./start-again";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A window's page whose loads each start (true) or stay at the loading screen (false). */
function page(...starts: boolean[]) {
  const events = new EventEmitter();
  const seen = { loads: 0, said: [] as string[] };
  const load = () => {
    seen.loads++;
    events.emit("did-start-loading");
    events.emit("did-finish-load");
  };
  const contents = Object.assign(events, {
    isDestroyed: () => false,
    executeJavaScript: async () => !starts[seen.loads - 1],
    reloadIgnoringCache: load,
  });
  loadsAgainIfStuck(contents as unknown as Parameters<typeof loadsAgainIfStuck>[0], (what) => seen.said.push(what));
  return { seen, load, events };
}

describe("a window that stays at its loading screen", () => {
  it("loads again once, and the log says so", async () => {
    const { seen, load } = page(false, true);
    load();
    await vi.advanceTimersByTimeAsync(STARTS_WITHIN_MS - 1);
    expect(seen.loads).toBe(1);
    await vi.advanceTimersByTimeAsync(STARTS_WITHIN_MS * 5);
    expect(seen.loads).toBe(2);
    expect(seen.said).toEqual([expect.stringContaining("so it loads again")]);
  });

  it("never loads a third time", async () => {
    const { seen, load } = page(false, false, false);
    load();
    await vi.advanceTimersByTimeAsync(STARTS_WITHIN_MS * 5);
    expect(seen.loads).toBe(2);
    expect(seen.said[1]).toContain("also the second time");
  });

  it("leaves a page alone that started, or that is loading something else by then", async () => {
    const started = page(true);
    started.load();
    const moved = page(false);
    moved.load();
    moved.events.emit("did-start-loading");
    await vi.advanceTimersByTimeAsync(STARTS_WITHIN_MS * 5);
    expect([started.seen.loads, moved.seen.loads]).toEqual([1, 1]);
  });
});
