import { describe, expect, it } from "vitest";

import { errorOf, initialCodeShare, isBusy, isStale, shareOf, transition, type CodeShareEvent, type CodeShareState } from "./code-share-machine";
import type { SharedCodeSession } from "./types";

const share = (o: Partial<SharedCodeSession> = {}): SharedCodeSession => ({
  id: "cs_1",
  title: "Fix",
  link: "tok",
  diffs: false,
  sessionUpdatedAt: 10,
  status: "active",
  removedReason: "",
  createdAt: 1,
  updatedAt: 1,
  ...o,
});

const run = (events: CodeShareEvent[], from: CodeShareState = initialCodeShare) => events.reduce(transition, from);

describe("the Share link dialog", () => {
  it("opens, finds no link, shares with the changed lines, and shows the link", () => {
    const s = run([
      { type: "open", attempt: 1 },
      { type: "loaded", attempt: 1, share: null },
      { type: "set-diffs", diffs: true },
      { type: "start", attempt: 2, action: "share" },
    ]);
    expect(s).toMatchObject({ status: "working", diffs: true });
    expect(isBusy(s)).toBe(true);
    const done = transition(s, { type: "done", attempt: 2, share: share({ diffs: true }) });
    expect(shareOf(done)?.link).toBe("tok");
    expect(isBusy(done)).toBe(false);
  });

  it("claims the work on the first click: a second start while working changes nothing", () => {
    const working = run([{ type: "open", attempt: 1 }, { type: "loaded", attempt: 1, share: null }, { type: "start", attempt: 2, action: "share" }]);
    expect(transition(working, { type: "start", attempt: 3, action: "share" })).toBe(working);
  });

  it("ignores a result for another attempt (an earlier session, a closed dialog)", () => {
    const loading = run([{ type: "open", attempt: 1 }, { type: "open", attempt: 2 }]);
    expect(transition(loading, { type: "loaded", attempt: 1, share: share() })).toBe(loading);
    const closed = run([{ type: "open", attempt: 1 }, { type: "close" }]);
    expect(transition(closed, { type: "loaded", attempt: 1, share: share() })).toBe(closed);
  });

  it("a failure keeps the link it had and says why; a failed lookup ends in its own state", () => {
    const failed = run([
      { type: "open", attempt: 1 },
      { type: "loaded", attempt: 1, share: share() },
      { type: "start", attempt: 2, action: "new-link" },
      { type: "failed", attempt: 2, error: "offline" },
    ]);
    expect(shareOf(failed)?.link).toBe("tok");
    expect(errorOf(failed)).toBe("offline");
    const lookup = run([{ type: "open", attempt: 1 }, { type: "load-failed", attempt: 1, error: "down" }]);
    expect(lookup.status).toBe("load-failed");
    expect(errorOf(lookup)).toBe("down");
  });

  it("New link and Delete need a link; deleting leaves none", () => {
    const none = run([{ type: "open", attempt: 1 }, { type: "loaded", attempt: 1, share: null }]);
    expect(transition(none, { type: "start", attempt: 2, action: "delete" })).toBe(none);
    const deleted = run([{ type: "start", attempt: 2, action: "delete" }, { type: "done", attempt: 2, share: null }], run([{ type: "open", attempt: 1 }, { type: "loaded", attempt: 1, share: share() }]));
    expect(shareOf(deleted)).toBeNull();
  });

  it("says the link is out of date when the session changed or the diff choice did", () => {
    const s = run([{ type: "open", attempt: 1 }, { type: "loaded", attempt: 1, share: share({ sessionUpdatedAt: 10 }) }]);
    expect(isStale(s, 10)).toBe(false);
    expect(isStale(s, 11)).toBe(true);
    expect(isStale(transition(s, { type: "set-diffs", diffs: true }), 10)).toBe(true);
  });
});
