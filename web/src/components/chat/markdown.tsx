"use client";

import { useTranslations } from "next-intl";
import "katex/dist/katex.min.css";

import { createContext, memo, useContext, useEffect, useMemo, useState, type ComponentProps } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { CopyButton } from "@/components/ui/copy-button";
import { canvasTitle, openCanvas } from "@/lib/chat/canvas";
import { openPreview, previewLang } from "@/lib/visuals/preview";
import { splitTextFlashcards, splitTextQuiz } from "@/lib/visuals/quiz";
import { quizQuestionAsChoices } from "@/lib/visuals/choices";
import { quoteBareCallouts } from "@/lib/visuals/visuals";

import { Blockquote } from "./visuals/callout";
import { ChartBlock } from "./visuals/chart-block";
import { ChoicesBlock } from "./visuals/choices-block";
import { DataTable } from "./visuals/data-table";
import { DiagramBlock } from "./visuals/diagram-block";
import { FlashcardsBlock, FlashcardsRunner, QuizBlock, QuizRunner, Writing } from "./visuals/quiz-block";

/** Whether the reply is still streaming: visuals wait for complete code before drawing. */
const Streaming = createContext(false);
/** Whether a ```choices question can be answered (the last reply, nothing being written). */
const Interactive = createContext(false);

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
  const t = useTranslations("chat.markdown");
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
  const streaming = useContext(Streaming);
  const interactive = useContext(Interactive);
  // Visual answers (docs/product/web.md#visual-answers): these fences draw instead of showing code.
  const kind = (lang ?? "").toLowerCase();
  if (kind === "chart") return <ChartBlock source={text} streaming={streaming} />;
  if (kind === "quiz") return <QuizBlock source={text} streaming={streaming} />;
  if (kind === "flashcards") return <FlashcardsBlock source={text} streaming={streaming} />;
  if (kind === "choices") return <ChoicesBlock source={text} streaming={streaming} interactive={interactive} />;
  if (preview === "mermaid" || preview === "svg") return <DiagramBlock lang={preview} code={text} streaming={streaming} />;
  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-border bg-code">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted">
        <span className="font-mono">{lang ?? t("code")}</span>
        <span className="flex items-center gap-1">
          {preview && (
            <button
              type="button"
              onClick={() => openPreview({ lang: preview, code: text })}
              className="rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground"
            >
              {t("preview")}
            </button>
          )}
          <button
            type="button"
            onClick={() => openCanvas({ title: canvasTitle(text, lang ?? "text"), language: lang ?? "text", content: text })}
            title={t("openInCanvasTo")}
            className="rounded-full px-2 py-0.5 hover:bg-hover hover:text-foreground"
          >
            {t("canvas")}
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

function Table(props: ComponentProps<"table"> & { node?: HastNode }) {
  return <DataTable {...props} streaming={useContext(Streaming)} />;
}

const components: Components = {
  pre: CodeBlock as Components["pre"],
  table: Table as Components["table"],
  blockquote: Blockquote as Components["blockquote"],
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
type RehypePlugins = NonNullable<Options["rehypePlugins"]>;

/**
 * Math (KaTeX) and code highlighting are the biggest parts of the chat's script, and most replies need neither, so
 * they load on their own: right away for text that has math or a fenced code block, otherwise once the browser is
 * idle after the first reply shows. Until then that text shows as plain math source and unhighlighted code.
 */
let rehypeExtras: RehypePlugins | null = null;
let loadingExtras: Promise<RehypePlugins> | null = null;
function loadRehypeExtras(): Promise<RehypePlugins> {
  loadingExtras ??= Promise.all([import("rehype-katex"), import("rehype-highlight")]).then(([katex, highlight]) => {
    rehypeExtras = [
      [katex.default, { throwOnError: false, strict: "ignore" }],
      [highlight.default, { detect: false }],
    ];
    return rehypeExtras;
  });
  return loadingExtras;
}

/** Text that the extras change: a code fence, or math in any of the forms normalizeMath reads. */
const NEEDS_EXTRAS = /```|~~~|\$\$|\\\(|\\\[/;

function useRehypePlugins(text: string): RehypePlugins {
  const [plugins, setPlugins] = useState(rehypeExtras);
  const needed = !plugins && NEEDS_EXTRAS.test(text);
  useEffect(() => {
    if (plugins) return;
    let live = true;
    const done = (p: RehypePlugins) => live && setPlugins(p);
    if (needed) loadRehypeExtras().then(done, () => {});
    else if ("requestIdleCallback" in window) {
      const id = requestIdleCallback(() => loadRehypeExtras().then(done, () => {}));
      return () => ((live = false), cancelIdleCallback(id));
    }
    return () => void (live = false);
  }, [needed, plugins]);
  return plugins ?? NO_PLUGINS;
}
const NO_PLUGINS: RehypePlugins = [];

/**
 * An assistant reply as GitHub-flavored markdown with code highlighting and math, plus
 * visual answers: interactive tables, charts, diagrams, quizzes, flashcards and callouts.
 * Raw HTML is not rendered.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming = false,
  interactive = false,
}: {
  text: string;
  streaming?: boolean;
  /** A ```choices question in it can be answered (lib/visuals/choices.ts). */
  interactive?: boolean;
}) {
  const tr = useTranslations("chat.markdown");
  const rehypePlugins = useRehypePlugins(text);
  // A quiz or flashcards written as lettered text (lib/visuals/quiz.ts) is drawn interactive, with the
  // reply's text before and after it as usual. Fenced blocks are handled in CodeBlock.
  const split = useMemo(() => {
    if (text.includes("```quiz") || text.includes("```flashcards")) return null;
    const q = splitTextQuiz(text, streaming);
    if (q) return { before: q.before, after: q.after, label: tr("quiz"), node: q.quiz && <QuizRunner key={text.length} quiz={q.quiz} /> };
    const f = splitTextFlashcards(text, streaming);
    if (f) return { before: f.before, after: f.after, label: tr("flashcards"), node: f.cards && <FlashcardsRunner key={text.length} set={f.cards} /> };
    return null;
  }, [text, streaming, tr]);
  const md = (t: string) =>
    t && (
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {normalizeMath(quoteBareCallouts(quizQuestionAsChoices(t)))}
      </ReactMarkdown>
    );
  return (
    <Streaming.Provider value={streaming}>
      <Interactive.Provider value={interactive}>
        <div className="prose-chat">
          {split ? (
            <>
              {md(split.before)}
              {split.node ?? <Writing label={split.label} />}
              {md(split.after)}
            </>
          ) : (
            md(text)
          )}
        </div>
      </Interactive.Provider>
    </Streaming.Provider>
  );
});
