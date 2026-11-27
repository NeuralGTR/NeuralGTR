import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { attentionWatcher, LONG_TURN_MS, worthAnnouncing } from "./attention";
import type { RunView } from "./protocol";

const running: RunView = { pending: null, queue: [] };
const asking: RunView = { pending: { toolId: "t1" }, queue: [] };

describe("attention", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("announces each wait once and each turn's end once, with how long it ran", () => {
    const watch = attentionWatcher();
    expect(watch("s1", running, "Fix tests")).toBeNull();
    expect(watch("s1", asking, "Fix tests")).toMatchObject({ kind: "waiting", session: "s1" });
    // The same wait seen again (another run.changed while it waits) says nothing.
    expect(watch("s1", asking, "Fix tests")).toBeNull();
    expect(watch("s1", running, "Fix tests")).toBeNull();
    // A second question in the same turn is a new wait.
    expect(watch("s1", asking, "Fix tests")?.kind).toBe("waiting");
    vi.advanceTimersByTime(30_000);
    const end = watch("s1", null, "Fix tests");
    expect(end).toMatchObject({ kind: "finished", ran: 30_000 });
    expect(end?.body).toContain("Fix tests");
    // A run ending that was never seen starting (the app opened mid-turn twice) is not a turn to announce.
    expect(watch("s1", null, "Fix tests")).toBeNull();
  });

  it("keeps sessions apart and names an untitled one", () => {
    const watch = attentionWatcher();
    watch("a", running, "");
    expect(watch("b", asking, "  ")?.body).toContain("A session");
    expect(watch("a", null, "")?.kind).toBe("finished");
    expect(watch("b", null, "")?.kind).toBe("finished");
  });

  it("without knowing where you look, announces questions always and turns only when long", () => {
    const watch = attentionWatcher();
    watch("s", running, "x");
    vi.advanceTimersByTime(LONG_TURN_MS - 1);
    expect(worthAnnouncing(watch("s", null, "x")!)).toBe(false);
    watch("s", running, "x");
    vi.advanceTimersByTime(LONG_TURN_MS);
    expect(worthAnnouncing(watch("s", null, "x")!)).toBe(true);
    expect(worthAnnouncing(watch("s", asking, "x")!)).toBe(true);
  });
});
