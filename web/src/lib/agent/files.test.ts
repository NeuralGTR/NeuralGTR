import { describe, expect, it } from "vitest";

import { canOpen, displayPath, folderEntries, turnFiles } from "./files";
import type { AgentItem } from "./loop";

const tool = (name: string, path: string, before: string, status = "done"): AgentItem =>
  ({ kind: "tool", id: `${name}-${path}`, callId: "c", name, args: { path }, status, output: "", edit: { path, before, after: "x" } }) as AgentItem;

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

  it("lists the files the last turn created or changed", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "u1", text: "a", at: 0 },
      tool("write_file", "old.txt", ""),
      { kind: "user", id: "u2", text: "b", at: 1 },
      tool("write_file", "index.html", ""),
      tool("edit_file", "index.html", "x"),
      tool("edit_file", "style.css", "body{}"),
      tool("write_file", "denied.js", "", "denied"),
    ];
    expect(turnFiles(items)).toEqual([
      { path: "index.html", created: true },
      { path: "style.css", created: false },
    ]);
  });

  it("tells folders from files in a listing", () => {
    expect([...folderEntries(["index.html", "src", "src/a.js", "src/lib", "src/lib/b.js"])].sort()).toEqual(["src", "src/lib"]);
  });
});
