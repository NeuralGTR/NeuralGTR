// Writes content/docs/sources.json: the last change (YYYY-MM-DD) of every internal doc a docs page was written from
// (`sources:` in its front matter), from git. The docs site flags a page as stale when one changed after the page's
// review (docs/product/docs-site.md#stale-pages). Runs before `npm run dev` and `npm run build`; without git history
// (a Docker build copies only web/) it writes {} and no page is stale for that reason.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = path.join(import.meta.dirname, "..", "content", "docs");
const repoRoot = path.join(import.meta.dirname, "..", "..");

const sources = new Set();
for (const f of readdirSync(dir).filter((n) => n.endsWith(".md"))) {
  const line = /^sources:(.*)$/m.exec(readFileSync(path.join(dir, f), "utf8"));
  for (const s of (line?.[1] ?? "").split(",")) if (s.trim()) sources.add(s.trim().split("#")[0]);
}

const dates = {};
for (const s of [...sources].sort()) {
  try {
    const day = execFileSync("git", ["log", "-1", "--format=%cs", "--", s], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) dates[s] = day;
  } catch {
    // No git here: leave it out (unknown, not stale).
  }
}
writeFileSync(path.join(dir, "sources.json"), `${JSON.stringify(dates, null, 2)}\n`);
