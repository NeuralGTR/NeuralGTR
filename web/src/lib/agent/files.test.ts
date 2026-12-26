import { describe, expect, it } from "vitest";

import { canOpen, displayPath, filesByTurn, folderEntries, withFolders } from "./files";
import type { AgentItem } from "./loop";

const tool = (name: string, path: string, before: string, status = "done"): AgentItem =>
  ({
    kind: "tool",
    id: `${name}-${path}`,
    callId: "c",
    name,
    args: { path },
    status,
    output: "",
    edit: { path, before, after: "x" },
  }) as AgentItem;

describe("project files", () => {
  it("shortens the home folder", () => {
    expect(displayPath("/Users/sam/NeuralGTR Code/Untitled 1")).toBe("~/NeuralGTR Code/Untitled 1");
    expect(displayPath("/home/sam/proj")).toBe("~/proj");
    expect(displayPath("C:\\Users\\sam\\proj")).toBe("~\\proj");
    expect(displayPath("/Volumes/x/proj")).toBe("/Volumes/x/proj");
  });

  it("offers Open for pages, images, PDFs and text only", () => {
    expect(canOpen("index.html")).toBe(true);
    expect(canOpen("docs/README.md")).toBe(true);
    expect(canOpen("run.command")).toBe(false);
    expect(canOpen("app.js")).toBe(false);
  });

  it("lists the files a turn created or changed, steering included", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "u1", text: "a", at: 0 },
      tool("write_file", "old.txt", ""),
      { kind: "user", id: "u2", text: "b", at: 1 },
      tool("write_file", "index.html", ""),
      tool("edit_file", "index.html", "x"),
      { kind: "user", id: "s1", text: "also the css", at: 2, steer: true },
      tool("edit_file", "style.css", "body{}"),
      tool("write_file", "denied.js", "", "denied"),
    ];
    expect(filesByTurn(items).get("write_file-denied.js")).toEqual([
      { path: "index.html", created: true },
      { path: "style.css", created: false },
    ]);
  });

  it("lists every turn's files under that turn's last item", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "u1", text: "a", at: 0 },
      tool("write_file", "old.txt", ""),
      { kind: "assistant", id: "a1", text: "done" } as AgentItem,
      { kind: "user", id: "u2", text: "just asking", at: 1 },
      { kind: "assistant", id: "a2", text: "answer" } as AgentItem,
      { kind: "user", id: "u3", text: "b", at: 2 },
      tool("edit_file", "old.txt", "x"),
    ];
    const byTurn = filesByTurn(items);
    expect([...byTurn.keys()]).toEqual(["a1", "edit_file-old.txt"]);
    expect(byTurn.get("a1")).toEqual([{ path: "old.txt", created: true }]);
    expect(byTurn.get("edit_file-old.txt")).toEqual([{ path: "old.txt", created: false }]);
  });

  it("tells folders from files in a listing", () => {
    expect([...folderEntries(["index.html", "src", "src/a.js", "src/lib", "src/lib/b.js"])].sort()).toEqual(["src", "src/lib"]);
  });

  it("lists files under their folders", () => {
    expect(withFolders(["src/lib/b.js", "src-old/x.js", "src/a.js", "[id]/page.tsx", "README.md"])).toEqual(["README.md", "[id]", "[id]/page.tsx", "src", "src/a.js", "src/lib", "src/lib/b.js", "src-old", "src-old/x.js"]);
  });
});
