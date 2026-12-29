import { describe, expect, it } from "vitest";

import { type AXNode, findNodes, formatTree, Refs } from "./snapshot";

const n = (nodeId: string, role: string, name: string, extra: Partial<AXNode> = {}): AXNode => ({ nodeId, role: { value: role }, name: { value: name }, ...extra });

// A small page: a heading, a paragraph, a search form with a field and a button, and a link inside a wrapper.
const PAGE: AXNode[] = [
  n("1", "RootWebArea", "Shop", { childIds: ["2", "3", "4", "7"] }),
  n("2", "heading", "Welcome", { parentId: "1", properties: [{ name: "level", value: { value: 1 } }], childIds: ["2t"] }),
  n("2t", "StaticText", "Welcome", { parentId: "2" }),
  n("3", "StaticText", "Find what you need.", { parentId: "1" }),
  n("4", "generic", "", { parentId: "1", childIds: ["5", "6"] }),
  n("5", "searchbox", "Search", { parentId: "4", backendDOMNodeId: 50, value: { value: "shoes" }, properties: [{ name: "focused", value: { value: true } }] }),
  n("6", "button", "Go", { parentId: "4", backendDOMNodeId: 60, childIds: ["6t"] }),
  n("6t", "StaticText", "Go", { parentId: "6" }),
  n("7", "link", "Cart", { parentId: "1", backendDOMNodeId: 70, properties: [{ name: "disabled", value: { value: false } }] }),
  n("8", "button", "Hidden", { parentId: "1", ignored: true, backendDOMNodeId: 80 }),
];
const page = { title: "Shop", url: "https://shop.test/" };

describe("formatTree", () => {
  it("shows the page as lines with refs on controls only", () => {
    expect(formatTree(PAGE, new Refs(), page)).toBe(
      [
        "Page: Shop · https://shop.test/",
        '- heading "Welcome" level=1',
        "text: Find what you need.",
        '- searchbox "Search" value="shoes" focused [e1]',
        '- button "Go" [e2]',
        '- link "Cart" [e3]',
      ].join("\n"),
    );
  });

  it("keeps an element's ref across snapshots, and only controls in interactive mode", () => {
    const refs = new Refs();
    formatTree(PAGE, refs, page);
    const again = formatTree(PAGE, refs, page, { interactive: true });
    expect(again).toBe(['Page: Shop · https://shop.test/', '- searchbox "Search" value="shoes" focused [e1]', '- button "Go" [e2]', '- link "Cart" [e3]'].join("\n"));
    expect(refs.node("e2")).toBe(60);
    expect(refs.node("[e3]")).toBe(70);
    expect(refs.node("e9")).toBeUndefined();
  });

  it("cuts a long page and says how to see the rest", () => {
    const many: AXNode[] = [n("r", "RootWebArea", "", { childIds: Array.from({ length: 200 }, (_, i) => `b${i}`) })];
    for (let i = 0; i < 200; i++) many.push(n(`b${i}`, "button", `Button number ${i}`, { parentId: "r", backendDOMNodeId: i }));
    const out = formatTree(many, new Refs(), page, { maxChars: 500 });
    expect(out.length).toBeLessThanOrEqual(700);
    expect(out).toMatch(/more lines not shown .*browser_find/);
  });

  it("says so when the page has nothing yet", () => {
    expect(formatTree([n("r", "RootWebArea", "")], new Refs(), page)).toMatch(/nothing to show yet/);
  });
});

describe("findNodes", () => {
  it("matches every word against role, name and value", () => {
    const refs = new Refs();
    expect(findNodes(PAGE, refs, "search shoes")).toBe('- searchbox "Search" value="shoes" [e1]');
    expect(findNodes(PAGE, refs, "button")).toBe('- button "Go" [e2]');
    expect(findNodes(PAGE, refs, "checkout")).toMatch(/Nothing on the page matches/);
  });
});

it("leaves out what a secret field holds, also as the text inside it, and gives a ref only where there is one", () => {
  const page = [
    n("1", "RootWebArea", "Sign in", { childIds: ["2", "3"] }),
    n("2", "textbox", "Code", { parentId: "1", backendDOMNodeId: 7, value: { value: "918273" }, childIds: ["2a"] }),
    n("2a", "generic", "", { parentId: "2", childIds: ["2b"] }),
    n("2b", "StaticText", "918273", { parentId: "2a" }),
    n("3", "button", "Go", { parentId: "1", backendDOMNodeId: 8 }),
  ];
  const seen = formatTree(page, { ref: (id) => (id === 8 ? "4" : undefined) }, { title: "Sign in", url: "http://localhost/" }, { secret: (id) => id === 7 });
  expect(seen).toBe('Page: Sign in · http://localhost/\n- textbox "Code" (secret: only the user types here)\n- button "Go" [4]');
});
