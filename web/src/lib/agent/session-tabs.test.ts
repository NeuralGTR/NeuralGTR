import { describe, expect, it } from "vitest";

import { MAX_TABS, noTabs, transition, type SessionTabs, type TabsEvent } from "./session-tabs";

const run = (events: TabsEvent[], from: SessionTabs = noTabs()) => events.reduce(transition, from);
const restored = (tabs: string[], active: string | null = tabs[0] ?? null): TabsEvent => ({ type: "restored", tabs, active });
const shown = (s: SessionTabs) => s.tabs.map((id) => (id === s.active ? `[${id}]` : id)).join(" ");

describe("session tabs", () => {
  it.each<[string, TabsEvent[], string]>([
    ["opens next to the shown tab", [restored(["a", "b", "c"], "a"), { type: "open", id: "x" }], "a [x] b c"],
    ["shows a tab that is open already, without a second one", [restored(["a", "b"]), { type: "open", id: "b" }], "a [b]"],
    ["closing the shown tab shows the one that takes its place", [restored(["a", "b", "c"], "b"), { type: "close", id: "b" }], "a [c]"],
    ["closing the last tab in the row shows the one before it", [restored(["a", "b"], "b"), { type: "close", id: "b" }], "[a]"],
    ["closing another tab leaves the shown one", [restored(["a", "b"], "b"), { type: "close", id: "a" }], "[b]"],
    ["closing the only tab leaves none", [restored(["a"]), { type: "close", id: "a" }], ""],
    ["closing a tab that isn't open does nothing", [restored(["a"]), { type: "close", id: "x" }], "[a]"],
    ["closes the others", [restored(["a", "b", "c"], "a"), { type: "closeOthers", id: "b" }], "[b]"],
    ["moves a tab right", [restored(["a", "b", "c"]), { type: "move", id: "a", index: 1 }], "b [a] c"],
    ["moves a tab left", [restored(["a", "b", "c"]), { type: "move", id: "c", index: 0 }], "c [a] b"],
    ["keeps a move inside the row", [restored(["a", "b"]), { type: "move", id: "a", index: 9 }], "b [a]"],
    ["reopens where it was", [restored(["a", "b", "c"], "a"), { type: "close", id: "b" }, { type: "reopen" }], "a [b] c"],
    ["reopens the latest closed first", [restored(["a", "b", "c"]), { type: "close", id: "b" }, { type: "close", id: "c" }, { type: "reopen" }], "a [c]"],
    ["has nothing to reopen", [restored(["a"]), { type: "reopen" }], "[a]"],
    ["goes round at both ends", [restored(["a", "b"], "b"), { type: "next" }, { type: "previous" }, { type: "previous" }], "[a] b"],
    ["drops deleted sessions", [restored(["a", "b", "c"], "b"), { type: "sessions", ids: new Set(["a", "c"]) }], "a [c]"],
  ])("%s", (_name, events, want) => {
    expect(shown(run(events))).toBe(want);
  });

  it("can't reopen a session that was deleted, closed or open", () => {
    const s = run([restored(["a", "b", "c"]), { type: "close", id: "b" }, { type: "sessions", ids: new Set(["a"]) }, { type: "reopen" }]);
    expect(shown(s)).toBe("[a]");
  });

  it("keeps the saved tabs until they arrive, and what was opened before that", () => {
    const early = run([{ type: "open", id: "x" }, { type: "sessions", ids: new Set() }]);
    expect(shown(early)).toBe("[x]");
    const s = run([restored(["a", "b"], "b"), restored(["z"])], early);
    expect(shown(s)).toBe("a b [x]");
  });

  it("takes a saved list with doubles or a shown tab that isn't in it", () => {
    expect(shown(run([restored(["a", "a", "b"], "gone")]))).toBe("[a] b");
  });

  it("closes the first tab past the limit, and never the one just opened", () => {
    const full = run([restored(Array.from({ length: MAX_TABS }, (_, i) => `s${i}`)), { type: "open", id: "new" }]);
    expect(full.tabs).toHaveLength(MAX_TABS);
    expect(full.active).toBe("new");
    expect(full.closed.at(-1)?.id).toBe("s0");
  });
});
