import { describe, expect, it } from "vitest";

import { FOLDERS_CLOSED, canSaveFolders, foldersBusy, foldersError, foldersOf, foldersTransition, type FoldersEvent, type FoldersState } from "./folders-machine";

const f = (id: string) => ({ id, name: id, path: `/p/${id}` });
const run = (events: FoldersEvent[], from: FoldersState = FOLDERS_CLOSED) => events.reduce(foldersTransition, from);

describe("Code folders dialog machine", () => {
  it("gathers folders one pick at a time, without doubles, and the first is the main folder", () => {
    const s = run([
      { type: "open" },
      { type: "add", attempt: 1 },
      { type: "added", attempt: 1, folders: [f("app")] },
      { type: "add", attempt: 2 },
      { type: "added", attempt: 2, folders: [f("api"), { ...f("app"), id: "again" }] },
    ]);
    expect(foldersOf(s).map((x) => x.id)).toEqual(["app", "api"]);
    expect(foldersOf(foldersTransition(s, { type: "main", id: "api" })).map((x) => x.id)).toEqual(["api", "app"]);
    expect(foldersOf(foldersTransition(s, { type: "remove", id: "app" })).map((x) => x.id)).toEqual(["api"]);
  });

  it("saves only with a folder, closes on its own result, and ignores stale results", () => {
    const empty = run([{ type: "open" }]);
    expect(canSaveFolders(empty)).toBe(false);
    expect(foldersTransition(empty, { type: "save", attempt: 1 })).toBe(empty);

    const saving = run([{ type: "add", attempt: 1 }, { type: "added", attempt: 1, folders: [f("app")] }, { type: "save", attempt: 2 }], empty);
    expect(foldersBusy(saving)).toBe(true);
    // A second click, a close or an old pick's answer while saving changes nothing.
    for (const e of [{ type: "save", attempt: 3 }, { type: "close" }, { type: "added", attempt: 1, folders: [f("x")] }, { type: "saved", attempt: 1 }] as FoldersEvent[])
      expect(foldersTransition(saving, e)).toBe(saving);
    expect(foldersTransition(saving, { type: "saved", attempt: 2 })).toEqual(FOLDERS_CLOSED);
  });

  it("keeps the folders and shows the error when a pick or save fails", () => {
    const s = run([{ type: "open" }, { type: "add", attempt: 1 }, { type: "added", attempt: 1, folders: [f("app")] }, { type: "save", attempt: 2 }, { type: "failed", attempt: 2, error: "is inside" }]);
    expect(foldersError(s)).toBe("is inside");
    expect(foldersOf(s)).toHaveLength(1);
    const picking = foldersTransition(s, { type: "add", attempt: 3 });
    expect(foldersError(foldersTransition(picking, { type: "failed", attempt: 3, error: "not a folder" }))).toBe("not a folder");
    // Removing a folder clears the old error.
    expect(foldersError(foldersTransition(s, { type: "remove", id: "app" }))).toBeNull();
  });
});
