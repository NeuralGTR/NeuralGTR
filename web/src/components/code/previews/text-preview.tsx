"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { codeCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { imageType, pictureInProject, previewText, type PreviewAnswer } from "@/lib/documents/preview";

import { Picture } from "./picture-preview";

/** Longer files show without colours: highlighting makes an element for every word. */
const MAX_COLOURED = 200_000;

/** A picture a Markdown file names: read from the project like any preview, and never from the web. */
function MarkdownPicture({ project, from, src, alt }: { project: CodeProject; from: string; src: string; alt: string }) {
  const t = useTranslations("code.filePreview");
  const path = pictureInProject(from, src);
  const [data, setData] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    codeCall<PreviewAnswer>("code:preview-file", { project: project.id, path }).then(
      (a) => live && a.state === "file" && setData(a.data),
      () => {},
    );
    return () => void (live = false);
  }, [project.id, path]);
  if (path && data) return <Picture data={data} mime={imageType(path) ?? ""} alt={alt} className="inline-block max-w-full" />;
  return (
    <span className="rounded border border-border px-1.5 py-0.5 text-xs text-muted" title={src}>
      {t("picture", { hasAlt: String(!!alt), alt })}
    </span>
  );
}

/** Text as it is, or Markdown as a page. HTML in the file shows as text, web links open in the browser. */
export function TextPreview({ kind, data, project, path }: { kind: "markdown" | "text"; data: Uint8Array; project: CodeProject; path: string }) {
  const text = useMemo(() => previewText(data), [data]);
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) =>
        /^https?:\/\//i.test(href ?? "") ? (
          <a href={href} target="_blank" rel="noopener noreferrer" title={href}>
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
      img: ({ src, alt }) => <MarkdownPicture project={project} from={path} src={typeof src === "string" ? src : ""} alt={alt ?? ""} />,
    }),
    [project, path],
  );
  if (kind === "markdown") {
    return (
      <div className="prose-chat p-4 break-words">
        <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={text.length > MAX_COLOURED ? [] : [[rehypeHighlight, { detect: false }]]} components={components}>
          {text}
        </ReactMarkdown>
      </div>
    );
  }
  return <Source text={text} language={/\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? ""} />;
}

function Source({ text, language }: { text: string; language: string }) {
  if (!language || text.length > MAX_COLOURED) return <pre className="w-max min-w-full p-4 font-mono text-[13px] leading-5">{text}</pre>;
  // One code block with a fence longer than any in the file, so the file can't end it.
  const fence = "`".repeat(Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length)) + 1);
  return (
    <div className="p-4 font-mono text-[13px] leading-5 [&_pre]:w-max [&_pre]:min-w-full">
      <ReactMarkdown rehypePlugins={[[rehypeHighlight, { detect: false }]]}>{`${fence}${language}\n${text}\n${fence}`}</ReactMarkdown>
    </div>
  );
}
