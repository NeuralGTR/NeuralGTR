import { describe, expect, it } from "vitest";

import { worktreeBusy, worktreeError, worktreeInfo, worktreeNote, worktreeSummary, worktreeTransition, type WorktreeEvent, type WorktreeInfo, type WorktreeState } from "./worktree-machine";

const info: WorktreeInfo = { branch: "ngtr/s1", baseBranch: "main", ahead: 2, changed: 1, mainChanged: 0, mainBranch: "main" };
const run = (events: WorktreeEvent[], from: WorktreeState = { status: "idle" }) => events.reduce(worktreeTransition, from);

describe("worktree menu machine", () => {
  it("loads the status, then merges and keeps the merge's note through the status that follows", () => {
    const loaded = run([{ type: "start", attempt: 1, action: "status" }, { type: "status", attempt: 1, info }]);
    expect(worktreeInfo(loaded)).toEqual(info);
    const merging = worktreeTransition(loaded, { type: "start", attempt: 2, action: "merge" });
    expect(worktreeBusy(merging)).toBe("merge");
    expect(worktreeInfo(merging)).toEqual(info);
    const done = run([{ type: "merged", attempt: 2, note: "Merged." }, { type: "status", attempt: 2, info: { ...info, ahead: 0 } }], merging);
    expect(worktreeNote(done)).toBe("Merged.");
    expect(worktreeInfo(done)?.ahead).toBe(0);
  });

  it("claims the work on start: a second click while busy changes nothing", () => {
    const busy = run([{ type: "start", attempt: 1, action: "merge" }]);
    expect(worktreeTransition(busy, { type: "start", attempt: 2, action: "remove" })).toBe(busy);
  });

  it("ignores results of an older attempt", () => {
    const busy = run([{ type: "start", attempt: 1, action: "status" }, { type: "error", attempt: 1, error: "x" }, { type: "start", attempt: 2, action: "status" }]);
    expect(worktreeTransition(busy, { type: "status", attempt: 1, info })).toBe(busy);
    expect(worktreeTransition(busy, { type: "removed", attempt: 1 })).toBe(busy);
  });

  it("ends every call in a state: an error keeps the last status, a removal is final", () => {
    const failed = run([{ type: "start", attempt: 1, action: "status" }, { type: "status", attempt: 1, info }, { type: "start", attempt: 2, action: "merge" }, { type: "error", attempt: 2, error: "conflicts" }]);
    expect(worktreeError(failed)).toBe("conflicts");
    expect(worktreeInfo(failed)).toEqual(info);
    const removed = run([{ type: "start", attempt: 3, action: "remove" }, { type: "removed", attempt: 3 }], failed);
    expect(removed).toEqual({ status: "removed" });
    expect(worktreeTransition(removed, { type: "start", attempt: 4, action: "status" })).toBe(removed);
  });

  it("summarises the status", () => {
    expect(worktreeSummary(info)).toBe("2 commits ahead of main · 1 uncommitted change");
    expect(worktreeSummary({ ...info, ahead: 0, changed: 0 })).toBe("No commits yet that main doesn't have");
  });
});
