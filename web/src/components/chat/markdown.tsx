"use client";

import { memo, type ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { CopyButton } from "@/components/ui/copy-button";

function CodeBlock({ children, node, ...props }: ComponentProps<"pre"> & { node?: unknown }) {
  void node;
  // react-markdown renders fenced code as <pre><code className="language-x">.
  const code = (children as { props?: { className?: string; children?: unknown } } | undefined)?.props;
  const lang = /language-([\w+-]+)/.exec(code?.className ?? "")?.[1];
  const text = String(code?.children ?? "").replace(/\n$/, "");
  return (
    <div className="my-4 overflow-hidden rounded-xl border border-border bg-code">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted">
        <span className="font-mono">{lang ?? "code"}</span>
        <CopyButton text={text} showText className="rounded-md px-1.5 py-0.5 hover:bg-hover hover:text-foreground" />
      </div>
      <pre {...props} className="m-0! overflow-x-auto px-4 py-3">
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  a: ({ node, ...props }) => {
    void node;
    return <a {...props} target="_blank" rel="noopener noreferrer" />;
  },
};

/** Renders an assistant reply as GitHub-flavored markdown. Raw HTML is not rendered. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
