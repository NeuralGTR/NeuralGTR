/** The page that draws diagrams of a model's text: it reaches nothing outside itself (docs/product/desktop-core.md#diagrams). */

import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { MERMAID_URL } from "@/lib/visuals/preview";

import { drawerPage } from "./diagrams";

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
