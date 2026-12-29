/**
 * What's new in each ngtr version, shown once in a panel the first time a new version starts
 * (docs/product/code.md#the-full-screen-interface). Add the next version's lines when it is released; keep each
 * line short and say what you can do, not how it was built.
 */
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.whatsNew", ngtrLocale);

export const WHATS_NEW: Record<string, () => string[]> = {
  "0.1.0": () => [
    "@file mentions with line ranges (@src/a.ts#20-45), completed with Tab",
    say("commandRunsInTheProject"),
    say("ctrlGWritesTheMessage"),
    say("undoAndRedoBtwSide"),
    say("tabsCtrlXNFor"),
    say("mermaidDiagramsAndMathDrawn"),
  ],
};

/**
 * The notes to show on this start, or null: a version with notes that wasn't seen yet. The very first start shows
 * nothing (there is nothing new to someone who just installed it) unless sessions show ngtr was used before.
 */
export function whatsNew(version: string, seen: string | null, usedBefore: boolean): string[] | null {
  // The build calls it "v0.1.0" or "0.1.0-dev"; the notes are kept by the plain number.
  const v = version.replace(/^v/, "").replace(/-.*$/, "");
  if (seen !== null && seen.replace(/^v/, "").replace(/-.*$/, "") === v) return null;
  if (seen === null && !usedBefore) return null;
  return WHATS_NEW[v]?.() ?? null;
}
