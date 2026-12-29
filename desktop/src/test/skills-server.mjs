/**
 * A real MCP server over stdio that offers skills, for the tests (docs/product/code.md#skills-from-mcp-servers). It reads
 * `skills.json` beside where it runs on every request: `{ name: { files, frontmatter?, listed? } }`, where `listed` is
 * what the list claims the files hold, when that differs from what it hands over. `reads.log` gets each file it was asked for.
 */
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const skills = () => JSON.parse(readFileSync("skills.json", "utf8"));
const entry = (name, s) => {
  const root = `skill://${s.at ?? ""}${name}/`;
  return {
    uri: `${root}SKILL.md`,
    frontmatter: s.frontmatter ?? { name, description: `How to ${name}` },
    resources: s.dynamic ? "dynamic" : Object.entries(s.listed ?? s.files).map(([f, text]) => ({ uri: root + f, digest: `sha256:${createHash("sha256").update(text).digest("hex")}`, size: Buffer.byteLength(text) })),
  };
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const ok = (r) => send({ id: m.id, result: { resultType: "complete", ...r } });
  if (m.method === "server/discover") return ok({ supportedVersions: ["2026-07-28"], capabilities: { tools: {}, resources: {}, extensions: { "io.modelcontextprotocol/skills": {} } } });
  if (m.method === "tools/list") return ok({ tools: [] });
  // One skill a page.
  if (m.method === "skills/list") {
    const all = Object.entries(skills());
    const at = Number(m.params.cursor ?? 0);
    return ok({ skills: all.slice(at, at + 1).map(([n, s]) => entry(n.split("#")[0], s)), ...(at + 1 < all.length ? { nextCursor: String(at + 1) } : {}) });
  }
  if (m.method === "resources/read") {
    appendFileSync("reads.log", `${m.params.uri}\n`);
    for (const [n, s] of Object.entries(skills()))
      for (const [f, text] of Object.entries(s.files)) if (m.params.uri === `skill://${s.at ?? ""}${n.split("#")[0]}/${f}`) return ok({ contents: [{ uri: m.params.uri, text }] });
  }
  send({ id: m.id, error: { code: -32602, message: "no" } });
});
