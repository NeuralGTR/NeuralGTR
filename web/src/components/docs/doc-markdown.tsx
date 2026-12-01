import type { ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { headingId, uniqueId } from "@/lib/docs/pages";
import { docsHref } from "@/lib/docs/links";
import { isDocsSlugPath } from "@/lib/docs/url";

/**
 * A docs page's text (docs/product/docs-site.md#pages): GitHub-flavoured Markdown, code highlighted, no raw HTML (it is
 * shown as text), and ## / ### headings with anchors that match the table of contents (`headingsOf`). Renders on the
 * server for the site and in the browser for the console's preview, so it uses no hooks.
 */

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const text = (n: HastNode): string => n.value ?? (n.children ?? []).map(text).join("");

/** Gives every h2 and h3 its anchor, in document order, the way `headingsOf` numbers repeats. */
function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    const walk = (n: HastNode) => {
      if (n.type === "element" && (n.tagName === "h2" || n.tagName === "h3")) {
        n.properties = { ...n.properties, id: uniqueId(headingId(text(n)), seen) };
      }
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

export function DocMarkdown({ body, base, anchorLabel }: { body: string; base: string; anchorLabel: string }) {
  const heading = (Tag: "h2" | "h3") =>
    function DocHeading({ id, children, node, ...props }: ComponentProps<"h2"> & { node?: unknown }) {
      void node;
      return (
        <Tag id={id} {...props}>
          {children}
          {id && (
            <a href={`#${id}`} className="docs-anchor" aria-label={anchorLabel}>
              #
            </a>
          )}
        </Tag>
      );
    };
  const components: Components = {
    h2: heading("h2"),
    h3: heading("h3"),
    a: ({ href = "", node, ...props }) => {
      void node;
      // Links between pages are written `/local-models` (with an optional #anchor) and point at this server's docs.
      const [path, hash] = href.split("#");
      if (isDocsSlugPath(path)) return <a href={`${docsHref(path.slice(1), base)}${hash ? `#${hash}` : ""}`} {...props} />;
      const external = /^https?:\/\//.test(href);
      return <a href={href} {...props} {...(external ? { rel: "noopener" } : {})} />;
    },
    table: ({ node, ...props }) => {
      void node;
      return (
        <div className="docs-table">
          <table {...props} />
        </div>
      );
    },
  };
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight, rehypeHeadingIds]} components={components}>
      {body}
    </ReactMarkdown>
  );
}
