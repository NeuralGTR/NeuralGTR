"use client";

import dynamic from "next/dynamic";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { codeCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import type { PreviewAnswer } from "@/lib/documents/preview";
import { ArrowLeftIcon } from "@/components/ui/icons";

import { FileActions } from "./files-panel";

type Shown = Exclude<PreviewAnswer, { state: "unchanged" }>;
type State = { status: "reading" } | { status: "shown"; answer: Shown } | { status: "failed"; message: string };

// Each kind's reader loads when the first file of it opens: pdf.js and the Office readers are large.
const PdfPreview = dynamic(() => import("./previews/pdf-preview").then((m) => m.PdfPreview), { ssr: false });
const OfficePreview = dynamic(() => import("./previews/office-preview").then((m) => m.OfficePreview), { ssr: false });
const TextPreview = dynamic(() => import("./previews/text-preview").then((m) => m.TextPreview), { ssr: false });
const PicturePreview = dynamic(() => import("./previews/picture-preview").then((m) => m.PicturePreview), { ssr: false });

/**
 * One of the project's files, shown in the Files tab (docs/product/code.md#file-previews). The main process reads it;
 * here it is only drawn, as an untrusted file: nothing in it runs, and nothing outside it is loaded. `version` changes
 * as the session works, and the file is drawn again only when it changed. Keep it keyed by the file.
 */
export function FilePreview({ project, path, version, onBack }: { project: CodeProject; path: string; version: number; onBack: () => void }) {
  const t = useTranslations("code.filePreview");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "reading" });
  const changed = state.status === "shown" && state.answer.state === "file" ? state.answer.changed : undefined;

  useEffect(() => {
    let live = true;
    codeCall<PreviewAnswer>("code:preview-file", { project: project.id, path, since: changed }).then(
      (answer) => live && answer.state !== "unchanged" && setState({ status: "shown", answer }),
      (e: Error) => live && setState({ status: "failed", message: e.message }),
    );
    return () => void (live = false);
    // `changed` follows from the answer: reading again because of it would only ask for the same file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, path, version]);

  const size = (bytes: number) => t("megabytes", { size: format.number(bytes / 1024 / 1024, { maximumFractionDigits: 1 }) });
  const answer = state.status === "shown" ? state.answer : null;
  return (
    <section aria-label={t("previewOf", { name: path })} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-12 items-center gap-1 border-b border-border px-2 py-1.5">
        <button type="button" onClick={onBack} aria-label={t("back")} title={t("back")} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
          <ArrowLeftIcon size={16} />
        </button>
        <p className="min-w-0 flex-1 truncate font-mono text-[13px]" title={path}>
          {path.split(/[/\\]/).pop()}
        </p>
        <FileActions project={project} path={path} />
      </div>
      {answer?.state === "file" && answer.cut && <p className="border-b border-border bg-surface px-4 py-2 text-xs text-muted">{t("beginning", { size: size(answer.data.length) })}</p>}
      <div className="min-h-0 flex-1 overflow-auto">
        {state.status === "reading" && <p className="p-4 text-sm text-muted">{t("reading")}</p>}
        {state.status === "failed" && (
          <p role="alert" className="p-4 text-sm text-danger">
            {state.message}
          </p>
        )}
        {answer?.state === "none" && <p className="p-4 text-sm text-muted">{answer.why === "large" ? t("large", { size: size(answer.size), limit: size(answer.limit) }) : t("binary")}</p>}
        {answer?.state === "file" && answer.size === 0 && <p className="p-4 text-sm text-muted">{t("empty")}</p>}
        {answer?.state === "file" && answer.size > 0 && <Drawn key={answer.changed} answer={answer} project={project} path={path} />}
      </div>
    </section>
  );
}

function Drawn({ answer, project, path }: { answer: Extract<PreviewAnswer, { state: "file" }>; project: CodeProject; path: string }) {
  switch (answer.kind) {
    case "pdf":
      return <PdfPreview data={answer.data} />;
    case "word":
    case "excel":
    case "powerpoint":
      return <OfficePreview kind={answer.kind} data={answer.data} />;
    case "image":
      return <PicturePreview data={answer.data} path={path} />;
    case "markdown":
    case "text":
      return <TextPreview kind={answer.kind} data={answer.data} project={project} path={path} />;
  }
}
