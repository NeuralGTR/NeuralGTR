/** The page that draws diagrams of a model's text: it reaches nothing outside itself (docs/product/desktop-core.md#diagrams). */

import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { MERMAID_URL } from "@/lib/visuals/preview";

import { drawerPage, wording } from "./diagrams";

it("runs only its own script, and may load nothing but pictures it made", () => {
  const page = drawerPage();
  const policy = Object.fromEntries((/Content-Security-Policy" content="([^"]+)"/.exec(page)?.[1] ?? "").split("; ").map((p) => [p.split(" ")[0], p.split(" ").slice(1).join(" ")]));
  const nonce = /<script nonce="([^"]+)">/.exec(page)?.[1];
  expect(nonce?.length).toBeGreaterThan(20);
  expect(policy).toEqual({
    "default-src": "'none'",
    "script-src": `'nonce-${nonce}'`,
    "style-src": "'unsafe-inline'",
    "img-src": "data:",
    "frame-src": "'none'",
    "connect-src": "'none'",
    "base-uri": "'none'",
    "form-action": "'none'",
  });
  expect(drawerPage()).not.toContain(nonce);
  // The policy comes before anything that could run, and the script is whole.
  expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf("<script"));
  expect(page.match(/<\/script/g)).toHaveLength(1);
  expect(() => new Function(/<script[^>]*>(.*)<\/script>/s.exec(page)![1])).not.toThrow();
  expect(page).toMatch(/securityLevel: ?"strict"/);
});

it("draws with the Mermaid the web app has", () => {
  const { version } = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../node_modules/mermaid/package.json"), "utf8"));
  expect(MERMAID_URL).toContain(`mermaid@${version}/`);
});

it("draws no tag as words, in the diagrams whose words are HTML in the web app", () => {
  const seen = (text: string, kind = "flowchart-v2") => wording().before(text, kind).replace(/[\u2060-\u2064]/g, "");
  expect(seen('A[<b>Start</b><br/>now] -->|<i>yes</i>| B["a <span style=\'color:red\'>red</span> one"]')).toBe('A[Start<br/>now] -->|yes| B["a red one"]');
  expect(seen("A[<p>one</p> <P>two</P>]")).toBe("A[one<br/>two]");
  // What is no tag of theirs stays: links, types, what is escaped, comparisons.
  for (const text of ["A <--> B", "Shop <|-- Item", 'A["List&lt;b&gt;"]', "class Box~T~", 'A["1 < b and b > 0"]', "A[<button>]"]) expect(seen(text), text).toBe(text);
  expect(wording().before("Ann->>Bo: a <b>b</b>", "sequence")).toBe("Ann->>Bo: a <b>b</b>");
  // Looks leave marks where they begin and end, and a text can't bring marks of its own.
  expect(wording().before("A[<b>x</b>]", "stateDiagram")).toBe("A[\u2061x\u2060\u2061]");
  expect(wording().before("A[\u2061x\u2060]", "er")).toBe("A[x]");
  // A color too, and the one around it is back where it ends. What isn't plainly a color is none.
  const [red, blue, none] = ["\u2062", "\u2063", "\u2061"].map((digit) => `\u2060\u2060${digit}\u2060`);
  expect(wording().before('A[<span style="color: #f00">a <font color=blue>b</font> c</span> d]', "graph")).toBe(`A[${red}a ${blue}b${red} c${none} d]`);
  for (const style of ["background-color:red", "color:url(x)", "color:", "font-size:20px"]) expect(wording().before(`A[<span style='${style}'>a</span>]`, "graph"), style).toBe("A[a]");
});
