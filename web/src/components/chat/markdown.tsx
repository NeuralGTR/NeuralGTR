"use client";

import "katex/dist/katex.min.css";

import { memo, type ComponentProps } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { CopyButton } from "@/components/ui/copy-button";
import { canvasTitle, openCanvas } from "@/lib/canvas";
import { openPreview, previewLang } from "@/lib/preview";

/** Minimal shape of a hast node (what react-markdown passes as `node`). */
interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

const hastText = (n: HastNode): string => n.value ?? (n.children ?? []).map(hastText).join("");

function CodeBlock({ children, node, ...props }: ComponentProps<"pre"> & { node?: HastNode }) {
  // Fenced code is <pre><code class="language-x">. Read the raw text from the syntax
  // tree, since highlighting has already split it into spans.
  const code = node?.children?.find((c) => c.tagName === "code");
  const classes = code?.properties?.className;
  const lang = (Array.isArray(classes) ? classes : [])
    .map(String)
    .find((c) => c.startsWith("language-"))
    ?.slice("language-".length);
  const text = code ? hastText(code).replace(/\n$/, "") : "";
  const preview = previewLang(lang, text);
  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-border bg-code">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted">
        <span className="font-mono">{lang ?? "code"}</span>
        <span className="flex items-center gap-1">
          {preview && (
            <button
              type="button"
              onClick={() => openPreview({ lang: preview, code: text })}
              className="rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground"
            >
              Preview
            </button>
          )}
          <button
            type="button"
            onClick={() => openCanvas({ title: canvasTitle(text, lang ?? "text"), language: lang ?? "text", content: text })}
            title="Open in canvas to edit it with GTR"
            className="rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground"
          >
            Canvas
          </button>
          <CopyButton text={text} showText className="rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground" />
        </span>
      </div>
      <pre {...props} className="m-0! overflow-x-auto px-4 py-3">
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock as Components["pre"],
  a: ({ node, ...props }) => {
    void node;
    return <a {...props} target="_blank" rel="noopener noreferrer" />;
  },
};

/**
 * Models write math as \( \) / \[ \] (LaTeX) or $$ $$. remark-math reads dollars, so the
 * LaTeX delimiters are converted. A single `$` stays plain text so prices are not math.
 */
// Fenced blocks (``` or ~~~, closed or still streaming) and inline code spans.
const CODE = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\2[^\n]*(?=\n|$)|$)|(`+)[^`]*?\3/g;

/** Turns \( \) and \[ \] math into $$ form for remark-math, leaving code untouched. */
export function normalizeMath(text: string): string {
  const prose = (s: string) =>
    s
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `\n$$\n${m.trim()}\n$$\n`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => `$$${m.trim()}$$`);
  let out = "";
  let last = 0;
  for (const match of text.matchAll(CODE)) {
    out += prose(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return out + prose(text.slice(last));
}

const remarkPlugins: Options["remarkPlugins"] = [remarkGfm, [remarkMath, { singleDollarTextMath: false }]];
const rehypePlugins: Options["rehypePlugins"] = [
  [rehypeKatex, { throwOnError: false, strict: "ignore" }],
  [rehypeHighlight, { detect: false }],
];

/** An assistant reply as GitHub-flavored markdown with code highlighting and math. Raw HTML is not rendered. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
});
