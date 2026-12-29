"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { diffLines, diffStats, hunks, newLineNumbers, unifiedKinds, unifiedReturns } from "@/lib/agent/diff";
import { mixedReturns, visibleLine } from "@/lib/agent/visible";

/**
 * An edit as a diff with line numbers: removed lines red, added green, a few lines of context. With `path`, its
 * lines can be selected and commented on (`data-code-path`, `data-line`: the line in the file as it is now;
 * docs/product/code.md#commenting-on-code). With `wrap` a long line goes on below, instead of past the edge.
 */
export function EditDiff({ before, after, maxLines = 400, path, wrap }: { before: string; after: string; maxLines?: number; path?: string; wrap?: boolean }) {
  const t = useTranslations("code.diffView");
  const { parts, stats, returns } = useMemo(() => {
    const lines = diffLines(before, after);
    return { parts: hunks(lines, 3), stats: diffStats(lines), returns: mixedReturns(before, after) };
  }, [before, after]);
  if (!parts.length) return <p className="px-3 py-2 text-xs text-muted">{t("noChanges")}</p>;
  let shown = 0;
  return (
    <div data-code-path={path} className="overflow-x-auto font-mono text-[12px] leading-5">
      <div className="sr-only">
        {t("linesAddedRemoved", { added: stats.added, removed: stats.removed })}
      </div>
      {parts.map((h, i) => (
        <div key={i} className={i ? "border-t border-border" : ""}>
          {h.lines.map((l, k) => {
            if (shown++ >= maxLines) return null;
            return (
              <div key={k} data-line={l.newNo} className={`flex ${wrap ? "" : "min-w-max"} ${l.type === "add" ? "diff-add" : l.type === "del" ? "diff-del" : ""}`}>
                <span className="w-10 shrink-0 pr-2 text-right text-muted select-none">{l.oldNo ?? ""}</span>
                <span className="w-10 shrink-0 pr-2 text-right text-muted select-none">{l.newNo ?? ""}</span>
                <span className="w-4 shrink-0 text-muted select-none">{l.type === "add" ? "+" : l.type === "del" ? "-" : " "}</span>
                <span className={`pr-3 ${wrap ? "min-w-0 break-words whitespace-pre-wrap" : "whitespace-pre"}`}>{visibleLine(l.text, returns)}</span>
              </div>
            );
          })}
        </div>
      ))}
      {shown > maxLines && <p className="px-3 py-1 text-muted">{t("moreChangesNotShown")}</p>}
    </div>
  );
}

/** A unified diff from git, colored line by line; with `path`, its lines can be commented on like EditDiff's. */
export function UnifiedDiff({ text, path }: { text: string; path?: string }) {
  const numbers = useMemo(() => newLineNumbers(text), [text]);
  const lines = useMemo(() => text.split("\n"), [text]);
  const kinds = useMemo(() => unifiedKinds(lines), [lines]);
  const returns = useMemo(() => unifiedReturns(lines), [lines]);
  return (
    <pre data-code-path={path} className="overflow-x-auto font-mono text-[12px] leading-5">
      {lines.map((l, i) => {
        const kind = kinds[i];
        const cls = kind === "add" ? "diff-add" : kind === "del" ? "diff-del" : kind === "hunk" ? "text-muted" : "";
        return (
          <div key={i} data-line={numbers[i]} className={`min-w-max px-3 ${cls}`}>
            {visibleLine(l, returns) || " "}
          </div>
        );
      })}
    </pre>
  );
}
